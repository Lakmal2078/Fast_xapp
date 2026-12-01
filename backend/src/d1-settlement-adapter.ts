import { createPinnedSettlementVerifier, type IndependentSettlementSource } from './settlement-evidence-source';
import type { EvidenceClaim } from './atomic-review-policy';
import { createAtomicReviewCommitter, type ReviewTransaction, type ReviewTransactionRunner } from './atomic-review-adapter';
import { lkrToMinor, reviewVerifiedSettlement, type ReviewRecord, type VerifiedReviewCommit } from './settlement-review';

export interface D1SettlementAdapterConfig {
  db: D1Database;
  /** Checks current admin/reviewer membership against a trusted store. */
  isAuthorizedMember: (actorUid: string) => Promise<boolean>;
  clock?: () => number;
}

interface TransactionRow {
  reference: string;
  customer_id: string | null;
  version: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';
  amount: number;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  receiptKey: string | null;
  has_no_legacy_code: 0 | 1;
}

interface ClaimRow {
  transaction_id: string;
  owner_uid: string;
  issuer_id: string;
  evidence_id: string;
  canonical_reference: string;
  amount_minor: number;
  currency: string;
  direction: 'DEPOSIT' | 'WITHDRAWAL';
}

interface EpochRow {
  epoch: number;
  frozen: number;
}

async function readRecord(db: D1Database, transactionId: string): Promise<ReviewRecord | null> {
  const row = await db
    .prepare(
      'SELECT reference, customer_id, version, status, amount, type, receiptKey, securityCode IS NULL AS has_no_legacy_code FROM transactions WHERE reference = ? LIMIT 1'
    )
    .bind(transactionId)
    .first<TransactionRow>();
  if (!row || !row.customer_id) return null;
  const amountMinor = lkrToMinor(row.amount);
  if (amountMinor === null) return null;
  return {
    transactionId: row.reference,
    ownerUid: row.customer_id,
    version: row.version,
    status: row.status,
    amountMinor,
    currency: 'LKR',
    direction: row.type,
    protected: row.type === 'DEPOSIT' ? Boolean(row.receiptKey) : row.has_no_legacy_code === 1,
  };
}

/**
 * D1-backed atomic settlement runner for createAtomicReviewCommitter.
 * Relies on D1/SQLite database triggers and unique constraints (migrations 006 and 008)
 * so stale-version CAS, duplicate evidence, duplicate notifications, or
 * authorization epoch changes abort the entire db.batch() without partial commits.
 */
