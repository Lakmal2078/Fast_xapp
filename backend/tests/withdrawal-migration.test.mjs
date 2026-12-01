import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { planLegacyWithdrawalMigration, redactLegacyPlaintextCode } from '../src/withdrawal-migration.ts';

function makeSqliteD1(sqlite) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            sql, args,
            async run() {
              const info = sqlite.prepare(sql).run(...args);
              return { success: true, meta: { changes: Number(info.changes) } };
            },
            async first(col) {
              const row = sqlite.prepare(sql).get(...args);
              if (!row) return null;
              return col ? row[col] : row;
            },
          };
        },
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(({ sql, args }) => {
          const info = sqlite.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(info.changes) } };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const ENVELOPE_HASH = 'a'.repeat(64); // synthetic 64-char hex

test('planLegacyWithdrawalMigration: classifies INVALID_STATE for rows with both plaintext and envelope', () => {
  const plan = planLegacyWithdrawalMigration([
    { reference: 'DEP_1', customerId: 'U1', type: 'DEPOSIT', status: 'PENDING', hasPlaintextSecurityCode: false, hasEncryptedEnvelope: false },
    { reference: 'WD_BOTH', customerId: 'U1', type: 'WITHDRAWAL', status: 'PENDING', hasPlaintextSecurityCode: true, hasEncryptedEnvelope: true },
    { reference: 'WD_DONE', customerId: 'U1', type: 'WITHDRAWAL', status: 'COMPLETED', hasPlaintextSecurityCode: true, hasEncryptedEnvelope: false },
    { reference: 'WD_OPEN', customerId: 'U2', type: 'WITHDRAWAL', status: 'PENDING', hasPlaintextSecurityCode: true, hasEncryptedEnvelope: false },
    { reference: 'WD_ENC', customerId: 'U3', type: 'WITHDRAWAL', status: 'PENDING', hasPlaintextSecurityCode: false, hasEncryptedEnvelope: true },
    { reference: 'WD_MISS', customerId: 'U4', type: 'WITHDRAWAL', status: 'PENDING', hasPlaintextSecurityCode: false, hasEncryptedEnvelope: false },
  ]);

  assert.equal(plan.alreadyMigrated, 1);
  assert.equal(plan.redactTerminalPlaintext, 1);
  assert.equal(plan.encryptActivePlaintext, 1);
  assert.equal(plan.missingSecret, 1);
  const invalidItem = plan.items.find(i => i.reference === 'WD_BOTH');
  assert.equal(invalidItem?.action, 'INVALID_STATE');
});

test('redactLegacyPlaintextCode: defaults to dry-run, makes no DB changes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, securityCode, timestamp, customer_id, version) VALUES ('WD_DR', 'WITHDRAWAL', 'COMPLETED', 5000, 'P1', 'legacy-secret', 1000, 'U1', 'v1')"
    ).run();
    const d1 = makeSqliteD1(sqlite);

    // dryRun defaults to true
    const result = await redactLegacyPlaintextCode(d1, 'WD_DR', {
      ownerUid: 'U1', expectedVersion: 'v1', envelopeHash: ENVELOPE_HASH,
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.updated, false);
    assert.equal(result.auditWritten, false);
    assert.equal(sqlite.prepare('SELECT securityCode FROM transactions WHERE reference=?').get('WD_DR').securityCode, 'legacy-secret');
  } finally { sqlite.close(); }
});

test('redactLegacyPlaintextCode: version CAS prevents double-redaction', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, securityCode, timestamp, customer_id, version) VALUES ('WD_CAS', 'WITHDRAWAL', 'COMPLETED', 5000, 'P1', 'legacy-secret', 1000, 'U1', 'v1')"
    ).run();
    const d1 = makeSqliteD1(sqlite);
    const opts = { dryRun: false, ownerUid: 'U1', expectedVersion: 'v1', envelopeHash: ENVELOPE_HASH };

    // First call succeeds
    const r1 = await redactLegacyPlaintextCode(d1, 'WD_CAS', opts);
    assert.equal(r1.updated, true);
    assert.equal(r1.auditWritten, true);

    // Second call must NOT match (securityCode IS NULL now) — returns updated:false
    const r2 = await redactLegacyPlaintextCode(d1, 'WD_CAS', opts);
    assert.equal(r2.updated, false);
    assert.equal(r2.auditWritten, false);

    // Only one audit row
    const auditCount = sqlite.prepare('SELECT COUNT(*) AS c FROM withdrawal_redaction_audit WHERE reference=?').get('WD_CAS').c;
    assert.equal(auditCount, 1);
  } finally { sqlite.close(); }
});

test('redactLegacyPlaintextCode: rejects cross-owner mutation', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, securityCode, timestamp, customer_id, version) VALUES ('WD_XO', 'WITHDRAWAL', 'COMPLETED', 5000, 'P1', 'secret', 1000, 'OWNER_A', 'v1')"
    ).run();
    const d1 = makeSqliteD1(sqlite);

    // Wrong ownerUid
    const r = await redactLegacyPlaintextCode(d1, 'WD_XO', {
      dryRun: false, ownerUid: 'ATTACKER_B', expectedVersion: 'v1', envelopeHash: ENVELOPE_HASH,
    });
    assert.equal(r.updated, false);
    assert.equal(sqlite.prepare('SELECT securityCode FROM transactions WHERE reference=?').get('WD_XO').securityCode, 'secret');
  } finally { sqlite.close(); }
});

test('redactLegacyPlaintextCode: rejects invalid envelopeHash and reference', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    const d1 = makeSqliteD1(sqlite);

    // Bad hash (not 64 hex)
    const r1 = await redactLegacyPlaintextCode(d1, 'REF1', {
      dryRun: false, ownerUid: 'U1', expectedVersion: 'v1', envelopeHash: 'short',
    });
    assert.equal(r1.updated, false);

    // Bad reference (too long)
    const r2 = await redactLegacyPlaintextCode(d1, 'x'.repeat(200), {
      dryRun: false, ownerUid: 'U1', expectedVersion: 'v1', envelopeHash: ENVELOPE_HASH,
    });
    assert.equal(r2.updated, false);
  } finally { sqlite.close(); }
});

test('redactLegacyPlaintextCode: audit row contains envelope_hash not plaintext', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, securityCode, timestamp, customer_id, version) VALUES ('WD_AUD', 'WITHDRAWAL', 'COMPLETED', 5000, 'P1', 'MY_PLAINTEXT_SECRET', 1000, 'U5', 'v2')"
    ).run();
    const d1 = makeSqliteD1(sqlite);

    await redactLegacyPlaintextCode(d1, 'WD_AUD', {
      dryRun: false, ownerUid: 'U5', expectedVersion: 'v2', envelopeHash: ENVELOPE_HASH,
    });

    const audit = sqlite.prepare('SELECT * FROM withdrawal_redaction_audit WHERE reference=?').get('WD_AUD');
    assert.ok(audit, 'audit row must exist');
    assert.equal(audit.envelope_hash, ENVELOPE_HASH);
    // Must NOT contain the plaintext code anywhere
    assert.notEqual(audit.envelope_hash, 'MY_PLAINTEXT_SECRET');
    assert.ok(!JSON.stringify(audit).includes('MY_PLAINTEXT_SECRET'), 'audit row must not leak plaintext');
  } finally { sqlite.close(); }
});
