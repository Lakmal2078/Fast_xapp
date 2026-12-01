import { classifyReceiptRetention, type RetentionEvidence } from './receipt-retention-policy';

// Actual deletion is intentionally unavailable: R2 does not provide conditional-delete
// guarantees (delete-if-etag-matches) in a single atomic operation. Keeping deletion
// unavailable prevents TOCTOU races where the ETag head() check and the delete() are
// separated by a racing upload. Only dry-run manifest output is provided; a human
// operator with verified access must action candidates after independent confirmation.

export interface RetentionRunOptions {
  graceMs?: number;
  now?: number;
  /** Freshness tolerance: checkedAt must be within this many ms of now. Default: 60_000. */
  freshnessToleranceMs?: number;
}

export interface RetentionCandidate {
  path: string;
  ownerUid: string;
  transactionRef: string;
  etag: string;
  uploadedAt: number;
  checkedAt: number;
}

export interface RetentionManifest {
  dryRun: true;
  checkedAt: number;
  retained: number;
  candidates: number;
  skippedStale: number;
  candidateList: RetentionCandidate[];
}

/**
 * Evaluates R2 receipt retention candidates using classifyReceiptRetention.
 * Always dry-run only. Returns a durable manifest of candidates for operator review.
 *
 * Freshness check: evidence items whose checkedAt is older than freshnessToleranceMs
 * before `now` are skipped (counted as skippedStale) to prevent acting on stale inventory.
 */
export async function runR2ReceiptRetention(
  _bucket: R2Bucket,
  evidences: readonly RetentionEvidence[],
  options: RetentionRunOptions = {}
): Promise<RetentionManifest> {
  const now = options.now ?? Date.now();
  const graceMs = options.graceMs ?? 7 * 24 * 60 * 60 * 1000;
  const freshnessToleranceMs = options.freshnessToleranceMs ?? 60_000;

  let retained = 0;
  let candidates = 0;
  let skippedStale = 0;
  const candidateList: RetentionCandidate[] = [];

  for (const item of evidences) {
    // Freshness check: skip items whose checkedAt is too old
    if (now - item.checkedAt > freshnessToleranceMs) {
      skippedStale += 1;
      continue;
    }

    const decision = classifyReceiptRetention(item, now, graceMs);
    if (decision !== 'REVIEW_CANDIDATE') {
      retained += 1;
      continue;
    }

    candidates += 1;
    // Parse ownerUid and transactionRef from path: receipts/<ownerUid>/<txRef>/...
    const parts = item.path.split('/');
    const ownerUid = parts[1] ?? '';
    const transactionRef = parts[2] ?? '';
    candidateList.push({
      path: item.path,
      ownerUid,
      transactionRef,
      etag: item.etag,
      uploadedAt: item.uploadedAt,
      checkedAt: item.checkedAt,
    });
  }

  return {
    dryRun: true,
    checkedAt: now,
    retained,
    candidates,
    skippedStale,
    candidateList,
  };
}
