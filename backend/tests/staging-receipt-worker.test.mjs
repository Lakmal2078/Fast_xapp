import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import { createTestFirebaseSigner, FIREBASE_JWKS_URL, validClaims } from './fixtures/firebase-test-tokens.mjs';
const built=buildSync({entryPoints:['src/staging-receipt-worker.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {createMemoryRateLimiter}=await import('../src/distributed-rate-limiter.ts');
const {default:liveCandidate,createStagingReceiptWorker}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
const project='demo-phase12-receipt', owner='TEST_OWNER', other='TEST_OTHER',admin='TEST_ADMIN';
const path='/api/private-receipts/'+owner+'/TEST_TX';
const signer = createTestFirebaseSigner();
const testNow = 1_800_000_000_000;
const token = (uid,p=project) => 'Bearer '+signer.sign(validClaims(p,uid,testNow));
const jpeg=Buffer.from(readFileSync('tests/fixtures/synthetic-red.b64','utf8'),'base64');
test('isolated staging entrypoint denies legacy routes, wrong project, disabled flags and missing current tester authorization',async t=>{
  t.mock.method(Date, 'now', () => testNow);
  const app=createStagingReceiptWorker(project,{rateLimiter:createMemoryRateLimiter()});
  const sqlite=new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('migrations/003_receipt_upload_quota.sql','utf8'));
    let dbCalls=0,bucketCalls=0,fetchCalls=0,firestoreUnavailable=false;
    const db={prepare(sql){dbCalls++;assert.match(sql,/receipt_upload_quota/);return {bind(...args){return {run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}}}}}}};
    let obj=null;
    const bucket={async head(){return obj;},async put(k,bytes,opts){bucketCalls++;assert.equal(k,'receipts/'+owner+'/TEST_TX/slip.jpg');assert.equal(opts.onlyIf.etagDoesNotMatch,'*');obj={bytes:Uint8Array.from(bytes),size:bytes.length,customMetadata:opts.customMetadata};return {};},async get(){bucketCalls++;return obj?{...obj,body:new Response(obj.bytes).body}:null;}};
    const active=new Set([owner,other,admin]);
    const root='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/';
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
      if (url === FIREBASE_JWKS_URL) return Response.json(signer.jwks());
      fetchCalls++;assert.ok(url.startsWith(root));
      if(firestoreUnavailable)throw new Error("Synthetic network failure");
      if(url.includes('/receipt_attestations/') && opts.method==='PATCH'){
        assert.equal(opts.headers.Authorization,'Bearer TEST_SERVICE_TOKEN');
        assert.equal(JSON.parse(opts.body).fields.userId.stringValue,owner);
        return Response.json({});
      }
      const uid=[owner,other,admin].find(x=>opts.headers.Authorization===token(x));
      if(!uid||!active.has(uid))return new Response(null,{status:403});
      const p=url.slice(root.length);
      if(p==='users/'+uid)return Response.json({fields:{userId:{stringValue:uid}}});
      if(p==='receipt_uploaders/'+owner&&uid===owner)return Response.json({fields:{enabled:{booleanValue:true}}});
      if(p==='transactions/TEST_TX'&&obj&&[owner,admin].includes(uid))return Response.json({fields:{userId:{stringValue:owner},receiptStoragePath:{stringValue:'receipts/'+owner+'/TEST_TX/slip.jpg'},receiptMimeType:{stringValue:'image/jpeg'},receiptSizeBytes:{integerValue:String(obj.size)},receiptSha256:{stringValue:obj.customMetadata.sha256}}});
      return new Response(null,{status:403});
    });
    const env={RECEIPT_PROCESSOR:{scan:async()=> 'CLEAN',decodeAndReencode:async bytes=>bytes},FIRESTORE_TOKEN_BROKER:{fetch:async()=>Response.json({access_token:'TEST_SERVICE_TOKEN'})},DB:db,RECEIPTS:bucket,STAGING_RECEIPT_ACCESS:'approved-restricted-ingress',FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'(default)',RECEIPTS_ENABLED:'true',PROVISIONING_ENABLED:'false'};
    const call=(p=path,auth=token(owner),e=env,method='GET')=>app.request(p,{method,headers:{Authorization:auth,'Content-Type':'image/jpeg','X-Forwarded-Host':'synthetic.invalid','Cf-Access-Authenticated-User-Email':'forged@example.invalid'},...(method==='PUT'?{body:jpeg}:{})},e);
    for(const patch of [{STAGING_RECEIPT_ACCESS:undefined},{RECEIPTS_ENABLED:'false'},{PROVISIONING_ENABLED:'true'},{FIREBASE_PROJECT_ID:'demo-other'},{FIRESTORE_DATABASE_ID:'named'},{DB:undefined},{RECEIPTS:undefined},{AI:{}},{KV:{}}])
      assert.equal((await call(path,token(owner),{...env,...patch})).status,503);
    assert.equal((await liveCandidate.request(path,{},env)).status,503);
    for(const p of ['/','/api/status','/api/session','/api/deposits','/api/withdrawals','/api/settings','/api/agent-accounts','/api/provisioning/redeem',path+'?x=1',path+'/',path.replace('TEST_TX','%54EST_TX')])
      assert.equal((await call(p)).status,404);
    assert.equal((await call(path,token(owner),env,'POST')).status,404);
    const invalidSignature = 'Bearer '+createTestFirebaseSigner(signer.kid).sign(validClaims(project,owner,testNow));
    for(const auth of ['', 'Bearer '+'a'.repeat(64),token(owner,'demo-foreign'),invalidSignature])
      assert.equal((await call(path,auth)).status,401);
    assert.deepEqual([dbCalls,bucketCalls,fetchCalls],[0,0,0]);
    assert.equal((await call(path,token('TEST_UNLISTED'))).status,403);
    assert.equal((await call(path,token(other),env,'PUT')).status,403);
    assert.deepEqual([dbCalls,bucketCalls],[0,0]);
    assert.equal((await call(path,token(owner),env,'PUT')).status,200);
    for(const uid of [owner,admin]){
      const response=await call(path,token(uid));
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()),obj.bytes);
    }
    assert.equal((await call(path,token(other))).status,404);
    firestoreUnavailable=true;
    const outageBefore=[dbCalls,bucketCalls];
    assert.equal((await call(path,token(owner),env,"PUT")).status,503);
    assert.deepEqual([dbCalls,bucketCalls],outageBefore);
    firestoreUnavailable=false;
    active.delete(owner);
    active.delete(admin);
    const before=[dbCalls,bucketCalls];
    assert.equal((await call(path,token(owner),env,'PUT')).status,403);
    assert.equal((await call(path,token(admin))).status,403);
    assert.deepEqual([dbCalls,bucketCalls],before);
  }finally{sqlite.close();}
});

