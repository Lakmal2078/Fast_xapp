import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { decideAtomicReview } from '../src/atomic-review-policy.ts';

test('synthetic transaction enforces canonical evidence uniqueness, rollback and revocation',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE tx(id TEXT PRIMARY KEY,status TEXT,version TEXT); CREATE TABLE proof(issuer TEXT,ref TEXT,tx TEXT,PRIMARY KEY(issuer,ref)); CREATE TABLE notices(tx TEXT PRIMARY KEY); CREATE TABLE audit(tx TEXT PRIMARY KEY); CREATE TABLE admins(uid TEXT PRIMARY KEY); INSERT INTO admins VALUES ('TEST_ADMIN'); INSERT INTO tx VALUES ('TEST_TX1','PENDING','v1'),('TEST_TX2','PENDING','v1'),('TEST_TX3','PENDING','v1');");
    const base={actorUid:'TEST_ADMIN',transactionId:'TEST_TX1',expectedVersion:'v1',evidenceId:'TEST_ALIAS_1',
      ownerUid:'TEST_OWNER',amountMinor:10000,currency:'LKR',direction:'DEPOSIT',issuerId:'TEST_ISSUER',canonicalReference:'TEST_CANONICAL'};
    const commit=(input,failAudit=false)=>{
      db.exec('BEGIN IMMEDIATE');
      try {
        const r=db.prepare('SELECT * FROM tx WHERE id=?').get(input.transactionId);
        const p=db.prepare('SELECT * FROM proof WHERE issuer=? AND ref=?').get(input.issuerId,input.canonicalReference);
        const current=r&&{transactionId:r.id,ownerUid:'TEST_OWNER',status:r.status,version:r.version,
          protected:true,amountMinor:10000,currency:'LKR',direction:'DEPOSIT'};
        const claim=p&&{transactionId:p.tx,ownerUid:'TEST_OWNER',issuerId:p.issuer,evidenceId:base.evidenceId,canonicalReference:p.ref,
          amountMinor:10000,currency:'LKR',direction:'DEPOSIT'};
        const member=!!db.prepare('SELECT uid FROM admins WHERE uid=?').get(input.actorUid);
        const decision=decideAtomicReview(input,current,member,claim);
        if(decision==='WRITE_ONCE'){
          db.prepare('INSERT INTO proof VALUES (?,?,?)').run(input.issuerId,input.canonicalReference,input.transactionId);
          db.prepare("UPDATE tx SET status='COMPLETED',version='v2' WHERE id=?").run(input.transactionId);
          db.prepare('INSERT INTO notices VALUES (?)').run(input.transactionId);
          if(failAudit) throw new Error('Synthetic audit failure');
          db.prepare('INSERT INTO audit VALUES (?)').run(input.transactionId);
        }
        db.exec('COMMIT');return decision;
      }catch(e){db.exec('ROLLBACK');throw e;}
    };
    assert.equal(commit({...base,expectedVersion:'stale'}),'CONFLICT');
    assert.equal(commit({...base,direction:'WITHDRAWAL'}),'CONFLICT');
    assert.throws(()=>commit(base,true),/audit failure/);
    assert.equal(db.prepare('SELECT count(*) n FROM proof').get().n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM notices').get().n,0);
    assert.equal(db.prepare("SELECT status FROM tx WHERE id='TEST_TX1'").get().status,'PENDING');
    assert.equal(commit(base),'WRITE_ONCE');
    assert.equal(commit(base),'ALREADY_COMMITTED');
    assert.equal(commit({...base,evidenceId:'TEST_ALIAS_2'}),'CONFLICT');
    assert.equal(commit({...base,transactionId:'TEST_TX2',evidenceId:'TEST_ALIAS_3'}),'CONFLICT');
    assert.equal(commit({...base,canonicalReference:'TEST_OTHER'}),'CONFLICT');
    db.exec('DELETE FROM admins');
    assert.equal(commit({...base,transactionId:'TEST_TX3',canonicalReference:'TEST_NEW'}),'CONFLICT');
    assert.equal(db.prepare('SELECT count(*) n FROM proof').get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM notices').get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n,1);
  } finally {db.close();}
});
