import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {revokeStagingTester} from '../src/staging-tester-revocation.ts';

test('coordinated synthetic revocation freezes issuance, disables roles first, atomically revokes grants and credentials and audits',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('PRAGMA foreign_keys=ON');
    db.exec(readFileSync('schema.sql','utf8'));
    db.exec(readFileSync('migrations/001_customer_ownership.sql','utf8'));
    db.exec(readFileSync('migrations/002_staging_provisioning.sql','utf8'));
    db.exec(readFileSync('migrations/005_audit_and_settlement.sql','utf8'));
    db.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql','utf8'));
    const actor='TEST_OPERATOR',target='TEST_REVOKED',other='TEST_OTHER';
    for(const [id,owner,issuer] of [['g1',target,actor],['g2',other,target],['g3',other,actor]]){
      db.prepare('INSERT INTO provision_grants(grant_id,token_hash,customer_id,issued_by,issued_at,expires_at) VALUES (?,?,?,?,?,?)').run(id,'hash-'+id,owner,issuer,1,2);
      db.prepare('INSERT INTO provisioned_customer_credentials(key_hash,customer_id,created_at,expires_at,grant_id) VALUES (?,?,?,?,?)').run('cred-'+id,owner,1,2,id);
    }
    let authorized=false,frozen=true,disabled=false,failAudit=false,readback=true,revokeActorOnDisable=false,disableCalls=0,batches=0;
    const ACTOR_TOKEN='synthetic-id-token';const deps={async verifyActorToken(t){return t===ACTOR_TOKEN?actor:null;},async authorizedAdmin(uid){assert.equal(uid,actor);return authorized;},async issuanceFrozen(){return frozen;},
      async disableTesterAndRoles(uid){assert.equal(uid,target);disableCalls++;disabled=true;if(revokeActorOnDisable)authorized=false;},
      async testerAndRolesDisabled(uid){assert.equal(uid,target);return disabled&&readback;},
      db:{prepare(sql){return {bind(...args){return {sql,args};}}},async batch(statements){
        if(statements.length===4){batches++;assert.ok(disabled&&frozen);}else{assert.ok([1,2].includes(statements.length));assert.ok(frozen);}
        db.exec('BEGIN IMMEDIATE');
        try{
          const results=statements.map(({sql,args})=>{
            if(failAudit&&sql.includes("'REVOKED'"))throw new Error('synthetic audit failure');
            const info=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(info.changes)}};
          });
          db.exec('COMMIT');return results;
        }catch(e){db.exec('ROLLBACK');throw e;}
      }}
    };
    const run=()=>revokeStagingTester(ACTOR_TOKEN,target,deps);
    const pending=()=>db.prepare("SELECT count(*) n FROM provision_events WHERE event_type='REVOCATION_PENDING'").get().n;
    const counts=()=>['provision_grants','provisioned_customer_credentials'].map(table=>db.prepare('SELECT count(*) n FROM '+table+' WHERE revoked_at IS NOT NULL').get().n);
    await assert.rejects(run(),/unavailable/);assert.equal(disableCalls,0);
    authorized=true;frozen=false;
    await assert.rejects(run(),/unavailable/);assert.equal(disableCalls,0);assert.equal(pending(),0);
    frozen=true;readback=false;
    await assert.rejects(run(),/unavailable/);assert.equal(batches,0);assert.equal(disabled,true);assert.equal(db.prepare('SELECT frozen FROM auth_epoch_state WHERE id=1').get().frozen,1);
    readback=true;revokeActorOnDisable=true;
    await assert.rejects(run(),/unavailable/);assert.equal(batches,0);assert.equal(disabled,true);assert.equal(db.prepare('SELECT frozen FROM auth_epoch_state WHERE id=1').get().frozen,1);
    revokeActorOnDisable=false;authorized=true;failAudit=true;
    await assert.rejects(run(),/unavailable/);assert.deepEqual(counts(),[0,0]);assert.equal(disabled,true);assert.equal(pending(),1);assert.equal(db.prepare('SELECT frozen FROM auth_epoch_state WHERE id=1').get().frozen,1);
    failAudit=false;
    await run();assert.deepEqual(counts(),[2,2]);assert.equal(pending(),0);
    assert.equal(db.prepare('SELECT revoked_at FROM provision_grants WHERE grant_id=?').get('g3').revoked_at,null);
    const times=db.prepare('SELECT revoked_at FROM provision_grants ORDER BY grant_id').all();
    await run();assert.deepEqual(db.prepare('SELECT revoked_at FROM provision_grants ORDER BY grant_id').all(),times);
    assert.equal(db.prepare('SELECT count(*) n FROM provision_events WHERE actor_uid=? AND target_uid=? AND event_type=?').get(actor,target,'REVOKED').n,2);
    assert.equal(db.prepare('SELECT frozen FROM auth_epoch_state WHERE id=1').get().frozen,1);
    await assert.rejects(revokeStagingTester(ACTOR_TOKEN,actor,deps),/unavailable/);
    // Impersonation: a bare admin UID string is not an authenticated actor.
    await assert.rejects(revokeStagingTester(actor,target,deps),/unavailable/);
  }finally{db.close();}
});
