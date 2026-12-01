import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildSync } from 'esbuild';
const built=buildSync({entryPoints:['src/atomic-review-adapter.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {createAtomicReviewCommitter}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
import { reviewVerifiedSettlement } from '../src/settlement-review.ts';

for (const direction of ['DEPOSIT','WITHDRAWAL']) test('trusted review composition ('+direction+') uses one synthetic transaction and never reports an unconfirmed commit',async()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE records(id TEXT PRIMARY KEY,status TEXT,version TEXT); CREATE TABLE claims(issuer TEXT,ref TEXT,body TEXT,PRIMARY KEY(issuer,ref)); CREATE TABLE notices(tx TEXT PRIMARY KEY,owner TEXT); CREATE TABLE audits(tx TEXT PRIMARY KEY); CREATE TABLE admins(uid TEXT PRIMARY KEY); INSERT INTO admins VALUES ('TEST_ADMIN'); INSERT INTO records VALUES ('TEST_TX1','PENDING','v1'),('TEST_TX2','PENDING','v1');");
    const record=id=>{
      const row=db.prepare('SELECT * FROM records WHERE id=?').get(id);
      return row?{transactionId:id,ownerUid:'TEST_OWNER',amountMinor:10000,currency:'LKR',direction,protected:true,status:row.status,version:row.version}:null;
    };
    let failAudit=false, revokeBeforeTx=false, runs=0, evidenceState='UNCONFIRMED';
    const runner={async run(callback){
      runs++;
      if(revokeBeforeTx) db.exec('DELETE FROM admins');
      db.exec('BEGIN IMMEDIATE');
      try {
        const result=await callback({
          async membershipPresent(uid){return !!db.prepare('SELECT uid FROM admins WHERE uid=?').get(uid);},
          async readRecord(id){return record(id);},
          async readClaim(issuer,ref){const row=db.prepare('SELECT body FROM claims WHERE issuer=? AND ref=?').get(issuer,ref);return row?JSON.parse(row.body):null;},
          async createClaim(claim){db.prepare('INSERT INTO claims VALUES (?,?,?)').run(claim.issuerId,claim.canonicalReference,JSON.stringify(claim));},
          async complete(id,version){
            const result=db.prepare("UPDATE records SET status='COMPLETED',version='v2' WHERE id=? AND version=? AND status IN ('PENDING','PROCESSING')").run(id,version);
            if(result.changes!==1) throw new Error('Synthetic conflict');
          },
          async createNotification(tx,owner){db.prepare('INSERT INTO notices VALUES (?,?)').run(tx,owner);},
          async createAudit(input){if(failAudit)throw new Error('Synthetic audit failure');db.prepare('INSERT INTO audits VALUES (?)').run(input.transactionId);}
        });
        db.exec('COMMIT');return result;
      } catch(e){db.exec('ROLLBACK');throw e;}
    }};
    const commit=createAtomicReviewCommitter(runner);
    const input={actorUid:'TEST_ADMIN',transactionId:'TEST_TX1',expectedVersion:'v1',evidenceId:'TEST_ALIAS',ownerUid:'TEST_OWNER',amountMinor:10000,currency:'LKR',direction,issuerId:'TEST_ISSUER',canonicalReference:'TEST_CANONICAL'};
    const deps={async authorized(){return true;},async read(id){return record(id);},
      async verifyIndependentEvidence(evidenceId){return {transactionId:input.transactionId,ownerUid:input.ownerUid,amountMinor:input.amountMinor,currency:input.currency,direction:input.direction,issuerId:input.issuerId,canonicalReference:input.canonicalReference,state:evidenceState,evidenceId};},
      commitVerifiedReview:commit};
    const review=()=>reviewVerifiedSettlement(input.actorUid,input.transactionId,input.evidenceId,deps);
    assert.equal(await commit({...input,amountMinor:0}),'CONFLICT');assert.equal(runs,0);
    assert.equal(await commit({...input,expectedVersion:'old'}),'CONFLICT');
    const beforeUnconfirmed=runs;
    await assert.rejects(review(),/unavailable/);
    assert.equal(runs,beforeUnconfirmed);
    assert.equal(record(input.transactionId).status,'PENDING');
    evidenceState='CONFIRMED';
    failAudit=true;await assert.rejects(review(),/unavailable/);failAudit=false;
    for(const table of ['claims','notices','audits'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
    assert.equal(record(input.transactionId).status,'PENDING');
    assert.equal(await review(),'COMMITTED');
    assert.equal(await commit(input),'ALREADY_COMMITTED');
    assert.equal(await commit({...input,evidenceId:'TEST_ALIAS_2'}),'CONFLICT');
    assert.equal(await commit({...input,transactionId:'TEST_TX2'}),'CONFLICT');
    revokeBeforeTx=true;
    assert.equal(await commit({...input,transactionId:'TEST_TX2',canonicalReference:'TEST_NEW'}),'CONFLICT');
    assert.equal(record('TEST_TX2').status,'PENDING');
    for(const table of ['claims','notices','audits'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,1);
  }finally{db.close();}
});
