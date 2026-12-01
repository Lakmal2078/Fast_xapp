// Durable D1 -> Firestore settlement synchronization outbox (Task 4).
// Ensures D1 settlement completions propagate idempotently to Firestore (the Android authoritative view)
// without unsafe dual writes during the D1 settlement transaction.

import { lkrToMinor } from './settlement-review';

const FAILED_RETRY_MS = 5 * 60_000;

export interface OutboxRow {
  outbox_id: string;
  transaction_id: string;
  owner_uid: string;
  target_status: 'COMPLETED' | 'REJECTED';
  amount_lkr: number;
  transaction_version: string;
  evidence_id: string;
  state: 'PENDING' | 'SYNCED' | 'FAILED';
  attempts: number;
}

export interface FirestoreOutboxSink {
  syncCompletedTransaction(row: OutboxRow, direction: string): Promise<void>;
}

export interface OutboxProcessSummary {
  processed: number;
  synced: number;
  failed: number;
}

export async function processSettlementOutbox(
  db: D1Database,
  sink: FirestoreOutboxSink,
  options: { limit?: number; clock?: () => number } = {}
): Promise<OutboxProcessSummary> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const clock = options.clock ?? Date.now;

  const {results} = await db.prepare(`
    SELECT outbox_id, transaction_id, owner_uid, target_status, amount_lkr,
           transaction_version, evidence_id, state, attempts
    FROM firestore_sync_outbox
    WHERE amount_unit = 'LKR' AND
      (state = 'PENDING' OR (state = 'FAILED' AND updated_at <= ?))
    ORDER BY updated_at, outbox_id LIMIT ?
  `).bind(clock()-FAILED_RETRY_MS,limit).all<OutboxRow>();

  let synced = 0;
  let failed = 0;

  for (const row of results) {
    const now = clock();
    try {
      // Verify authoritative D1 state before syncing to Firestore.
      const amountMinor = lkrToMinor(row.amount_lkr);
      const tx = amountMinor === null || row.target_status !== 'COMPLETED' ? null :
        await db.prepare(`
          SELECT t.type FROM transactions t
          JOIN settlement_audit_log a ON a.transaction_id=t.reference AND a.owner_uid=t.customer_id
            AND a.transaction_version=t.version AND a.direction=t.type
          JOIN settlement_evidence_claims c ON c.transaction_id=t.reference AND c.owner_uid=t.customer_id
            AND c.issuer_id=a.issuer_id AND c.canonical_reference=a.canonical_reference
            AND c.amount_minor=a.amount_minor AND c.currency=a.currency
            AND c.direction=t.type AND c.evidence_id=a.evidence_id
          WHERE t.reference=? AND t.customer_id=? AND t.status='COMPLETED'
            AND t.amount=? AND t.version=? AND a.evidence_id=? AND a.amount_minor=? AND a.currency='LKR'
          LIMIT 1
        `).bind(row.transaction_id,row.owner_uid,row.amount_lkr,row.transaction_version,
          row.evidence_id,amountMinor).first<{type:string}>();
      if (!tx || !['DEPOSIT','WITHDRAWAL'].includes(tx.type))
        throw new Error('Authoritative D1 state mismatch');

      await sink.syncCompletedTransaction(row, tx.type);

      const updated = await db
        .prepare(
          "UPDATE firestore_sync_outbox SET state = 'SYNCED', attempts = attempts + 1, last_error = NULL, updated_at = ? WHERE outbox_id = ? AND state = ? AND attempts = ?"
        )
        .bind(now, row.outbox_id, row.state, row.attempts)
        .run();
      synced += Number(updated.meta.changes ?? 0);
    } catch {
      const updated = await db
        .prepare(
          "UPDATE firestore_sync_outbox SET state = CASE WHEN attempts + 1 >= 5 THEN 'FAILED' ELSE 'PENDING' END, attempts = attempts + 1, last_error = 'Sync failed', updated_at = ? WHERE outbox_id = ? AND state = ? AND attempts = ?"
        )
        .bind(now, row.outbox_id, row.state, row.attempts)
        .run();
      failed += Number(updated.meta.changes ?? 0);
    }
  }

  return { processed: results.length, synced, failed };
}
