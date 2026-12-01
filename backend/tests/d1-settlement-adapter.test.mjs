import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function loadTsModule(entryPoint) {
  const built = buildSync({ entryPoints: [entryPoint], bundle: true, write: false, platform: 'neutral', format: 'esm' }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(built).toString('base64'));
}

const { createD1SettlementRunner, createD1SettlementReview } = await loadTsModule('src/d1-settlement-adapter.ts');
const { createAtomicReviewCommitter } = await loadTsModule('src/atomic-review-adapter.ts');
const { processSettlementOutbox } = await loadTsModule('src/settlement-outbox.ts');

import { createSqliteD1 } from './fixtures/d1-sqlite-mock.mjs';

function createMockD1(sqlite) {
  return createSqliteD1(sqlite);
}

function setupDb(sqlite) {
  sqlite.exec(readFileSync('schema.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/008_settlement_amount_units.sql', 'utf8'));
}

test('D1 settlement adapter atomically completes verified deposit, prevents competing evidence, and syncs outbox', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    setupDb(sqlite);
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, receiptKey, timestamp, customer_id, version) VALUES ('TX_DEP_1', 'DEPOSIT', 'PENDING', 25000, 'P1234', 'receipts/U1/TX_DEP_1/slip.jpg', 1000, 'OWNER_1', 'v1')"
    ).run();
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, receiptKey, timestamp, customer_id, version) VALUES ('TX_DEP_2', 'DEPOSIT', 'PENDING', 25000, 'P1234', 'receipts/U1/TX_DEP_2/slip.jpg', 1001, 'OWNER_1', 'v1')"
    ).run();

    const d1 = createMockD1(sqlite);
    const evidenceMap = new Map([
      ['EVID_1', { transactionId: 'TX_DEP_1', ownerUid: 'OWNER_1', amountMinor: 2500000, currency: 'LKR', evidenceId: 'EVID_1', direction: 'DEPOSIT', issuerId: 'BANK_BOC', canonicalReference: 'BOC_REF_999', state: 'CONFIRMED' }],
      ['EVID_COMPETE', { transactionId: 'TX_DEP_1', ownerUid: 'OWNER_1', amountMinor: 2500000, currency: 'LKR', evidenceId: 'EVID_COMPETE', direction: 'DEPOSIT', issuerId: 'BANK_COM', canonicalReference: 'COM_REF_777', state: 'CONFIRMED' }],
      ['EVID_REPLAY', { transactionId: 'TX_DEP_2', ownerUid: 'OWNER_1', amountMinor: 2500000, currency: 'LKR', evidenceId: 'EVID_REPLAY', direction: 'DEPOSIT', issuerId: 'BANK_BOC', canonicalReference: 'BOC_REF_999', state: 'CONFIRMED' }],
    ]);

    const review = createD1SettlementReview({
      db:d1,isAuthorizedMember:async uid=>uid === 'ADMIN_1',clock:()=>1700000001000,
      issuerId:'BANK_BOC',evidenceSource:{readConfirmedEvidence:async id=>evidenceMap.get(id) ?? null}
    });

    evidenceMap.set('WRONG_UNITS',{...evidenceMap.get('EVID_1'),evidenceId:'WRONG_UNITS',amountMinor:25000});
    await assert.rejects(review('ADMIN_1','TX_DEP_1','WRONG_UNITS'),/unavailable/);
    for (const table of ['settlement_evidence_claims','settlement_audit_log','notifications','firestore_sync_outbox'])
      assert.equal(sqlite.prepare('SELECT count(*) n FROM '+table).get().n,0);
    assert.equal(sqlite.prepare("SELECT status FROM transactions WHERE reference='TX_DEP_1'").get().status,'PENDING');

    assert.equal(await review('ADMIN_1', 'TX_DEP_1', 'EVID_1'), 'COMMITTED');
    assert.equal(await review('ADMIN_1', 'TX_DEP_1', 'EVID_1'), 'ALREADY_COMMITTED');
    // Competing different evidence for same transaction must fail without duplicate notification/audit
    await assert.rejects(review('ADMIN_1', 'TX_DEP_1', 'EVID_COMPETE'), /Settlement review unavailable/);
    // Replay canonical bank ref on TX_DEP_2 must fail
    await assert.rejects(review('ADMIN_1', 'TX_DEP_2', 'EVID_REPLAY'), /Settlement review unavailable/);

    assert.equal(sqlite.prepare('SELECT count(*) n FROM notifications WHERE owner_uid=?').get('OWNER_1').n, 1);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM settlement_audit_log').get().n, 1);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM firestore_sync_outbox WHERE state=?').get('PENDING').n, 1);

    sqlite.prepare("UPDATE firestore_sync_outbox SET state='FAILED', attempts=5, updated_at=1").run();
    const synced = [];
    const sink = {async syncCompletedTransaction(row) {
      assert.equal(row.amount_lkr,25000);
      synced.push(row.transaction_id);
    }};
    assert.equal((await processSettlementOutbox(d1,sink,{clock:()=>300000})).processed,0);
    sqlite.prepare("UPDATE firestore_sync_outbox SET amount_unit='UNVERIFIED'").run();
    assert.equal((await processSettlementOutbox(d1,sink)).processed,0);
    sqlite.prepare("UPDATE firestore_sync_outbox SET amount_unit='LKR'").run();
    const outboxRes = await processSettlementOutbox(d1,sink);
    assert.deepEqual(outboxRes, { processed: 1, synced: 1, failed: 0 });
    assert.deepEqual(synced, ['TX_DEP_1']);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM firestore_sync_outbox WHERE state=?').get('SYNCED').n, 1);
  } finally {
    sqlite.close();
  }
});

