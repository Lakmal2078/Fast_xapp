import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1 } from '../tests/fixtures/d1-sqlite-mock.mjs';

import { createTestFirebaseSigner, FIREBASE_JWKS_URL, validClaims } from '../tests/fixtures/firebase-test-tokens.mjs';

const project='demo-fastcash-receipt-local';
const firestore='http://127.0.0.1:18086';
const auth='http://127.0.0.1:19099';
const processor=process.env.FASTCASH_LOCAL_PROCESSOR;
const root='/v1/projects/'+project+'/databases/(default)/documents';
const rest=globalThis.fetch;
const id='22222222-2222-4222-8222-222222222222';
const jpeg=Buffer.from(readFileSync('tests/fixtures/synthetic-red.b64','utf8'),'base64');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function fields(data) {
  return Object.fromEntries(Object.entries(data).map(([key,value])=>[key,
    typeof value==='boolean'?{booleanValue:value}:
      typeof value==='number'?{integerValue:String(value)}:{stringValue:value}
  ]));
}

test('local receipt: Auth and Firestore rules, ClamAV, JPEG normalization, receipt storage and owner isolation',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18086');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19099');
  assert.match(processor,/^http:\/\/127\.0\.0\.1:[0-9]+$/);

  const signer = createTestFirebaseSigner();
  const emulatorTokens = new Map();

  async function signUp(name) {
    const response=await rest(auth+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=synthetic',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:name+'@example.invalid',password:'synthetic-test-only',returnSecureToken:true})
    });
    assert.equal(response.status,200);
    const session=await response.json();
    const token = signer.sign(validClaims(project,session.localId));
    emulatorTokens.set('Bearer '+token,'Bearer '+session.idToken);
    return {uid:session.localId,token,emulatorToken:session.idToken};
  }
  const owner=await signUp('owner');
  const stranger=await signUp('stranger');
  const doc=(path,token='owner',data)=>rest(firestore+root+'/'+path,{
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    ...(data?{method:'PATCH',body:JSON.stringify({fields:fields(data)})}:{})
  });
  for (const account of [owner,stranger]) {
    assert.equal((await doc('staging_testers/'+account.uid,'owner',{enabled:true})).status,200);
    assert.equal((await doc('users/'+account.uid,'owner',{userId:account.uid})).status,200);
  }
  assert.equal((await doc('receipt_uploaders/'+owner.uid,'owner',{enabled:true})).status,200);
  assert.equal((await doc('receipt_policy/active','owner',{enabled:true})).status,200);

  t.mock.method(globalThis,'fetch',async (input,init)=>{
    if (input === FIREBASE_JWKS_URL) return Response.json(signer.jwks());
    const url=new URL(input);
    assert.equal(url.origin,'https://firestore.googleapis.com');
    assert.ok(url.pathname.startsWith(root+'/') ||
      url.pathname.startsWith(root.replace('(default)','%28default%29')+'/'));
    const headers=new Headers(init.headers);
    const authorization=headers.get('Authorization')??'';
    const emulatorAuthorization = authorization === 'Bearer owner' ? authorization : emulatorTokens.get(authorization);
    assert.ok(emulatorAuthorization);
    headers.set('Authorization',emulatorAuthorization);
    return rest(firestore+url.pathname+url.search,{...init,headers});
  });

  const bundle=buildSync({entryPoints:['src/staging-receipt-worker.ts'],bundle:true,write:false,
    platform:'neutral',format:'esm'}).outputFiles[0].text;
  const {createStagingReceiptWorker}=await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'));
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  const DB=createSqliteD1(sqlite);
  for (const name of ['003_receipt_upload_quota','007_distributed_rate_limits'])
    sqlite.exec(readFileSync('migrations/'+name+'.sql','utf8'));
  const objects=new Map();
  const RECEIPTS={
    async head(key) { return objects.get(key) ?? null; },
    async get(key) {
      const item=objects.get(key);
      return item ? {...item,body:new Response(item.bytes).body} : null;
    },
    async put(key,bytes,options) {
      assert.equal(options.onlyIf.etagDoesNotMatch,'*');
      if (objects.has(key)) return null;
      const item={bytes:new Uint8Array(bytes),size:bytes.length,customMetadata:options.customMetadata};
      objects.set(key,item);
      return item;
    }
  };

  const callProcessor=async (path,body)=>rest(processor+path,{method:'POST',headers:{'Content-Type':'image/jpeg'},body});
  const env={DB,RECEIPTS,FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'(default)',
    STAGING_RECEIPT_ACCESS:'approved-restricted-ingress',RECEIPTS_ENABLED:'true',PROVISIONING_ENABLED:'false',
    FIRESTORE_TOKEN_BROKER:{fetch:async()=>Response.json({access_token:'owner'})},
    RECEIPT_PROCESSOR:{
      scan:async bytes=>(await (await callProcessor('/scan',bytes)).json()).verdict,
      decodeAndReencode:async bytes=>{
        const response=await callProcessor('/decode',bytes);
        assert.equal(response.status,200);
        return new Uint8Array(await response.arrayBuffer());
      }
    }};
  const app=createStagingReceiptWorker(project);
  const path='/api/private-receipts/'+owner.uid+'/'+id;
  const call=(account,body,bindings=env)=>app.request(path,{
    method:body?'PUT':'GET',headers:{Authorization:'Bearer '+account.token,
      ...(body?{'Content-Type':'image/jpeg','X-Receipt-Input-SHA256':hash(body)}:{})},body
  },bindings);

  assert.equal((await call(stranger,jpeg)).status,403);
  assert.equal((await call(owner,jpeg,{...env,RECEIPT_PROCESSOR:{scan:async()=> 'UNKNOWN'}})).status,503);
  assert.equal(objects.size,0);
  const upload=await call(owner,jpeg);
  assert.equal(upload.status,200,await upload.clone().text());
  const metadata=await upload.json();
  assert.equal(metadata.inputSha256,hash(jpeg));
  assert.notEqual(metadata.sha256,metadata.inputSha256);
  assert.deepEqual(await (await call(owner,jpeg)).json(),metadata);
  assert.equal((await call(owner)).status,404);

  const tx={userId:owner.uid,reference:'TXN-'+id,type:'DEPOSIT',status:'PENDING',amount:1000,
    playerId:'TEST_PLAYER',paymentMethod:'Synthetic',receiptStoragePath:metadata.storagePath,
    receiptSha256:metadata.sha256,receiptSizeBytes:metadata.sizeBytes,receiptMimeType:'image/jpeg'};
  const commit=await rest(firestore+root+':commit',{method:'POST',
    headers:{Authorization:'Bearer '+owner.emulatorToken,'Content-Type':'application/json'},
    body:JSON.stringify({writes:[{update:{name:root.slice(4)+'/transactions/'+id,fields:fields(tx)},
      updateTransforms:['createdAt','updatedAt','receiptUploadedAt'].map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}))}]})});
  assert.equal(commit.status,200,await commit.clone().text());
  assert.equal((await call(stranger)).status,404);
  const download=await call(owner);
  assert.equal(download.status,200);
  assert.equal(hash(Buffer.from(await download.arrayBuffer())),metadata.sha256);
  assert.equal((await doc('staging_testers/'+owner.uid,'owner',{enabled:false})).status,200);
  assert.equal((await call(owner)).status,403);
});
