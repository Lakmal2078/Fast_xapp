import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestFirebaseSigner, validClaims, FIREBASE_JWKS_URL, identityLookupResponse } from './fixtures/firebase-test-tokens.mjs';
import { DatabaseSync } from 'node:sqlite';
import { buildSync } from 'esbuild';
import { createHash } from 'node:crypto';

const built=buildSync({entryPoints:['src/index.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {default:app}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
const sha=value=>createHash('sha256').update(value).digest('hex');
const project='demo-phase8-acceptance', alice='TEST_ALICE', bob='TEST_BOB', admin='TEST_ADMIN';
const signer=createTestFirebaseSigner();
const ISSUED_AT=Date.now();
const bearer=uid=>'Bearer '+signer.sign(validClaims(project,uid,ISSUED_AT));
function d1(db) {
  const prepare=(sql,args=[])=>({
    bind(...values){return prepare(sql,values);},
    run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};},
    first(column){const row=db.prepare(sql).get(...args);return row ? (column?row[column]:row):null;},
    all(){return {results:db.prepare(sql).all(...args)};},
    execute(){return /^\s*SELECT\b/i.test(sql)?this.all():this.run();}
  });
  return {prepare,async batch(statements){
    db.exec('BEGIN IMMEDIATE');
    try {const result=statements.map(s=>s.execute());db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }};
}

for (const databaseId of ['test_named','(default)']) test('offline acceptance ('+databaseId+'): provision two owners, replay deposits, page history, deny plaintext withdrawals and revoke access',async t=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    db.exec(readFileSync('schema.sql','utf8'));
    for(const name of ['001_customer_ownership','002_staging_provisioning','003_receipt_upload_quota','004_customer_transaction_cursor','005_audit_and_settlement','006_atomic_settlement_and_outbox','007_distributed_rate_limits'])
      db.exec(readFileSync('migrations/'+name+'.sql','utf8'));
    // Fail closed for every attempted outbound request not matched by the synthetic stub.
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
      if(url===FIREBASE_JWKS_URL) return Response.json(signer.jwks());
      if(url.startsWith('https://identitytoolkit.googleapis.com/')) return identityLookupResponse(opts);
      const root='https://firestore.googleapis.com/v1/projects/'+project+'/databases/'+encodeURIComponent(databaseId)+'/documents/';
      assert.ok(url.startsWith(root));
      if(url===root+'staging_config/revocation') return Response.json({fields:{issuanceFrozen:{booleanValue:false}}});
      for(const [path,uid,fields] of [
        ['admins/'+admin,admin,{role:{stringValue:'admin'}}],
        ['users/'+alice,alice,{userId:{stringValue:alice}}],
        ['users/'+bob,bob,{userId:{stringValue:bob}}]
      ]) if(url===root+path && opts.headers.Authorization===bearer(uid)) return Response.json({fields});
      return new Response(null,{status:403});
    });
    const env={DB:d1(db),PROVISIONING_ENABLED:'true',FIREBASE_PROJECT_ID:project,FIREBASE_WEB_API_KEY:'synthetic-web-key',FIRESTORE_DATABASE_ID:databaseId};
    const call=(path,auth,body,key)=>app.request('/api/'+path,{
      method:body===undefined?'GET':'POST',headers:{...(auth?{Authorization:auth}:{}),
      ...(body!==undefined?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},
      ...(body!==undefined?{body:JSON.stringify(body)}:{})
    },env);
    const provision=async uid=>{
      const issued=await call('provisioning/issue',bearer(admin),{customerId:uid});
      assert.equal(issued.status,201);
      const grant=(await issued.json()).provisioningToken;
      const redeemed=await call('provisioning/redeem',bearer(uid),{provisioningToken:grant});
      assert.equal(redeemed.status,201);
      const credential=(await redeemed.json()).customerCredential;
      assert.equal(db.prepare('SELECT key_hash FROM provisioned_customer_credentials WHERE customer_id=?').get(uid).key_hash,sha(credential));
      return 'Bearer '+credential;
    };
    const a=await provision(alice), b=await provision(bob);
    assert.equal((await call('transactions',null)).status,401);
    assert.equal((await (await call('session',a)).json()).customerId,alice);
    assert.equal((await (await call('session',b)).json()).customerId,bob);
    const body={amount:1300,playerId:'TEST_PLAYER'};
    const raw=(path,content,headers={})=>app.request('/api/'+path,{
      method:'POST',headers:{Authorization:a,'Content-Type':'application/json',
        'Idempotency-Key':crypto.randomUUID(),...headers},body:content
    },env);
    assert.equal((await raw('deposits',JSON.stringify(body),{'Content-Type':'text/plain'})).status,415);
    assert.equal((await raw('deposits',JSON.stringify(body),{'Content-Encoding':'gzip'})).status,415);
    assert.equal((await raw('deposits','{"amount":')).status,400);
    assert.equal((await raw('deposits','[]')).status,400);
    assert.equal((await raw('deposits',JSON.stringify({...body,unknown:'x'}))).status,400);
    assert.equal((await raw('deposits',JSON.stringify({...body,playerId:'TEST\nPLAYER'}))).status,400);
    assert.equal((await raw('deposits',JSON.stringify({...body,playerId:'X'.repeat(5000)}))).status,413);
    assert.equal(db.prepare('SELECT count(*) n FROM transactions').get().n,0);
    let aiCalls=0;
    env.AI={async run(){aiCalls++;return {response:JSON.stringify({bank:'TEST_BANK',amount:1300,reference:'TEST_REF',date:'TEST_DATE',raw_text:'SYNTHETIC_RAW',is_valid_slip:true})};}};
    const image=readFileSync('tests/fixtures/synthetic-red.b64','utf8').trim();
    assert.equal((await raw('slips/verify-ocr',JSON.stringify({image_base64:'AAAA'}))).status,400);
    assert.equal((await raw('slips/verify-ocr',JSON.stringify({image_base64:image,expected_amount:'1300'}))).status,400);
    assert.equal((await raw('slips/verify-ocr',JSON.stringify({image_base64:'data:image/png;base64,'+image}))).status,400);
    assert.equal((await raw('slips/verify-ocr','{"image_base64":"'+ 'A'.repeat(5*1024*1024+5000)+'"}')).status,413);
    assert.equal(aiCalls,0);
    const ocr=await raw('slips/verify-ocr',JSON.stringify({image_base64:image}));
    assert.equal(ocr.status,200);const data=(await ocr.json()).data;
    assert.equal(data.status,'UNMATCHED');assert.equal(data.confidence,0);
    assert.equal(data.raw_text,'');assert.equal(data.amount,1300);assert.equal(aiCalls,1);

    const key=crypto.randomUUID();
    const first=await call('deposits',a,body,key);assert.equal(first.status,201);
    const row=await first.json();
    assert.match(row.reference,/^TXN-[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
    db.prepare('INSERT INTO app_settings(id,minTransaction,maxTransaction) VALUES(1,2000,3000)').run();
    assert.equal((await call('deposits',a,body,crypto.randomUUID())).status,400);
    assert.equal((await call('deposits',a,body,key)).status,200);
    db.prepare('UPDATE app_settings SET minTransaction=1000,maxTransaction=500000 WHERE id=1').run();

    const replies=await Promise.all([call('deposits',a,body,key),call('deposits',a,body,key)]);
    for(const reply of replies){assert.equal(reply.status,200);assert.deepEqual(await reply.json(),row);}
    assert.equal((await call('deposits',a,{...body,amount:1400},key)).status,409);
    const other=await call('deposits',b,body,key);assert.equal(other.status,201);
    const foreign=await other.json();assert.notEqual(foreign.reference,row.reference);
    const second=await call('deposits',a,body,crypto.randomUUID());assert.equal(second.status,201);
    const page=await (await call('transactions/page?limit=1',a)).json();
    assert.equal(page.items.length,1);assert.ok(page.nextCursor);
    const page2=await (await call('transactions/page?limit=1&after='+encodeURIComponent(page.nextCursor),a)).json();
    assert.equal(page2.items.length,1);assert.equal(page2.nextCursor,null);
    assert.equal(new Set([...page.items,...page2.items].map(x=>x.id)).size,2);
    assert.equal((await call('transactions/'+foreign.reference,a)).status,404);
    assert.equal((await call('transactions/'+row.reference,b)).status,404);
    for(const result of [row,foreign,...page.items,...page2.items])
      for(const field of ['securityCode','accountNumber','contactNumber','request_hash','customer_id']) assert.ok(!(field in result));
    const blocked=await call('withdrawals',a,{...body,securityCode:'SYNTHETIC_ONLY'},crypto.randomUUID());
    assert.equal(blocked.status,503);
    assert.equal(db.prepare('SELECT count(*) n FROM transactions').get().n,3);
    assert.equal(db.prepare('SELECT count(*) n FROM transactions WHERE securityCode IS NOT NULL').get().n,0);
    assert.equal((await call('provisioning/revoke',bearer(admin),{customerId:alice})).status,200);
    assert.equal((await call('session',a)).status,401);
    assert.equal((await call('transactions/page',a)).status,401);
    assert.equal((await call('session',b)).status,200);
  } finally {db.close();}
});