test('stale version CAS and auth epoch freeze abort entire D1 batch with zero partial writes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    setupDb(sqlite);
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, receiptKey, timestamp, customer_id, version) VALUES ('TX_STALE', 'DEPOSIT', 'PENDING', 10000, 'P1234', 'receipts/U1/TX_STALE/slip.jpg', 1000, 'OWNER_1', 'v1')"
    ).run();

    const d1 = createMockD1(sqlite);
    const runner = createD1SettlementRunner({ db: d1, isAuthorizedMember: async () => true, clock: () => 2000 });
    const commit = createAtomicReviewCommitter(runner);

    // 1. Stale expectedVersion 'v0': the decision layer returns CONFLICT before any batch is built.
    assert.equal(await commit({
      actorUid: 'ADMIN_1', transactionId: 'TX_STALE', expectedVersion: 'v0', evidenceId: 'EVID_STALE',
      ownerUid: 'OWNER_1', amountMinor: 1000000, currency: 'LKR', direction: 'DEPOSIT',
      issuerId: 'BANK_BOC', canonicalReference: 'BOC_STALE',
    }), 'CONFLICT');
    // 1b. DB-level guard (trigger 2): an audit row whose CAS did not reach COMPLETED must abort.
    assert.throws(() => sqlite.prepare(
      "INSERT INTO settlement_audit_log(audit_id, actor_uid, transaction_id, evidence_id, issuer_id, canonical_reference, amount_minor, currency, direction, created_at, owner_uid, auth_epoch) VALUES ('A_STALE','ADMIN_1','TX_STALE','EVID_STALE','BANK_BOC','BOC_STALE',10000,'LKR','DEPOSIT',2000,'OWNER_1',1)"
    ).run(), /SETTLEMENT_CAS_NOT_COMPLETED/);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM settlement_evidence_claims').get().n, 0);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM notifications').get().n, 0);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM settlement_audit_log').get().n, 0);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM firestore_sync_outbox').get().n, 0);

    // 2. Auth frozen -> rejects before any write
    sqlite.prepare('UPDATE auth_epoch_state SET frozen = 1 WHERE id = 1').run();
    await assert.rejects(
      commit({
        actorUid: 'ADMIN_1',
        transactionId: 'TX_STALE',
        expectedVersion: 'v1',
        evidenceId: 'EVID_FROZEN',
        ownerUid: 'OWNER_1',
        amountMinor: 1000000,
        currency: 'LKR',
        direction: 'DEPOSIT',
        issuerId: 'BANK_BOC',
        canonicalReference: 'BOC_FROZEN',
      }),
      /Review commit unavailable/
    );
    assert.equal(sqlite.prepare('SELECT count(*) n FROM settlement_evidence_claims').get().n, 0);
  } finally {
    sqlite.close();
  }
});
