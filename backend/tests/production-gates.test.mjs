import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {buildSync} from 'esbuild';
import {createSqliteD1} from './fixtures/d1-sqlite-mock.mjs';
import {withdrawalExpiresAt,classifyWithdrawalRetention} from '../src/withdrawal-retention.ts';
import {createPinnedSettlementVerifier} from '../src/settlement-evidence-source.ts';
import {assessOperationalAlerts} from '../src/operational-alerts.ts';
import {inspectRecovery} from '../src/operational-recovery.ts';
const built=buildSync({entryPoints:['src/receipt-preparation.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {preparePrivateReceipt}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
const now=1700000000000;
test('withdrawal expiry and deletion candidates fail closed for invalid, stale or held evidence',()=>{
  const created=now-60000;
  const evidence={parentCreatedAt:created,envelopeCreatedAt:created,checkedAt:now,
    inventoryComplete:true,legalHold:false,auditPreserved:true,envelopeVersion:'synthetic-v1'};
  assert.equal(withdrawalExpiresAt(created,60000,now),now);
  for(const value of [0,86400001,NaN,Infinity,1.5])assert.equal(withdrawalExpiresAt(created,value,now),null);
  assert.equal(withdrawalExpiresAt(now+1,60000,now),null);
  assert.equal(classifyWithdrawalRetention(evidence,now,60000),'EXPIRED_REVIEW_CANDIDATE');
  for(const patch of [{legalHold:true},{legalHold:undefined},{auditPreserved:false},{inventoryComplete:false},
    {checkedAt:now-60001},{checkedAt:now+1},{envelopeCreatedAt:created-1},{envelopeVersion:''}])
    assert.equal(classifyWithdrawalRetention({...evidence,...patch},now,60000),'RETAIN');
  assert.equal(classifyWithdrawalRetention(evidence,now,60001),'RETAIN');
});
const jpeg=Buffer.from(readFileSync('tests/fixtures/synthetic-red.b64','utf8'),'base64');
test('private receipt preparation requires both clean scans and a codec; strips metadata and hashes output',async()=>{
  const marker=Buffer.from([0xff,0xfe,0,6,65,66,67,68]);
  const tagged=Buffer.concat([jpeg.subarray(0,2),marker,jpeg.subarray(2)]);
  let scans=0,decodes=0;
  const processor={async scan(){scans++;return 'CLEAN';},async decodeAndReencode(bytes,limits){
    decodes++;assert.equal(limits.maxPixels,4194304);assert.deepEqual(Buffer.from(bytes),tagged);
    return new Uint8Array(tagged); // mocked codec only, not a full-decode test
  }};
  const result=await preparePrivateReceipt(tagged,processor);
  assert.equal(scans,2);assert.equal(decodes,1);
  assert.equal(Buffer.from(result.bytes).includes(marker),false);
  assert.equal(result.sha256,Buffer.from(await crypto.subtle.digest('SHA-256',result.bytes)).toString('hex'));
  assert.ok(tagged.includes(marker));
});
test('receipt preparation rejects malformed bytes, scanner failure, codec failure and unsafe output',async()=>{
  const good={async scan(){return 'CLEAN';},async decodeAndReencode(){return jpeg;}};
  await assert.rejects(preparePrivateReceipt(jpeg.subarray(0,-1),good),/unavailable/);
  await assert.rejects(preparePrivateReceipt(jpeg,{...good,async scan(){return 'UNKNOWN';}}),/unavailable/);
  await assert.rejects(preparePrivateReceipt(jpeg,{...good,async decodeAndReencode(){throw new Error('synthetic');}}),/unavailable/);
  await assert.rejects(preparePrivateReceipt(jpeg,{...good,async decodeAndReencode(){return new Uint8Array(255001);}}),/unavailable/);
  let scans=0;
  await assert.rejects(preparePrivateReceipt(jpeg,{...good,async scan(){return ++scans===1?'CLEAN':'REJECTED';}}),/unavailable/);
});
test('settlement adapter pins issuer, confirms exact reference and rejects malformed or unconfirmed evidence',async()=>{
  const record={transactionId:'SYNTH_TX',ownerUid:'SYNTH_OWNER',amountMinor:25000,currency:'LKR',
    evidenceId:'SYNTH_EVID',direction:'DEPOSIT',issuerId:'SYNTH_PROVIDER',canonicalReference:'SYNTH_REF',state:'CONFIRMED'};
  let row={...record,untrustedPayload:'not returned'},reads=0;
  const verify=createPinnedSettlementVerifier('SYNTH_PROVIDER',{async readConfirmedEvidence(){reads++;return row;}});
  assert.deepEqual(await verify('SYNTH_EVID'),record);
  for(const patch of [{issuerId:'OTHER'},{evidenceId:'OTHER'},{amountMinor:0},{amountMinor:1.1},{amountMinor:'25000'},
    {state:'UNCONFIRMED'},{canonicalReference:'bad/path'},{ownerUid:null},{currency:'USD'},{direction:'OTHER'}]){
    row={...record,...patch};assert.equal(await verify('SYNTH_EVID'),null);
  }
  const before=reads;assert.equal(await verify('bad/path'),null);assert.equal(reads,before);
  assert.equal(await createPinnedSettlementVerifier('SYNTH_PROVIDER',{async readConfirmedEvidence(){throw new Error('synthetic outage');}})('SYNTH_EVID'),null);
});
test('operational alert policy is aggregate-only, validates freshness and flags outages',()=>{
  const metrics={checkedAt:now,auditFailures:1,kmsFailures:2,reviewDenials:3,rateLimitDenials:5,
    failedOutbox:1,pendingRevocations:1,raw:'synthetic untrusted payload'};
  const thresholds={reviewDenials:4,rateLimitDenials:5};
  const alerts=assessOperationalAlerts(metrics,now,thresholds);
  assert.deepEqual(alerts.map(a=>a.code),['AUDIT_FAILURE','KMS_FAILURE','OUTBOX_FAILED','REVOCATION_PENDING','RATE_LIMIT_SPIKE']);
  assert.ok(alerts.every(a=>Object.keys(a).length===3));
  for(const m of [null,{...metrics,checkedAt:now-60001},{...metrics,checkedAt:now+1},{...metrics,kmsFailures:NaN}]){
    assert.equal(assessOperationalAlerts(m,now,thresholds)[0].code,'TELEMETRY_UNAVAILABLE');
  }
  assert.equal(assessOperationalAlerts(metrics,now,{...thresholds,rateLimitDenials:0})[0].code,'TELEMETRY_UNAVAILABLE');
});
test('restore-copy recovery keeps intake closed during pending revocation, failed sync, drift or incomplete evidence',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(readFileSync('schema.sql','utf8'));
    for(const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) db.exec(readFileSync('migrations/'+file,'utf8'));
    const d1=createSqliteD1(db);
    const evidence={checkedAt:now,ingressClosed:true,firestoreFrozen:true,drained:true,backupVerified:true,
      auditPreserved:true,keysPreserved:true,independentReconciliation:true};
    const run=(e=evidence)=>inspectRecovery(d1,e,now);
    assert.ok((await run()).blockers.includes('D1_NOT_FROZEN'));
    db.exec('UPDATE auth_epoch_state SET frozen=1 WHERE id=1');
    assert.equal((await run()).decision,'HUMAN_REVIEW_REQUIRED');
    assert.equal((await run({...evidence,keysPreserved:false})).decision,'HOLD');
    assert.equal((await run({...evidence,checkedAt:now-60001})).decision,'HOLD');
    db.prepare("INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at) VALUES (?,?,?,'REVOCATION_PENDING',?)").run('synthetic-marker','actor','target',now);
    db.prepare("INSERT INTO firestore_sync_outbox(outbox_id,transaction_id,owner_uid,target_status,amount_lkr,transaction_version,evidence_id,state,attempts,created_at,updated_at) VALUES (?,?,?,'COMPLETED',100,'v2',?,'FAILED',5,?,?)").run('outbox','tx','owner','proof',now,now);
    const hold=await run();
    assert.deepEqual(hold.blockers,['REVOCATION_PENDING','OUTBOX_FAILED','OUTBOX_MISMATCH']);
    assert.equal(hold.decision,'HOLD');
    assert.equal(db.prepare("SELECT frozen FROM auth_epoch_state WHERE id=1").get().frozen,1);
    assert.equal(db.prepare("SELECT state FROM firestore_sync_outbox").get().state,'FAILED');
    assert.equal(db.prepare("SELECT count(*) n FROM provision_events").get().n,1);
    assert.equal((await inspectRecovery({prepare(){throw new Error('synthetic outage');}},evidence,now)).decision,'HOLD');
  }finally{db.close();}
});
