import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import {createHash} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createTestFirebaseSigner, FIREBASE_JWKS_URL, validClaims } from './fixtures/firebase-test-tokens.mjs';
const built = buildSync({entryPoints:['src/private-receipts.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {receiptApi}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));


const project = 'demo-fastcash-receipts';
const signer = createTestFirebaseSigner();
const testNow = 1_800_000_000_000;
const tokenFor = uid => 'Bearer '+signer.sign(validClaims(project,uid,testNow));
const owner = 'TEST_OWNER', other = 'TEST_OTHER', admin = 'TEST_ADMIN', tx = 'TEST_TX';
const path = '/'+owner+'/'+tx;
const key = 'receipts/'+owner+'/'+tx+'/slip.jpg';
const jpeg = Buffer.from(readFileSync('tests/fixtures/synthetic-red.b64','utf8'),'base64');
const otherJpeg = Buffer.from(readFileSync('tests/fixtures/synthetic-blue.b64','utf8'),'base64');

test('private receipts: fail closed, bounded upload, immutable object and authorized read', async t => {
  t.mock.method(Date, 'now', () => testNow);
  const objects = new Map();
  let allowRead = false, allowUpload = true, revokeOnRead = false;
  const bucket = {
    async put(k,bytes,opts) {
      assert.equal(opts.onlyIf.etagDoesNotMatch,'*');
      if (objects.has(k)) return null;
      objects.set(k,{bytes:Uint8Array.from(bytes),size:bytes.length,customMetadata:opts.customMetadata});
      return {};
    },
    async head(k) { return objects.get(k) ?? null; },
    async get(k) {
      const obj = objects.get(k);
      if (revokeOnRead) allowRead = false;
      return obj ? {...obj,body:new Response(obj.bytes).body} : null;
    }
  };
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('migrations/003_receipt_upload_quota.sql','utf8'));
  const db = {prepare(sql){return {bind(...args){return {run(){
    return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};
  }};}};}};
  const env = {RECEIPT_PROCESSOR:{
    scan:async()=> 'CLEAN',decodeAndReencode:async()=> Uint8Array.from(otherJpeg)
  },FIRESTORE_TOKEN_BROKER:{fetch:async()=>Response.json({access_token:'TEST_SERVICE_TOKEN'})},DB:db,RECEIPTS_ENABLED:'true',RECEIPTS:bucket,FIREBASE_PROJECT_ID:project,FIRESTORE_DATABASE_ID:'test_named'};
  const originalFetch = globalThis.fetch;
  let firestoreCalls = 0;
  globalThis.fetch = async (url,opts) => {
    if (url === FIREBASE_JWKS_URL) return Response.json(signer.jwks());
    firestoreCalls++;
    assert.match(url,/^https:\/\/firestore\.googleapis\.com\/v1\/projects\/demo-fastcash-receipts\/databases\/test_named\/documents\//);
    const auth = opts.headers.Authorization;
    if (url.includes('/receipt_attestations/') && opts.method === 'PATCH') {
      assert.equal(auth,'Bearer TEST_SERVICE_TOKEN');
      const proof=JSON.parse(opts.body).fields;
      assert.equal(proof.userId.stringValue,owner);
      assert.equal(proof.storagePath.stringValue,key);
      assert.equal(proof.sha256.stringValue,objects.get(key).customMetadata.sha256);
      assert.equal(proof.sizeBytes.integerValue,String(objects.get(key).size));
      return Response.json({});
    }
    if (url.endsWith('/receipt_uploaders/'+owner)) {
      if (allowUpload && auth === tokenFor(owner)) return Response.json({fields:{enabled:{booleanValue:true}}});
      return new Response(null,{status:403});
    }
    if (url.endsWith('/transactions/'+tx) && allowRead &&
        [tokenFor(owner),tokenFor(admin)].includes(auth)) {
      const obj = objects.get(key);
      return Response.json({fields:{
        userId:{stringValue:owner},receiptStoragePath:{stringValue:key},
        receiptMimeType:{stringValue:'image/jpeg'},receiptSizeBytes:{integerValue:String(obj.size)},
        receiptSha256:{stringValue:obj.customMetadata.sha256}
      }});
    }
    return new Response(null,{status:403});
  };
  try {
    const put = (auth,body=jpeg,mime='image/jpeg',config=env) =>
      receiptApi.request(path,{method:'PUT',headers:{Authorization:auth,'Content-Type':mime},body},config);
    const get = auth => receiptApi.request(path,{headers:{Authorization:auth}},env);
    assert.equal((await put(tokenFor(owner),jpeg,'image/jpeg',{})).status,503);
    assert.equal((await put('')).status,401);
    const invalidSignature = 'Bearer '+createTestFirebaseSigner(signer.kid).sign(validClaims(project,owner,testNow));
    const expired = 'Bearer '+signer.sign(validClaims(project,owner,testNow-3_601_000));
    for (const invalid of [invalidSignature, expired]) {
      assert.equal((await put(invalid)).status,401);
      assert.equal((await get(invalid)).status,401);
    }
    assert.equal(firestoreCalls,0);
    assert.equal((await put(tokenFor(owner),jpeg,'image/jpeg',{...env,DB:undefined})).status,503);
    assert.equal((await put(tokenFor(owner),jpeg,'image/jpeg',{...env,RECEIPT_PROCESSOR:undefined})).status,503);
    assert.equal((await put(tokenFor(owner),jpeg,'image/jpeg',{...env,RECEIPT_PROCESSOR:{
      scan:async()=> 'REJECTED',decodeAndReencode:async()=> { throw new Error('must not run'); }
    }})).status,503);
    assert.equal(objects.size,0);
    assert.equal((await put(tokenFor(other))).status,403);
    assert.equal((await put(tokenFor(owner),jpeg,'text/plain')).status,415);
    assert.equal((await put(tokenFor(owner),Uint8Array.of(255,216,1,2,255,217))).status,400);
    assert.equal((await put(tokenFor(owner),new Uint8Array(255001))).status,400);
    const upload = await put(tokenFor(owner));
    assert.equal(upload.status,200);
    const meta = await upload.json();
    assert.equal(meta.storagePath,key);
    assert.equal(meta.inputSha256,createHash('sha256').update(jpeg).digest('hex'));
    assert.equal(meta.sizeBytes,objects.get(key).size);
    assert.notEqual(meta.inputSha256,meta.sha256);
    assert.match(meta.sha256,/^[a-f0-9]{64}$/);
    assert.equal((await put(tokenFor(owner))).status,200);
    assert.equal((await put(tokenFor(owner),otherJpeg)).status,409);
    assert.equal((await get(tokenFor(owner))).status,404);
    allowRead = true;
    assert.equal((await get(tokenFor(other))).status,404);
    for (const auth of [tokenFor(owner),tokenFor(admin)]) {
      const res = await get(auth);
      assert.equal(res.status,200);
      assert.equal(res.headers.get('cache-control'),'private, no-store');
      assert.deepEqual(new Uint8Array(await res.arrayBuffer()),objects.get(key).bytes);
    }
    // Corrupt bytes with unchanged object metadata must never be served.
    objects.get(key).bytes[2] = 8;
    assert.equal((await get(tokenFor(owner))).status,404);
    assert.equal((await put(tokenFor(owner))).status,409);
    objects.get(key).bytes[2] = 255;
    revokeOnRead = true;
    assert.equal((await get(tokenFor(admin))).status,404);
    revokeOnRead = false;
    allowRead = true;
    // Six valid-type attempts have been counted above; enforce the quota.
    for(let i=0;i<3;i++) assert.equal((await put(tokenFor(owner))).status,200);
    assert.equal((await put(tokenFor(owner))).status,429);
    allowUpload = false;
    assert.equal((await put(tokenFor(owner))).status,403);
    assert.equal(objects.size,1);
  } finally { globalThis.fetch = originalFetch; sqlite.close(); }
});
