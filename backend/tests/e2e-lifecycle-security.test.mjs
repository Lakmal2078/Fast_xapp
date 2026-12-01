import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createSqliteD1 } from './fixtures/d1-sqlite-mock.mjs';

function loadTs(entryPoint) {
  const built = buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: 'neutral',
    format: 'esm',
  }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(built).toString('base64'));
}

const { default: workerApp } = await loadTs('src/index.ts');
const { createD1SettlementRunner } = await loadTs('src/d1-settlement-adapter.ts');
const { createAtomicReviewCommitter } = await loadTs('src/atomic-review-adapter.ts');
const { reviewVerifiedSettlement } = await loadTs('src/settlement-review.ts');
const { createSecurityMonitor } = await loadTs('src/monitoring.ts');

const jpegBase64 = readFileSync('tests/fixtures/synthetic-red.b64', 'utf8').trim();

test('E2E lifecycle: forged OCR cannot complete transaction, concurrent settlement commits once, and monitor redacts secrets', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/007_distributed_rate_limits.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/008_settlement_amount_units.sql', 'utf8'));

    // Provision synthetic customer credential for /api/slips/verify-ocr (64-char hex token)
    const rawToken = 'a'.repeat(64);
    const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
    const keyHash = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
    sqlite.prepare('INSERT INTO customer_credentials(key_hash, customer_id) VALUES (?, ?)').run(keyHash, 'OWNER_E2E');

    sqlite.prepare(
      "INSERT INTO transactions(reference, type, status, amount, playerId, receiptKey, timestamp, customer_id, version) VALUES ('TX_E2E_1', 'DEPOSIT', 'PENDING', 15000, 'P5555', 'receipts/OWNER_E2E/TX_E2E_1/slip.jpg', 1000, 'OWNER_E2E', 'v1')"
    ).run();

    const d1 = createSqliteD1(sqlite);
    const _legacyD1 = {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              sql,
              args,
              async first(col) {
                const row = sqlite.prepare(sql).get(...args);
                if (!row) return null;
                return col ? row[col] : row;
              },
              async all() {
                return { results: sqlite.prepare(sql).all(...args) };
              },
              async run() {
                const info = sqlite.prepare(sql).run(...args);
                return { success: true, meta: { changes: Number(info.changes) } };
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

    // 1. OCR endpoint with AI returning "is_valid_slip: true" must still return UNMATCHED and NOT complete TX_E2E_1
    const ocrEnv = {
      DB: d1,
      AI: {
        async run() {
          return {
            response: JSON.stringify({
              bank: 'BOC',
              amount: 15000,
              reference: 'FORGED_REF',
              date: '2026-11-29',
              is_valid_slip: true,
            }),
          };
        },
      },
    };
    const ocrRes = await workerApp.request(
      '/api/slips/verify-ocr',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image_base64: `data:image/jpeg;base64,${jpegBase64}`,
          expected_amount: 15000,
          expected_reference: 'TX_E2E_1',
        }),
      },
      ocrEnv
    );
    assert.equal(ocrRes.status, 200);
    const ocrJson = await ocrRes.json();
    assert.equal(ocrJson.data.status, 'UNMATCHED');
    assert.equal(sqlite.prepare('SELECT status FROM transactions WHERE reference=?').get('TX_E2E_1').status, 'PENDING');

    // 2. Concurrent independent settlement attempts: only one commits, replay/conflict fails
    const runner = createD1SettlementRunner({
      db: d1,
      isAuthorizedMember: async (uid) => uid === 'ADMIN_E2E',
      clock: () => 1700000005000,
    });
    const commitVerifiedReview = createAtomicReviewCommitter(runner);
    const settlementDeps = {
      authorized: async (uid) => uid === 'ADMIN_E2E',
      read: async (txId) => {
        const r = sqlite.prepare('SELECT reference, customer_id, version, status, amount, type, receiptKey FROM transactions WHERE reference=?').get(txId);
        return r
          ? {
              transactionId: r.reference,
              ownerUid: r.customer_id,
              version: r.version,
              status: r.status,
              amountMinor: r.amount * 100,
              currency: 'LKR',
              direction: r.type,
              protected: Boolean(r.receiptKey),
            }
          : null;
      },
      verifyIndependentEvidence: async (evId) =>
        evId === 'EVID_E2E_1'
          ? {
              transactionId: 'TX_E2E_1',
              ownerUid: 'OWNER_E2E',
              amountMinor: 1500000,
              currency: 'LKR',
              evidenceId: 'EVID_E2E_1',
              direction: 'DEPOSIT',
              issuerId: 'BANK_BOC',
              canonicalReference: 'BOC_E2E_001',
              state: 'CONFIRMED',
            }
          : null,
      commitVerifiedReview,
    };

    const [r1, r2] = await Promise.allSettled([
      reviewVerifiedSettlement('ADMIN_E2E', 'TX_E2E_1', 'EVID_E2E_1', settlementDeps),
      reviewVerifiedSettlement('ADMIN_E2E', 'TX_E2E_1', 'EVID_E2E_1', settlementDeps),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    assert.equal(fulfilled.length >= 1, true);
    assert.equal(sqlite.prepare('SELECT status FROM transactions WHERE reference=?').get('TX_E2E_1').status, 'COMPLETED');
    assert.equal(sqlite.prepare('SELECT count(*) n FROM settlement_audit_log').get().n, 1);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM notifications').get().n, 1);

    // 3. Monitoring strict allowlist: redacts sensitive fields, drops non-permitted keys,
    //    rejects unknown event types and raw URL routes.
    const logged = [];
    const monitor = createSecurityMonitor((e) => logged.push(e), () => 1700000005000);

    // 3a. Permitted event type + route: sensitive keys redacted, non-permitted keys dropped
    const ev1 = monitor.record('OCR_UNMATCHED', '/api/slips/verify-ocr', 200, {
      authorization: 'Bearer secret-token',
      securityCode: '1234',
      mismatchField: 'amount',    // permitted key for OCR_UNMATCHED
      secretHint: 'do-not-log',   // sensitive key name: should be redacted
    });
    assert.ok(ev1 !== null, 'valid event must not be null');
    assert.equal(monitor.getCount('OCR_UNMATCHED'), 1);
    assert.equal(ev1.metadata.authorization, '[REDACTED]');
    assert.equal(ev1.metadata.securityCode, '[REDACTED]');
    assert.equal(ev1.metadata.mismatchField, 'amount');
    // Non-permitted key 'tx' must be dropped entirely
    assert.equal(ev1.metadata.tx, undefined);
    // Sensitive 'secretHint' must be redacted
    assert.equal(ev1.metadata.secretHint, '[REDACTED]');

    // 3b. Unknown event type rejected (returns null, sink not called)
    const before = logged.length;
    const ev2 = monitor.record('UNKNOWN_EVENT_TYPE', '/api/slips/verify-ocr', 400);
    assert.equal(ev2, null, 'unknown event type must return null');
    assert.equal(logged.length, before, 'sink must not be called for rejected events');

    // 3c. Raw URL path (not a template) rejected
    const ev3 = monitor.record('AUTH_DENIED', '/api/transactions/OWNER_E2E/details', 401);
    assert.equal(ev3, null, 'raw URL paths must be rejected');

    // 3d. Multiline / log-injection value is stripped
    const ev4 = monitor.record('AUTH_DENIED', '/api/session', 401, {
      reason: 'bad\r\ninjected-header: evil',
      attemptCount: 3,
    });
    assert.ok(ev4 !== null);
    assert.ok(!ev4.metadata.reason.includes('\r'), 'CR stripped');
    assert.ok(!ev4.metadata.reason.includes('\n'), 'LF stripped');

    // 3e. Sink failures do not propagate
    const throwingSink = () => { throw new Error('sink blow up'); };
    const monitor2 = createSecurityMonitor(throwingSink);
    assert.doesNotThrow(() => monitor2.record('RATE_LIMITED', '/api/session', 429));
  } finally {
    sqlite.close();
  }
});


