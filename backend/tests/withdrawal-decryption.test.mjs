import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptWithdrawalForAdmin } from '../src/withdrawal-decryption.ts';
import { createProtectedKeyUnwrapper } from '../src/protected-key-adapter.ts';

test('decryption contract binds context, checks current authorization, retention and audit',async ()=>{
  const ownerUid='TEST_OWNER',transactionId='TEST_TX',keyId='TEST_KEY_V1';
  const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,
    publicExponent:Uint8Array.of(1,0,1),hash:'SHA-256'},false,['encrypt','decrypt']);
  const dataKey=crypto.getRandomValues(new Uint8Array(32)), nonce=crypto.getRandomValues(new Uint8Array(12));
  const key=await crypto.subtle.importKey('raw',dataKey,'AES-GCM',false,['encrypt']);
  const encode=x=>Buffer.from(x).toString('base64url');
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,
    additionalData:new TextEncoder().encode('fastcash-withdrawal-v1\n'+keyId+'\n'+ownerUid+'\n'+transactionId)},
    key,new TextEncoder().encode('SYNTHETIC_ONLY'));
  const wrapped=await crypto.subtle.encrypt({name:'RSA-OAEP'},pair.publicKey,dataKey);
  dataKey.fill(0);
  const valid={ownerUid,transactionId,version:1,keyId,nonce:encode(nonce),ciphertext:encode(ciphertext),
    wrappedKey:encode(wrapped),expiresAt:Date.now()+60000};
  let record=valid,admin=true,unwraps=0,failAudit=false;
  const events=[];
  const deps={
    async isAuthorizedAdmin(){return admin;},
    async readEnvelope(){return record;},
    unwrapDataKey:createProtectedKeyUnwrapper({
      async lookup(id){assert.equal(id,keyId);return {keyId,providerKeyVersion:'SYNTHETIC_VERSION',state:'ACTIVE',modulusBits:2048,decryptUntil:Date.now()+60000};},
      now:Date.now,allowedVersions:{[keyId]:'SYNTHETIC_VERSION'},
      async decrypt(version,algorithm,wrappedKey){
        unwraps++;assert.equal(version,'SYNTHETIC_VERSION');assert.equal(algorithm,'RSA_OAEP_SHA256');
        return new Uint8Array(await crypto.subtle.decrypt({name:'RSA-OAEP'},pair.privateKey,wrappedKey));
      }
    }),
    async audit(event){ if(failAudit) throw new Error('Audit unavailable'); events.push(event.outcome); }
  };
  const output=await decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps);
  assert.equal(new TextDecoder().decode(output),'SYNTHETIC_ONLY');output.fill(0);
  assert.deepEqual(events,['ATTEMPT','SUCCESS']);
  admin=false;
  await assert.rejects(decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps),/Access denied/);
  assert.equal(unwraps,1);admin=true;
  record={...valid,ownerUid:'WRONG_OWNER'};
  await assert.rejects(decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps),/unavailable/);
  record={...valid,expiresAt:Date.now()-1};
  await assert.rejects(decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps),/unavailable/);
  record=valid;
  await assert.rejects(decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps,Date.now(),()=>valid.expiresAt),/unavailable/);
  failAudit=true;
  const before=unwraps;
  await assert.rejects(decryptWithdrawalForAdmin('TEST_ADMIN',transactionId,deps),/Audit unavailable/);
  assert.equal(unwraps,before);
});
