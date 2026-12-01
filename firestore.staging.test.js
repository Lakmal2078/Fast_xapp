// Candidate rules only. Never point these tests at a real Firebase project.
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const PROJECT='demo-fastcash-staging-review';
let env;
const user='demo-user',other='demo-other',admin='demo-admin';
const depositId='11111111-1111-4111-8111-111111111111', receiptId='22222222-2222-4222-8222-222222222222', withdrawalId='33333333-3333-4333-8333-333333333333';
function tx(uid,type='DEPOSIT',id=depositId){
  const now=new Date(Date.now()-1000);
  return {userId:uid,reference:'TXN-'+id,type,status:'PENDING',amount:1000,
    playerId:'TEST_PLAYER',paymentMethod:'Synthetic',createdAt:now,updatedAt:now,
    ...(type==='WITHDRAWAL'?{accountName:'Synthetic account',bank:'Synthetic bank',accountNumber:'000000000001',securityCode:'TEST_ONLY'}:{})};
}
before(async()=>{
  assert.equal(process.env.GCP_PROJECT,PROJECT);
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18085');
  env=await initializeTestEnvironment({projectId:PROJECT,firestore:{
    host:'127.0.0.1',port:18085,rules:fs.readFileSync('./firestore.rules','utf8')}});
});
after(async()=>{if(env)await env.cleanup();});
test('staging allowlist denies unknown identities, plaintext withdrawal and every new client completion',async()=>{
  await env.clearFirestore();
  const u=env.authenticatedContext(user).firestore(),o=env.authenticatedContext(other).firestore(),a=env.authenticatedContext(admin).firestore();
  const anon=env.unauthenticatedContext().firestore();
  await assertFails(u.collection('transactions').doc(depositId).set(tx(user)));
  await assertFails(u.collection('staging_testers').doc(user).set({enabled:true}));
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await db.collection('staging_testers').doc(user).set({enabled:true});
    await db.collection('staging_testers').doc(admin).set({enabled:true});
    await db.collection('admins').doc(admin).set({role:'admin'});
  });
  await assertFails(u.collection('transactions').doc(receiptId).set(tx(user)));
  await assertSucceeds(u.collection('transactions').doc(depositId).set(tx(user)));
  await assertFails(anon.collection('transactions').doc(depositId).get());
  await assertFails(o.collection('transactions').doc(depositId).get());
  await assertFails(u.collection('staging_testers').doc(user).get());
  await assertFails(u.collection('transactions').doc(withdrawalId).set(tx(user,'WITHDRAWAL',withdrawalId)));
  await assertFails(a.collection('transactions').doc(depositId).update({status:'COMPLETED',updatedAt:new Date()}));
  await assertSucceeds(a.collection('transactions').doc(depositId).update({status:'PROCESSING',updatedAt:new Date()}));
  await env.withSecurityRulesDisabled(async c=>c.firestore().collection('staging_testers').doc(user).update({enabled:false}));
  await assertFails(u.collection('transactions').doc(depositId).get());
});