test('Worker OCR enforces customer and service budgets before inference', async t => {
  t.mock.method(Date, 'now', () => 1_800_000_000_000);
  const sqlite = new DatabaseSync(':memory:');
  try {
    for (const file of ['schema.sql','migrations/001_customer_ownership.sql','migrations/007_distributed_rate_limits.sql'])
      sqlite.exec(readFileSync(file,'utf8'));
    const credentials = [];
    for (let i=1;i<=13;i++) {
      const token=i.toString(16).padStart(64,'0');
      const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
      sqlite.prepare('INSERT INTO customer_credentials(key_hash,customer_id) VALUES (?,?)').run(digest,'TEST_'+i);
      credentials.push(token);
    }
    let calls=0;
    const env={DB:createSqliteD1(sqlite),AI:{run:async()=>{calls++;return {};}}};
    const invoke=token=>workerApp.request('/api/slips/verify-ocr',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({image_base64:jpegBase64})
    },env);
    for (const token of credentials.slice(0,12))
      for (let i=0;i<5;i++) assert.equal((await invoke(token)).status,200);
    const customer=await invoke(credentials[0]);
    assert.equal(customer.status,429);
    assert.equal(customer.headers.get('Retry-After'),'60');
    assert.equal((await invoke(credentials[12])).status,429);
    assert.equal(calls,60);
  } finally { sqlite.close(); }
});
