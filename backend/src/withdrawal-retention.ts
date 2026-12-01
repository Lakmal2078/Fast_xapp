// Logical access expiry and offline deletion-candidate policy. No storage mutations.
export const MAX_WITHDRAWAL_RETENTION_MS = 86_400_000;

export function withdrawalExpiresAt(createdAt: number, retentionMs: number, now: number): number | null {
  if (![createdAt, retentionMs, now].every(Number.isSafeInteger) ||
      createdAt < 0 || now < createdAt || retentionMs < 1 ||
      retentionMs > MAX_WITHDRAWAL_RETENTION_MS) return null;
  const expiresAt = createdAt + retentionMs;
  return Number.isSafeInteger(expiresAt) ? expiresAt : null;
}

export interface WithdrawalRetentionEvidence {
  parentCreatedAt: number;
  envelopeCreatedAt: number;
  checkedAt: number;
  inventoryComplete: boolean;
  legalHold: boolean;
  auditPreserved: boolean;
  // Independently read current version; required for later operator CAS.
  envelopeVersion: string;
}

export function classifyWithdrawalRetention(
  evidence: WithdrawalRetentionEvidence, now: number, retentionMs: number
): 'RETAIN' | 'EXPIRED_REVIEW_CANDIDATE' {
  const expires = withdrawalExpiresAt(evidence.parentCreatedAt, retentionMs, now);
  if (expires === null || expires > now || evidence.envelopeCreatedAt !== evidence.parentCreatedAt ||
      !Number.isSafeInteger(evidence.checkedAt) || evidence.checkedAt < evidence.parentCreatedAt ||
      evidence.checkedAt > now || now - evidence.checkedAt > 60_000 ||
      evidence.inventoryComplete !== true || evidence.legalHold !== false ||
      evidence.auditPreserved !== true || typeof evidence.envelopeVersion !== 'string' ||
      !evidence.envelopeVersion.trim() || evidence.envelopeVersion.length > 256) return 'RETAIN';
  return 'EXPIRED_REVIEW_CANDIDATE';
}
