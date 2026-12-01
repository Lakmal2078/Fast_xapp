import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectedKeyUnwrapper } from '../src/protected-key-adapter.ts';

test('protected key adapter pins algorithm and version, rejects revocation and clears provider buffers',async ()=>{
  const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:'SHA-256'},false,['encrypt','decrypt']);
  const key=new Uint8Array(32).fill(7);
  const wrapped=new Uint8Array(await crypto.subtle.encrypt({name:'RSA-OAEP'},pair.publicKey,key));
  let current={keyId:'TEST_KEY',providerKeyVersion:'SYNTHETIC_VERSION_1',state:'ACTIVE',modulusBits:2048,decryptUntil:1000};
  let returned, calls=0, revoke=false, now=100;
  const unwrap=createProtectedKeyUnwrapper({
    async lookup(){return current;},now:()=>now,allowedVersions:{TEST_KEY:'SYNTHETIC_VERSION_1'},
    async decrypt(version,algorithm,ciphertext){
      calls++;assert.equal(version,'SYNTHETIC_VERSION_1');assert.equal(algorithm,'RSA_OAEP_SHA256');
      returned=new Uint8Array(await crypto.subtle.decrypt({name:'RSA-OAEP'},pair.privateKey,ciphertext));
      if(revoke) current={...current,state:'REVOKED'};
      return returned;
    }
  });
  const result=await unwrap('TEST_KEY',wrapped);assert.deepEqual(result,key);assert.ok(returned.every(x=>x===0));result.fill(0);
  current={...current,state:'DECRYPT_ONLY'};assert.deepEqual(await unwrap('TEST_KEY',wrapped),key);
  await assert.rejects(unwrap('TEST_KEY',wrapped.subarray(1)),/Key unavailable/);
  assert.equal(calls,2);
  current={...current,providerKeyVersion:'UNAPPROVED_VERSION'};
  await assert.rejects(unwrap('TEST_KEY',wrapped),/Key unavailable/);assert.equal(calls,2);
  current={...current,providerKeyVersion:'SYNTHETIC_VERSION_1'};
  revoke=true;await assert.rejects(unwrap('TEST_KEY',wrapped),/Key unavailable/);assert.ok(returned.every(x=>x===0));
  await assert.rejects(unwrap('TEST_KEY',wrapped),/Key unavailable/);assert.equal(calls,3);
  current={...current,state:'ACTIVE'};now=1000;
  await assert.rejects(unwrap('TEST_KEY',wrapped),/Key unavailable/);
  assert.equal(calls,3);key.fill(0);
});