test('isolated staging entrypoint enforces per-client rate limiting with 429',async()=>{
  const limitedApp=createStagingReceiptWorker(project,{maxRequestsPerMinute:2,rateLimiter:createMemoryRateLimiter()});
  const env={DB:{},RECEIPTS:{},STAGING_RECEIPT_ACCESS:'approved-restricted-ingress',FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'(default)',RECEIPTS_ENABLED:'true',PROVISIONING_ENABLED:'false'};
  const req=()=>limitedApp.request(path,{method:'GET',headers:{'CF-Connecting-IP':'203.0.113.10'}},env);
  assert.equal((await req()).status,401);
  assert.equal((await req()).status,401);
  const blocked=await req();
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get('retry-after'),'60');
});

test('separate Worker instances share D1 rate limits and missing schema fails closed',async()=>{
  const sqlite=new DatabaseSync(':memory:');
  try {
    const db={prepare(sql){return {bind(...args){return {
      run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}},
      first(){return sqlite.prepare(sql).get(...args)??null;}
    }}}}};
    const env={DB:db,RECEIPTS:{},STAGING_RECEIPT_ACCESS:'approved-restricted-ingress',
      FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'(default)',RECEIPTS_ENABLED:'true',PROVISIONING_ENABLED:'false'};
    const a=createStagingReceiptWorker(project,{maxRequestsPerMinute:2});
    const b=createStagingReceiptWorker(project,{maxRequestsPerMinute:2});
    const call=(app,ip='203.0.113.15')=>app.request(path,{headers:{'CF-Connecting-IP':ip}},env);
    assert.equal((await call(a)).status,503);
    sqlite.exec(readFileSync('migrations/007_distributed_rate_limits.sql','utf8'));
    const first=await Promise.all([call(a),call(b),call(a),call(b)]);
    assert.deepEqual(first.map(x=>x.status).sort(),[401,401,429,429]);
    assert.equal((await call(b,'203.0.113.16')).status,401);
    const rows=sqlite.prepare('SELECT key_hash,request_count FROM edge_rate_limits').all();
    assert.equal(rows.length,2);
    assert.ok(rows.every(r=>/^[a-f0-9]{64}$/.test(r.key_hash)));
  } finally {sqlite.close();}
});
