import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const built = buildSync({entryPoints:['src/withdrawal-review-service.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {createWithdrawalReviewService,createPrivateWithdrawalOperator} = await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
import { crc32c } from '../src/gcp-kms-adapter.ts';
import { createTestFirebaseSigner, validClaims } from './fixtures/firebase-test-tokens.mjs';

test('private review joins verified actor, current permissions, pinned KMS, retention and audit', async t => {
  const now=1700000000000, project='demo-review', database='review-db', uid='ADMIN_UID', tx='SYNTHETIC_TX', owner='SYNTHETIC_OWNER', keyId='wk_v1';
  const signer=createTestFirebaseSigner(), token=signer.sign(validClaims(project,uid,now));
  const keyPrefix='projects/demo-review/locations/us/keyRings/test/cryptoKeys/withdrawal';
  const version=keyPrefix+'/cryptoKeyVersions/1';
  const dataKey=crypto.getRandomValues(new Uint8Array(32)), nonce=crypto.getRandomValues(new Uint8Array(12));
  const key=await crypto.subtle.importKey('raw',dataKey,'AES-GCM',false,['encrypt']);
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,
    additionalData:new TextEncoder().encode('fastcash-withdrawal-v1\n'+keyId+'\n'+owner+'\n'+tx)},key,new TextEncoder().encode('SYNTHETIC'));
  const enc=x=>Buffer.from(x).toString('base64url'), str=stringValue=>({stringValue}), bool=booleanValue=>({booleanValue}),
    int=x=>({integerValue:String(x)}), stamp=x=>({timestampValue:new Date(x).toISOString()});
  const root='projects/'+project+'/databases/'+database+'/documents/';
  let requests=0, revokeAfterAudit=false, terminalAfterAudit=false, failKms=false, denyRate=false;
  const signals=[];
  let enabled=true, expired=false, terminal=false, revoked=false, auditFails=false, kmsCalls=0, consumed=0;
  let envelopeVersion=1, wrappedOverride, nonceOverride, ciphertextOverride, keyIdOverride;
  const events=[];
  const auditDb={prepare(sql){return {bind(...args){return {
    async run(){if(sql.includes('INSERT INTO withdrawal_decryption_audit')){if(auditFails)return {success:false};events.push(args[3]);if(args[3]==='SUCCESS'){if(revokeAfterAudit)revoked=true;if(terminalAfterAudit)terminal=true;}}return {success:true};},
    async first(){return denyRate?null:{request_count:1};}
  };}};}};
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    requests++;
    if(url.startsWith('https://identitytoolkit.googleapis.com/')) return Response.json({users:[{localId:uid,validSince:String(now/1000),disabled:revoked}]});
    if(url.startsWith('https://cloudkms.googleapis.com/')){
      kmsCalls++; if(failKms)return new Response(null,{status:503}); assert.equal(url,'https://cloudkms.googleapis.com/v1/'+version+':asymmetricDecrypt');
      return Response.json({plaintext:Buffer.from(dataKey).toString('base64'),plaintextCrc32c:crc32c(dataKey),verifiedCiphertextCrc32c:true});
    }
    const path=url.split('/documents/')[1];
    const created=expired?now-60000:now-1000;
    const fields={
      ['admins/'+uid]:{role:str('admin')},
      ['withdrawal_reviewers/'+uid]:{enabled:bool(enabled)},
      ['transactions/'+tx]:{type:str('WITHDRAWAL'),status:str(terminal?'COMPLETED':'PENDING'),encryptedWithdrawal:bool(true),userId:str(owner),createdAt:stamp(created)},
      ['transactions/'+tx+'/private/withdrawal']:{version:int(envelopeVersion),keyId:str(keyIdOverride ?? keyId),wrappedKey:str(wrappedOverride ?? enc(new Uint8Array(384).fill(1))),nonce:str(nonceOverride ?? enc(nonce)),ciphertext:str(ciphertextOverride ?? enc(ciphertext)),createdAt:stamp(created)},
      ['withdrawal_key_versions/'+keyId]:{keyId:str(keyId),state:str('ACTIVE'),providerKeyVersion:str(version),modulusBits:int(3072),decryptUntil:stamp(now+100000)}
    }[path];
    return fields ? Response.json({name:root+path,fields}) : new Response(null,{status:404});
  });
  const config={projectId:project,databaseId:database,firestoreAccessToken:async()=> 'synthetic',webApiKey:'synthetic',
    kms:{expectedKeyPrefix:keyPrefix,accessTokenProvider:async()=> 'synthetic-kms'},allowedVersions:{[keyId]:version},
    retentionMs:60000,auditDb,jwks:async()=>[signer.jwk],clock:()=>now,signalSink:code=>signals.push(code)};
  const service=createWithdrawalReviewService(config);
  let captured;
  const consume=async bytes=>{consumed++;captured=bytes;assert.equal(new TextDecoder().decode(bytes),'SYNTHETIC');};
  await service(token,tx,consume);
  assert.equal(consumed,1);assert.ok(captured.every(b=>b===0));assert.deepEqual(events,['ATTEMPT','SUCCESS']);
  const reject=()=>assert.rejects(service(token,tx,consume),/unavailable/);
  enabled=false;await reject();enabled=true;
  revoked=true;await reject();revoked=false;
  expired=true;await reject();expired=false;
  envelopeVersion=2;await reject();envelopeVersion=1;
  for (const malformed of ['A'.repeat(341), 'A'.repeat(684), '!'.repeat(512)]) {
    wrappedOverride=malformed;await reject();
  }
  wrappedOverride=undefined;
  nonceOverride='A'.repeat(15);await reject();nonceOverride=undefined;
  ciphertextOverride='A'.repeat(22);await reject();ciphertextOverride=undefined;
  keyIdOverride='invalid/key';await reject();keyIdOverride=undefined;
  assert.equal(kmsCalls,1);
  assert.equal(consumed,1);
  terminal=true;await reject();terminal=false;
  auditFails=true;await reject();auditFails=false;
  await assert.rejects(service(uid,tx,consume),/unavailable/);
  const requestsBeforeInvalidAuth=requests;
  const missingAuth=validClaims(project,uid,now);
  delete missingAuth.auth_time;
  for (const claims of [missingAuth, {...validClaims(project,uid,now),auth_time:'not-numeric'}]) {
    await assert.rejects(service(signer.sign(claims),tx,consume),/unavailable/);
  }
  assert.equal(requests,requestsBeforeInvalidAuth);
  for (const invalidUid of ['admin/path', 'A'.repeat(129), '']) {
    await assert.rejects(service(signer.sign(validClaims(project,invalidUid,now)),tx,consume),/unavailable/);
  }
  assert.equal(requests,requestsBeforeInvalidAuth);
  assert.equal(kmsCalls,1);assert.equal(consumed,1);
  denyRate=true; await reject(); denyRate=false;
  failKms=true; await reject(); failKms=false;
  assert.ok(signals.includes('RATE_LIMIT_DENIED'));
  assert.ok(signals.includes('KMS_FAILURE'));
  assert.ok(signals.includes('AUDIT_FAILURE'));
  assert.ok(signals.includes('REVIEW_DENIED'));
  assert.ok(signals.every(s=>typeof s==='string' && /^[A-Z_]+$/.test(s)));
  // Revocation or terminal transition after decryption audit cannot expose the buffer.
  revokeAfterAudit=true; await reject(); revokeAfterAudit=false; revoked=false;
  terminalAfterAudit=true; await reject(); terminalAfterAudit=false; terminal=false;
  assert.equal(consumed,1);
  // Private composition binds the consumer once and returns no plaintext.
  let privateBuffer;
  const operator=createPrivateWithdrawalOperator(config,async (id,bytes)=>{
    assert.equal(id,tx); privateBuffer=bytes;
    assert.equal(new TextDecoder().decode(bytes),'SYNTHETIC');
    throw new Error('synthetic consumer error');
  });
  await assert.rejects(operator(token,tx),/Withdrawal review unavailable/);
  assert.ok(privateBuffer?.every(b=>b===0));
  const successful=createPrivateWithdrawalOperator(config,async (_id,bytes)=>{privateBuffer=bytes;});
  assert.equal(await successful(token,tx),undefined);
  assert.ok(privateBuffer.every(b=>b===0));
  const cancellation = new AbortController();
  let activeBuffer, activeSignal;
  await assert.rejects(service(token,tx,async (bytes,signal)=>{
    activeBuffer=bytes; activeSignal=signal;
    cancellation.abort();
    await new Promise(resolve=>signal.aborted ? resolve() : signal.addEventListener('abort',resolve,{once:true}));
  },cancellation.signal),/unavailable/);
  assert.ok(activeSignal.aborted && activeBuffer.every(b=>b===0));
  assert.equal(events.at(-1),'FAILED');
  await assert.rejects(service(token,tx,async (bytes,signal)=>{
    activeBuffer=bytes; activeSignal=signal;
    enabled=false;
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  }),/unavailable/);
  enabled=true;
  assert.ok(activeSignal.aborted && activeBuffer.every(b=>b===0));
  assert.equal(events.at(-1),'FAILED');
  dataKey.fill(0);
});
