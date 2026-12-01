import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const built = buildSync({
  entryPoints: ['src/r2-retention-runner.ts'],
  bundle: true,
  write: false,
  platform: 'neutral',
  format: 'esm',
}).outputFiles[0].text;
const { runR2ReceiptRetention } = await import(
  'data:text/javascript;base64,' + Buffer.from(built).toString('base64')
);

// Null bucket — deletion is intentionally unavailable; bucket is never called
const nullBucket = {
  async head() { throw new Error('bucket.head must not be called in dry-run'); },
  async delete() { throw new Error('bucket.delete must not be called in dry-run'); },
};

const now = 1_700_000_000_000;
const old = now - 10 * 24 * 60 * 60 * 1000;

function evidence(overrides = {}) {
  return {
    path: 'receipts/U1/TX_ORPHAN/slip.jpg',
    uploadedAt: old,
    etag: 'etag-orphan',
    referenceState: 'UNREFERENCED',
    uploadState: 'INACTIVE',
    inventoryComplete: true,
    checkedAt: now - 1000,
    ...overrides,
  };
}

test('R2 retention runner always returns dryRun:true and never calls bucket', async () => {
  const evidences = [
    evidence({ path: 'receipts/U1/TX_ACTIVE/slip.jpg', referenceState: 'REFERENCED', etag: 'e1', checkedAt: now - 1000 }),
    evidence({ path: 'receipts/U1/TX_ORPHAN/slip.jpg', checkedAt: now - 1000 }),
  ];

  const result = await runR2ReceiptRetention(nullBucket, evidences, { now });
  assert.equal(result.dryRun, true);
  assert.equal(result.retained, 1);
  assert.equal(result.candidates, 1);
  assert.equal(result.skippedStale, 0);
  assert.ok(Array.isArray(result.candidateList));
  assert.equal(result.candidateList.length, 1);
  assert.equal(result.candidateList[0].path, 'receipts/U1/TX_ORPHAN/slip.jpg');
  assert.equal(result.candidateList[0].ownerUid, 'U1');
  assert.equal(result.candidateList[0].transactionRef, 'TX_ORPHAN');
  assert.equal(result.candidateList[0].etag, 'etag-orphan');
});

test('R2 retention runner skips stale evidence items (checkedAt too old)', async () => {
  const staleCheckedAt = now - 120_000; // 2 min old, beyond 60s tolerance
  const evidences = [
    evidence({ checkedAt: staleCheckedAt }),
    evidence({ path: 'receipts/U2/TX2/slip.jpg', checkedAt: now - 1000 }),
  ];

  const result = await runR2ReceiptRetention(nullBucket, evidences, { now });
  assert.equal(result.skippedStale, 1);
  assert.equal(result.candidates, 1);
});

test('R2 retention runner candidateList contains ownerUid and transactionRef from path', async () => {
  const evidences = [
    evidence({ path: 'receipts/OWNER_X/TX_REF_Y/slip.jpg', checkedAt: now - 500 }),
  ];
  const result = await runR2ReceiptRetention(nullBucket, evidences, { now });
  assert.equal(result.candidateList[0].ownerUid, 'OWNER_X');
  assert.equal(result.candidateList[0].transactionRef, 'TX_REF_Y');
});

test('R2 retention runner retains referenced objects', async () => {
  const evidences = [
    evidence({ referenceState: 'REFERENCED', checkedAt: now - 100 }),
  ];
  const result = await runR2ReceiptRetention(nullBucket, evidences, { now });
  assert.equal(result.retained, 1);
  assert.equal(result.candidates, 0);
  assert.equal(result.candidateList.length, 0);
});

test('R2 retention runner with custom freshnessToleranceMs', async () => {
  // 10s tolerance
  const evidences = [
    evidence({ checkedAt: now - 5_000 }),  // fresh: within 10s
    evidence({ path: 'receipts/U3/TX3/x.jpg', checkedAt: now - 15_000 }), // stale
  ];
  const result = await runR2ReceiptRetention(nullBucket, evidences, { now, freshnessToleranceMs: 10_000 });
  assert.equal(result.candidates, 1);
  assert.equal(result.skippedStale, 1);
});
