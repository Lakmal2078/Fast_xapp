import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { buildSync } from 'esbuild';
import { createHash } from 'node:crypto';
import { createTestFirebaseSigner, validClaims, FIREBASE_JWKS_URL, identityLookupResponse } from './fixtures/firebase-test-tokens.mjs';

const signer=createTestFirebaseSigner();
const ISSUED_AT=Date.now();

const built = buildSync({entryPoints:['src/index.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {default:app}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
const project='demo-fastcash-provision', admin='TEST_ADMIN', alice='TEST_ALICE', bob='TEST_BOB';
const bearer=uid=>'Bearer '+signer.sign(validClaims(project,uid,ISSUED_AT));
const sha=value=>createHash('sha256').update(value).digest('hex');

function d1(sqlite) {
  function statement(sql,values=[]) {
    return {
      bind(...args) { return statement(sql,args); },
      run() { const result=sqlite.prepare(sql).run(...values); return {meta:{changes:Number(result.changes)}}; },
      all() { return {results:sqlite.prepare(sql).all(...values)}; },
      first(column) { const row=sqlite.prepare(sql).get(...values); return row ? (column ? row[column] : row) : null; }
    };
  }
  return {prepare:statement,async batch(statements) {
    sqlite.exec('BEGIN');
    try {const result=statements.map(s=>s.run());sqlite.exec('COMMIT');return result;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
  }};
}

test('provisioning routes enforce membership, one-time UID-bound redemption, expiry, revocation and issue limit',async () => {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;');
  sqlite.exec(readFileSync('schema.sql','utf8'));
  sqlite.exec(readFileSync('migrations/001_customer_ownership.sql','utf8'));
  sqlite.exec(readFileSync('migrations/002_staging_provisioning.sql','utf8'));
  sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql','utf8'));
  sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql','utf8'));
  const env={DB:d1(sqlite),PROVISIONING_ENABLED:'true',FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'test_named',FIREBASE_WEB_API_KEY:'synthetic-web-key'};
  const originalFetch=globalThis.fetch;
  let adminActive=true;
  globalThis.fetch=async (url,opts)=>{
    if (url===FIREBASE_JWKS_URL) return Response.json(signer.jwks());
    if (url.startsWith('https://identitytoolkit.googleapis.com/')) return identityLookupResponse(opts);
    if (url.endsWith('/staging_config/revocation')) return Response.json({fields:{issuanceFrozen:{booleanValue:false}}});
    if (url.endsWith('/admins/'+admin) && opts.headers.Authorization===bearer(admin) && adminActive)
      return Response.json({fields:{role:{stringValue:'admin'}}});
    for(const uid of [alice,bob]) if(url.endsWith('/users/'+uid) && opts.headers.Authorization===bearer(uid))
      return Response.json({fields:{userId:{stringValue:uid}}});
    return new Response(null,{status:403});
  };
  const post=(action,uid,body,config=env)=>app.request('/api/provisioning/'+action,{
    method:'POST',headers:{Authorization:bearer(uid),'Content-Type':'application/json'},
    body:JSON.stringify(body)
  },config);
  const session=credential=>app.request('/api/session',{headers:{Authorization:'Bearer '+credential}},env);
  try {
    assert.equal((await post('issue',admin,{customerId:alice},{...env,PROVISIONING_ENABLED:'false'})).status,503);
    assert.equal((await post('issue',alice,{customerId:alice})).status,403);
    const issue=await post('issue',admin,{customerId:alice});
    assert.equal(issue.status,201);
    assert.equal(issue.headers.get('cache-control'),'private, no-store');
    const grant=await issue.json();
    assert.equal(sqlite.prepare('SELECT token_hash FROM provision_grants').get().token_hash,sha(grant.provisioningToken));
    assert.equal((await post('redeem',bob,{provisioningToken:grant.provisioningToken})).status,403);
    const redeem=await post('redeem',alice,{provisioningToken:grant.provisioningToken});
    assert.equal(redeem.status,201);
    const {customerCredential}=await redeem.json();
    assert.equal(sqlite.prepare('SELECT key_hash FROM provisioned_customer_credentials').get().key_hash,sha(customerCredential));
    assert.equal((await post('redeem',alice,{provisioningToken:grant.provisioningToken})).status,403);
    assert.equal((await session(customerCredential)).status,200);
    sqlite.prepare('UPDATE auth_epoch_state SET frozen=1 WHERE id=1').run();
    assert.equal((await session(customerCredential)).status,401);
    sqlite.prepare('UPDATE auth_epoch_state SET frozen=0 WHERE id=1').run();
    const blocked = await app.request('/api/withdrawals',{
      method:'POST',headers:{Authorization:'Bearer '+customerCredential,'Content-Type':'application/json',
        'Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify({amount:2000,playerId:'TEST_PLAYER',securityCode:'SYNTHETIC_ONLY'})
    },env);
    assert.equal(blocked.status,503);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM transactions').get().n,0);
    assert.equal((await blocked.text()).includes('SYNTHETIC_ONLY'),false);
    sqlite.prepare('UPDATE provisioned_customer_credentials SET expires_at=?').run(Date.now()-1);
    assert.equal((await session(customerCredential)).status,401);
    sqlite.prepare('UPDATE provisioned_customer_credentials SET expires_at=?').run(Date.now()+60000);
    assert.equal((await post('revoke',admin,{customerId:alice})).status,200);
    assert.equal((await session(customerCredential)).status,401);
    for(let i=0;i<4;i++) assert.equal((await post('issue',admin,{customerId:alice})).status,201);
    assert.equal((await post('issue',admin,{customerId:alice})).status,429);
    adminActive=false;
    assert.equal((await post('revoke',admin,{customerId:alice})).status,403);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM provision_events WHERE event_type='REDEEMED'").get().n,1);
  } finally {globalThis.fetch=originalFetch;sqlite.close();}
});

test('opt-in cursor pages isolate owners and handle identical timestamps without skips or duplicates',async () => {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('schema.sql','utf8'));
  sqlite.exec(readFileSync('migrations/001_customer_ownership.sql','utf8'));
  sqlite.exec(readFileSync('migrations/004_customer_transaction_cursor.sql','utf8'));
  try {
    const a='a'.repeat(64), b='b'.repeat(64);
    const credential=sqlite.prepare('INSERT INTO customer_credentials(key_hash,customer_id) VALUES (?,?)');
    credential.run(sha(a),'TEST_A');credential.run(sha(b),'TEST_B');
    const insert=sqlite.prepare("INSERT INTO transactions(reference,type,amount,playerId,timestamp,customer_id) VALUES (?,'DEPOSIT',2000,'TEST_PLAYER',?,?)");
    for(const [ref,time,owner] of [['A1',100,'TEST_A'],['A2',100,'TEST_A'],['B1',100,'TEST_B'],['A3',90,'TEST_A'],['A4',80,'TEST_A']]) insert.run(ref,time,owner);
    const env={DB:d1(sqlite)};
    const get=(suffix,token=a)=>app.request('/api/transactions/page'+suffix,{headers:{Authorization:'Bearer '+token}},env);
    const first=await get('?limit=2');assert.equal(first.status,200);
    const page1=await first.json();assert.deepEqual(page1.items.map(x=>x.reference),['A2','A1']);
    assert.ok(page1.nextCursor);
    const second=await get('?limit=2&after='+encodeURIComponent(page1.nextCursor));
    const page2=await second.json();assert.deepEqual(page2.items.map(x=>x.reference),['A3','A4']);
    assert.equal(page2.nextCursor,null);
    const bobPage=await (await get('?limit=2',b)).json();assert.deepEqual(bobPage.items.map(x=>x.reference),['B1']);
    for(const suffix of ['?limit=0','?limit=101','?limit=1e2','?after=invalid','?after=9999999999999999:1'])
      assert.equal((await get(suffix)).status,400);
    const legacy=await app.request('/api/transactions',{headers:{Authorization:'Bearer '+a}},env);
    assert.equal(legacy.status,410);
    assert.equal((await legacy.json()).endpoint,'/api/transactions/page');
  } finally {sqlite.close();}
});

test('D1 issuance freeze blocks both issue and redeem, and a missing freeze row fails closed', async () => {
  const sqlite=new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys=ON;');
    for (const f of ['schema.sql','migrations/001_customer_ownership.sql','migrations/002_staging_provisioning.sql','migrations/005_audit_and_settlement.sql','migrations/006_atomic_settlement_and_outbox.sql']) sqlite.exec(readFileSync(f,'utf8'));
    const env={DB:d1(sqlite),PROVISIONING_ENABLED:'true',FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'test_named',FIREBASE_WEB_API_KEY:'synthetic-web-key'};
    const originalFetch=globalThis.fetch;
    let policy=false, lookupDisabled=false;
    globalThis.fetch=async (url,opts)=>{
      if (url===FIREBASE_JWKS_URL) return Response.json(signer.jwks());
      if (url.startsWith('https://identitytoolkit.googleapis.com/')) return lookupDisabled ? new Response(null,{status:403}) : identityLookupResponse(opts);
      if (url.endsWith('/staging_config/revocation')) return policy===null ? new Response(null,{status:404}) : policy==='outage' ? new Response(null,{status:503}) : Response.json({fields:{issuanceFrozen:{booleanValue:policy}}});
      if (url.endsWith('/admins/'+admin) && opts.headers.Authorization===bearer(admin)) return Response.json({fields:{role:{stringValue:'admin'}}});
      if (url.endsWith('/users/'+alice) && opts.headers.Authorization===bearer(alice)) return Response.json({fields:{userId:{stringValue:alice}}});
      return new Response(null,{status:403});
    };
    const call=(action,uid,body)=>app.request('/api/provisioning/'+action,{method:'POST',headers:{Authorization:bearer(uid),'Content-Type':'application/json'},body:JSON.stringify(body)},env);
    try {
      const grant=await call('issue',admin,{customerId:alice});
      assert.equal(grant.status,201);
      const {provisioningToken}=await grant.json();
      for (const state of [true,null,'outage','malformed']) {
        policy=state;
        assert.equal((await call('issue',admin,{customerId:bob})).status,403);
        assert.equal((await call('redeem',alice,{provisioningToken})).status,403);
        assert.equal(sqlite.prepare('SELECT used_at FROM provision_grants').get().used_at,null);
      }
      policy=false;
      lookupDisabled=true;
      assert.equal((await call('redeem',alice,{provisioningToken})).status,403);
      lookupDisabled=false;
      // Freeze between the early policy read and the actual SQL batch.
      const originalBatch=env.DB.batch.bind(env.DB);
      env.DB.batch=async statements=>{
        sqlite.prepare('UPDATE auth_epoch_state SET frozen=1 WHERE id=1').run();
        return originalBatch(statements);
      };
      const raceIssue=await call('issue',admin,{customerId:bob});
      assert.notEqual(raceIssue.status,201);
      assert.equal(sqlite.prepare('SELECT count(*) n FROM provision_grants').get().n,1);
      sqlite.prepare('UPDATE auth_epoch_state SET frozen=0 WHERE id=1').run();
      assert.equal((await call('redeem',alice,{provisioningToken})).status,403);
      assert.equal(sqlite.prepare('SELECT used_at FROM provision_grants').get().used_at,null);
      assert.equal(sqlite.prepare('SELECT count(*) n FROM provisioned_customer_credentials').get().n,0);
      env.DB.batch=originalBatch;
      sqlite.prepare('UPDATE auth_epoch_state SET frozen=1 WHERE id=1').run();
      assert.equal((await call('issue',admin,{customerId:bob})).status,403);
      assert.equal((await call('redeem',alice,{provisioningToken})).status,403);
      sqlite.prepare('DELETE FROM auth_epoch_state').run();
      assert.equal((await call('issue',admin,{customerId:bob})).status,403,'missing freeze row must fail closed');
    } finally { globalThis.fetch=originalFetch; }
  } finally { sqlite.close(); }
});