test('allowlisted owners and admins cannot bypass private storage, encryption, completion or revocation gates',async()=>{
  await env.clearFirestore();
  require('firebase/compat/firestore');
  const ts=require('firebase/compat/app').default.firestore.FieldValue.serverTimestamp;
  const u=env.authenticatedContext(user).firestore(),o=env.authenticatedContext(other).firestore(),a=env.authenticatedContext(admin).firestore();
  const unlistedAdmin='demo-unlisted-admin',x=env.authenticatedContext(unlistedAdmin).firestore();
  const receipt=u.doc('transactions/'+receiptId);
  const withdrawal=u.doc('transactions/'+withdrawalId);
  const privatePath=withdrawal.path+'/private/withdrawal';
  const notice='users/'+user+'/notifications/demo-completion';
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    for(const uid of [user,other,admin]) await db.doc('staging_testers/'+uid).set({enabled:true});
    for(const uid of [admin,unlistedAdmin]) await db.doc('admins/'+uid).set({role:'admin'});
    await db.doc('receipt_policy/active').set({enabled:true});
    await db.doc('receipt_uploaders/'+user).set({enabled:true});
    await db.doc('withdrawal_keys/active').set({enabled:true,keyId:'TEST_KEY',publicKeySpki:'SYNTHETIC'});
  });
  const metadata={receiptStoragePath:'receipts/'+user+'/'+receiptId+'/slip.jpg',receiptSha256:'a'.repeat(64),
    receiptSizeBytes:128,receiptMimeType:'image/jpeg',receiptUploadedAt:ts()};
  await assertFails(receipt.set({...tx(user,'DEPOSIT',receiptId),slipImageBase64:'SYNTHETIC'}));
  await assertFails(receipt.set({...tx(user,'DEPOSIT',receiptId),...metadata,receiptStoragePath:'receipts/'+other+'/'+receiptId+'/slip.jpg'}));
  await assertFails(receipt.set({...tx(user,'DEPOSIT',receiptId),...metadata}));
  const proofPath='receipt_attestations/'+user+'/receipts/'+receiptId;
  const proof={userId:user,storagePath:metadata.receiptStoragePath,sha256:metadata.receiptSha256,sizeBytes:128,mimeType:'image/jpeg'};
  await assertFails(u.doc(proofPath).set(proof));
  await env.withSecurityRulesDisabled(async c=>c.firestore().doc(proofPath).set(proof));
  await assertSucceeds(receipt.set({...tx(user,'DEPOSIT',receiptId),...metadata}));
  await assertFails(o.doc(receipt.path).get());
  await assertFails(x.doc(receipt.path).get());
  await assertSucceeds(a.doc(receipt.path).get());
  await assertFails(o.doc('receipt_uploaders/'+other).set({enabled:true}));
  await assertFails(u.doc('admins/'+user).set({role:'admin'}));
  await assertFails(a.doc('staging_testers/'+unlistedAdmin).set({enabled:true}));
  const {securityCode,...base}=tx(user,'WITHDRAWAL',withdrawalId);
  const parent={...base,encryptedWithdrawal:true,createdAt:ts(),updatedAt:ts()};
  const envelope={version:1,keyId:'TEST_KEY',wrappedKey:'A'.repeat(342),nonce:'B'.repeat(16),ciphertext:'C'.repeat(40),createdAt:ts()};
  await assertFails(withdrawal.set(parent));
  await assertFails(u.doc(privatePath).set(envelope));
  const stale=u.batch();stale.set(withdrawal,parent);stale.set(u.doc(privatePath),{...envelope,keyId:'OLD_KEY'});
  await assertFails(stale.commit());
  const good=u.batch();good.set(withdrawal,parent);good.set(u.doc(privatePath),envelope);
  await assertSucceeds(good.commit());
  for(const db of [u,o,a,x]){
    await assertFails(db.doc(privatePath).get());
    await assertFails(db.doc(privatePath).update({ciphertext:'D'.repeat(40)}));
  }
  await assertSucceeds(a.doc(withdrawal.path).update({status:'PROCESSING',updatedAt:ts()}));
  await assertFails(a.doc(withdrawal.path).update({status:'COMPLETED',updatedAt:ts()}));
  await assertFails(a.doc(receipt.path).update({receiptSha256:'b'.repeat(64),updatedAt:ts()}));
  const msg={title:'Synthetic',message:'Synthetic status',type:'COMPLETED',read:false,createdAt:ts()};
  await assertFails(a.doc(notice).set(msg));
  await assertSucceeds(a.doc(notice).set({...msg,type:'PROCESSING'}));
  await assertFails(o.doc(notice).get());
  await env.withSecurityRulesDisabled(async c=>c.firestore().doc('staging_testers/'+admin).update({enabled:false}));
  await assertFails(a.doc(receipt.path).get());
  await assertFails(a.doc(withdrawal.path).update({status:'REJECTED',updatedAt:ts()}));
  await env.withSecurityRulesDisabled(async c=>c.firestore().doc('staging_testers/'+user).update({enabled:false}));
  await assertFails(receipt.get());
  await assertFails(u.doc('withdrawal_keys/active').get());
  await assertFails(u.doc('receipt_uploaders/'+user).get());
  await assertFails(u.doc(notice).get());
});


test('only allowlisted identities may read the single non-sensitive freeze policy; all client writes denied',async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await db.doc('staging_testers/'+user).set({enabled:true});
    await db.doc('staging_testers/'+admin).set({enabled:true});
    await db.doc('admins/'+admin).set({role:'admin'});
    await db.doc('staging_config/revocation').set({issuanceFrozen:false});
  });
  const u=env.authenticatedContext(user).firestore(), a=env.authenticatedContext(admin).firestore();
  const o=env.authenticatedContext(other).firestore(), anon=env.unauthenticatedContext().firestore();
  for(const db of [u,a]) {
    await assertSucceeds(db.doc('staging_config/revocation').get());
    await assertFails(db.doc('staging_config/revocation').update({issuanceFrozen:true}));
    await assertFails(db.doc('staging_config/revocation').delete());
    await assertFails(db.collection('staging_config').get());
  }
  for(const db of [o,anon]) await assertFails(db.doc('staging_config/revocation').get());
  await env.withSecurityRulesDisabled(async c=>c.firestore().doc('staging_config/revocation').update({unexpected:'not-readable'}));
  await assertFails(u.doc('staging_config/revocation').get());
});

test('staging active key is visible only to allowlisted clients and cannot be mutated', async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    for(const uid of [user,admin]) await db.doc('staging_testers/'+uid).set({enabled:true});
    await db.doc('admins/'+admin).set({role:'admin'});
    await db.doc('withdrawal_keys/active').set({enabled:true,keyId:'SYNTHETIC',publicKeySpki:'SYNTHETIC'});
    await db.doc('withdrawal_key_versions/SYNTHETIC').set({state:'ACTIVE'});
    await db.doc('withdrawal_reviewers/'+admin).set({enabled:true});
  });
  const anon=env.unauthenticatedContext().firestore();
  const unlisted=env.authenticatedContext(other).firestore();
  for(const db of [anon,unlisted]) await assertFails(db.doc('withdrawal_keys/active').get());
  for(const uid of [user,admin]){
    const db=env.authenticatedContext(uid).firestore();
    await assertSucceeds(db.doc('withdrawal_keys/active').get());
    await assertFails(db.collection('withdrawal_keys').get());
    for(const path of ['withdrawal_keys/active','withdrawal_key_versions/SYNTHETIC','withdrawal_reviewers/'+admin]){
      await assertFails(db.doc(path).update({enabled:false}));
      await assertFails(db.doc(path).delete());
      if(path!=='withdrawal_keys/active') await assertFails(db.doc(path).get());
    }
    await assertFails(db.doc('withdrawal_keys/new').set({enabled:true}));
    await assertFails(db.doc('withdrawal_key_versions/new').set({state:'ACTIVE'}));
    await assertFails(db.doc('withdrawal_reviewers/'+uid).set({enabled:true}));
  }
});
