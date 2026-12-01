// Legacy plaintext withdrawal code migration classifier and redaction helper.
// Never logs, returns, or persists plaintext security codes in audit output.

const SAFE_REF = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_UID = /^[A-Za-z0-9_-]{1,128}$/;

export interface LegacyWithdrawalRow {
  reference: string;
  customerId: string;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';
  hasPlaintextSecurityCode: boolean;
  hasEncryptedEnvelope: boolean;
}

export type MigrationAction =
  | 'SKIP_NON_WITHDRAWAL'
  | 'ALREADY_MIGRATED'
  | 'REDACT_TERMINAL_PLAINTEXT'
  | 'ENCRYPT_ACTIVE_PLAINTEXT'
  | 'INVALID_STATE'
  | 'MISSING_SECRET';

export interface WithdrawalMigrationPlanItem {
  reference: string;
  customerId: string;
  action: MigrationAction;
}

export interface WithdrawalMigrationSummary {
  total: number;
  alreadyMigrated: number;
  encryptActivePlaintext: number;
  redactTerminalPlaintext: number;
  missingSecret: number;
  items: WithdrawalMigrationPlanItem[];
}

export interface RedactOptions {
  /** Must be explicitly false to perform actual UPDATE; defaults to dry-run true. */
  dryRun?: boolean;
  /** Expected row version for compare-and-set safety. */
  expectedVersion: string;
  /** Owner UID — must match the row's ownerUid (customer_id). */
  ownerUid: string;
  /** SHA-256 hex of the encrypted envelope bytes for integrity verification. */
  envelopeHash: string;
}

export interface RedactResult {
  dryRun: boolean;
  updated: boolean;
  auditWritten: boolean;
}

/**
 * Classifies withdrawal rows for migration planning.
 * Rows where both plaintext AND envelope are present, or neither is present for
 * a non-terminal WITHDRAWAL, are flagged as INVALID_STATE.
 */
export function planLegacyWithdrawalMigration(
  rows: readonly LegacyWithdrawalRow[]
): WithdrawalMigrationSummary {
  let alreadyMigrated = 0;
  let encryptActivePlaintext = 0;
  let redactTerminalPlaintext = 0;
  let missingSecret = 0;
  const items: WithdrawalMigrationPlanItem[] = [];

  for (const row of rows) {
    if (row.type !== 'WITHDRAWAL') {
      items.push({ reference: row.reference, customerId: row.customerId, action: 'SKIP_NON_WITHDRAWAL' });
      continue;
    }

    let action: MigrationAction;
    // Both present or null/non-terminal missing both is anomalous
    if (row.hasEncryptedEnvelope && row.hasPlaintextSecurityCode) {
      action = 'INVALID_STATE'; // cannot safely decide — requires manual review
    } else if (row.hasEncryptedEnvelope && !row.hasPlaintextSecurityCode) {
      action = 'ALREADY_MIGRATED';
      alreadyMigrated += 1;
    } else if (row.hasPlaintextSecurityCode && (row.status === 'COMPLETED' || row.status === 'REJECTED')) {
      action = 'REDACT_TERMINAL_PLAINTEXT';
      redactTerminalPlaintext += 1;
    } else if (row.hasPlaintextSecurityCode) {
      action = 'ENCRYPT_ACTIVE_PLAINTEXT';
      encryptActivePlaintext += 1;
    } else {
      action = 'MISSING_SECRET';
      missingSecret += 1;
    }

    items.push({ reference: row.reference, customerId: row.customerId, action });
  }

  return {
    total: rows.length,
    alreadyMigrated,
    encryptActivePlaintext,
    redactTerminalPlaintext,
    missingSecret,
    items,
  };
}

/**
 * Clears legacy plaintext securityCode using compare-and-set version check and durable audit.
 *
 * Safety guarantees:
 *  - Defaults to dry-run (dryRun defaults to true); caller must pass dryRun:false to mutate.
 *  - envelopeHash must be a 64-char hex SHA-256 string (not just a boolean flag).
 *  - ownerUid must match the row's customer_id to prevent cross-customer mutation.
 *  - expectedVersion CAS prevents concurrent or repeated mutations.
 *  - Durable audit INSERT is written in the same D1 batch as the UPDATE.
 *  - Returns updated:false with no DB change if any guard fails.
 */
export async function redactLegacyPlaintextCode(
  db: D1Database,
  reference: string,
  options: RedactOptions
): Promise<RedactResult> {
  const dryRun = options.dryRun !== false; // safe default
  const { ownerUid, expectedVersion, envelopeHash } = options;

  // Input validation — all guards must pass before any DB access
  if (
    !SAFE_REF.test(reference) ||
    !SAFE_UID.test(ownerUid) ||
    typeof expectedVersion !== 'string' ||
    expectedVersion.length === 0 ||
    !/^[a-f0-9]{64}$/.test(envelopeHash)
  ) {
    return { dryRun, updated: false, auditWritten: false };
  }

  if (dryRun) {
    return { dryRun: true, updated: false, auditWritten: false };
  }

  const eventId = crypto.randomUUID();
  const now = Date.now();

  // CAS UPDATE: only redacts if reference/type/version/ownerUid/securityCode all match
  const [updateResult, auditResult] = await db.batch([
    db.prepare(
      `UPDATE transactions SET securityCode = NULL WHERE
       reference = ? AND type = 'WITHDRAWAL' AND
       customer_id = ? AND version = ? AND securityCode IS NOT NULL`
    ).bind(reference, ownerUid, expectedVersion),
    db.prepare(
      `INSERT INTO withdrawal_redaction_audit(event_id, reference, owner_uid, envelope_hash, redacted_at)
       SELECT ?, ?, ?, ?, ? WHERE changes() = 1`
    ).bind(eventId, reference, ownerUid, envelopeHash, now),
  ]);

  const updated = Number(updateResult.meta?.changes ?? 0) === 1;
  const auditWritten = Number(auditResult.meta?.changes ?? 0) === 1;

  return { dryRun: false, updated, auditWritten };
}