export function createD1SettlementRunner(
  config: D1SettlementAdapterConfig
): ReviewTransactionRunner {
  const clock = config.clock ?? Date.now;

  return {
    async run<T>(callback: (tx: ReviewTransaction) => Promise<T>): Promise<T> {
      const epochRow = await config.db
        .prepare('SELECT epoch, frozen FROM auth_epoch_state WHERE id = 1')
        .first<EpochRow>();
      if (!epochRow || epochRow.frozen !== 0) {
        throw new Error('Authorization frozen');
      }
      const capturedEpoch = epochRow.epoch;

      const statements: D1PreparedStatement[] = [];
      let completeIndex = -1;
      let nextVersion = '';

      const tx: ReviewTransaction = {
        async membershipPresent(actorUid: string): Promise<boolean> {
          return config.isAuthorizedMember(actorUid);
        },

        readRecord: transactionId => readRecord(config.db,transactionId),

        async readClaim(issuerId: string, canonicalReference: string): Promise<EvidenceClaim | null> {
          const row = await config.db
            .prepare(
              'SELECT transaction_id, owner_uid, issuer_id, evidence_id, canonical_reference, amount_minor, currency, direction FROM settlement_evidence_claims WHERE issuer_id = ? AND canonical_reference = ? LIMIT 1'
            )
            .bind(issuerId, canonicalReference)
            .first<ClaimRow>();
          if (!row) return null;
          return {
            transactionId: row.transaction_id,
            ownerUid: row.owner_uid,
            issuerId: row.issuer_id,
            evidenceId: row.evidence_id,
            canonicalReference: row.canonical_reference,
            amountMinor: row.amount_minor,
            currency: row.currency as 'LKR',
            direction: row.direction,
          };
        },

        async createClaim(claim: EvidenceClaim): Promise<void> {
          statements.push(
            config.db
              .prepare(
                'INSERT INTO settlement_evidence_claims(issuer_id, canonical_reference, transaction_id, owner_uid, amount_minor, currency, direction, created_at, evidence_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                claim.issuerId,
                claim.canonicalReference,
                claim.transactionId,
                claim.ownerUid,
                claim.amountMinor,
                claim.currency,
                claim.direction,
                clock(),
                claim.evidenceId
              )
          );
        },

        async complete(transactionId: string, expectedVersion: string): Promise<void> {
          completeIndex = statements.length;
          nextVersion = crypto.randomUUID();
          statements.push(
            config.db
              .prepare(
                "UPDATE transactions SET status = 'COMPLETED', version = ? WHERE reference = ? AND version = ? AND status IN ('PENDING', 'PROCESSING')"
              )
              .bind(nextVersion, transactionId, expectedVersion)
          );
        },

        async createNotification(transactionId: string, ownerUid: string): Promise<void> {
          statements.push(
            config.db
              .prepare(
                'INSERT INTO notifications(title, message, isRead, createdAt, owner_uid, transaction_reference) VALUES (?, ?, 0, ?, ?, ?)'
              )
              .bind(
                'Transaction Completed',
                `Verified settlement completed for ${transactionId}`,
                clock(),
                ownerUid,
                transactionId
              )
          );
        },

        async createAudit(input: VerifiedReviewCommit): Promise<void> {
          const now = clock();
          statements.push(
            config.db
              .prepare(
                'INSERT INTO settlement_audit_log(audit_id, actor_uid, transaction_id, evidence_id, issuer_id, canonical_reference, amount_minor, currency, direction, created_at, owner_uid, auth_epoch, transaction_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                crypto.randomUUID(),
                input.actorUid,
                input.transactionId,
                input.evidenceId,
                input.issuerId,
                input.canonicalReference,
                input.amountMinor,
                input.currency,
                input.direction,
                now,
                input.ownerUid,
                capturedEpoch,
                nextVersion
              )
          );
          statements.push(
            config.db
              .prepare(
                "INSERT INTO firestore_sync_outbox(outbox_id, transaction_id, owner_uid, target_status, amount_lkr, transaction_version, evidence_id, state, attempts, created_at, updated_at, amount_unit) VALUES (?, ?, ?, 'COMPLETED', ?, ?, ?, 'PENDING', 0, ?, ?, 'LKR')"
              )
              .bind(
                crypto.randomUUID(),
                input.transactionId,
                input.ownerUid,
                input.amountMinor / 100,
                nextVersion || input.expectedVersion,
                input.evidenceId,
                now,
                now
              )
          );
        },
      };

      const outcome = await callback(tx);
      if (statements.length > 0) {
        const results = await config.db.batch(statements);
        if (results.length !== statements.length || results.some((r) => r.success !== true)) {
          throw new Error('Atomic settlement batch failed');
        }
        if (completeIndex >= 0 && Number(results[completeIndex]?.meta?.changes ?? 0) !== 1) {
          throw new Error('Settlement compare-and-set conflict');
        }
      }
      return outcome;
    },
  };
}


// Bind the approved independent source and member check in the private runtime.
export function createD1SettlementReview(config: D1SettlementAdapterConfig & {
  issuerId: string;
  evidenceSource: IndependentSettlementSource;
}) {
  const deps = {
    authorized: config.isAuthorizedMember,
    read: (transactionId: string) => readRecord(config.db,transactionId),
    verifyIndependentEvidence: createPinnedSettlementVerifier(config.issuerId,config.evidenceSource),
    commitVerifiedReview: createAtomicReviewCommitter(createD1SettlementRunner(config))
  };
  return (actorUid: string, transactionId: string, evidenceId: string) =>
    reviewVerifiedSettlement(actorUid,transactionId,evidenceId,deps);
}
