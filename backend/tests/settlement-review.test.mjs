import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewVerifiedSettlement } from '../src/settlement-review.ts';

test('unmounted settlement review requires matched independent evidence and atomic commit',async ()=>{
  const record={transactionId:'TEST_TX',ownerUid:'TEST_OWNER',version:'v1',status:'PROCESSING',amountMinor:200000,currency:'LKR',direction:'DEPOSIT',protected:true};
  const evidence={transactionId:record.transactionId,ownerUid:record.ownerUid,amountMinor:record.amountMinor,currency:'LKR',evidenceId:'TEST_PROOF',direction:'DEPOSIT',issuerId:'TEST_ISSUER',canonicalReference:'TEST_CANONICAL',state:'CONFIRMED'};
  let r=record,v=evidence,authorized=true,checks=0,commits=0,result='COMMITTED',revoke=false;
  const deps={async authorized(){checks++;return authorized && !(revoke && checks%2===0);},
    async read(){return r;},async verifyIndependentEvidence(){return v;},
    async commitVerifiedReview(input){commits++;assert.equal(input.expectedVersion,'v1');assert.equal(input.evidenceId,'TEST_PROOF');return result;}};
  const run=()=>reviewVerifiedSettlement('TEST_ADMIN','TEST_TX','TEST_PROOF',deps);
  assert.equal(await run(),'COMMITTED');assert.equal(commits,1);
  for(const patch of [{state:'UNCONFIRMED'},{amountMinor:1},{ownerUid:'OTHER'},{transactionId:'OTHER'},{evidenceId:'OTHER'},{currency:'USD'},{direction:'WITHDRAWAL'},{issuerId:''},{canonicalReference:''}]){
    v={...evidence,...patch};await assert.rejects(run(),/unavailable/);
  }
  v=evidence;authorized=false;await assert.rejects(run(),/unavailable/);authorized=true;
  r={...record,status:'REJECTED'};await assert.rejects(run(),/unavailable/);r=record;
  assert.equal(commits,1);
  checks=0;revoke=true;await assert.rejects(run(),/unavailable/);assert.equal(commits,1);revoke=false;
  result='CONFLICT';await assert.rejects(run(),/unavailable/);
  result='ALREADY_COMMITTED';assert.equal(await run(),'ALREADY_COMMITTED');
});
