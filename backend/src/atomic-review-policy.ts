// Unmounted, pure policy for a future trusted transactional adapter.
// Every input must be read inside the SAME serializable transaction.
// No network, payout, or balance mutation. No client may call this policy.
import type { ReviewRecord, VerifiedReviewCommit } from './settlement-review';

export interface EvidenceClaim {
  transactionId: string;
  ownerUid: string;
  issuerId: string;
  evidenceId: string;
  canonicalReference: string;
  amountMinor: number;
  currency: 'LKR';
  direction: 'DEPOSIT' | 'WITHDRAWAL';
}
export type AtomicReviewDecision = 'WRITE_ONCE' | 'ALREADY_COMMITTED' | 'CONFLICT';

export function decideAtomicReview(input: VerifiedReviewCommit, current: ReviewRecord | null,
  membershipPresent: boolean, claim: EvidenceClaim | null): AtomicReviewDecision {
  if (!membershipPresent || !current || !current.protected ||
      current.transactionId !== input.transactionId || current.ownerUid !== input.ownerUid ||
      current.amountMinor !== input.amountMinor || current.currency !== input.currency ||
      current.direction !== input.direction) return 'CONFLICT';
  if (claim) {
    const same = claim.transactionId === input.transactionId && claim.ownerUid === input.ownerUid &&
      claim.issuerId === input.issuerId && claim.evidenceId === input.evidenceId && claim.canonicalReference === input.canonicalReference &&
      claim.amountMinor === input.amountMinor && claim.currency === input.currency &&
      claim.direction === input.direction;
    return same && current.status === 'COMPLETED' ? 'ALREADY_COMMITTED' : 'CONFLICT';
  }
  if (!['PENDING','PROCESSING'].includes(current.status) || current.version !== input.expectedVersion)
    return 'CONFLICT';
  return 'WRITE_ONCE';
}
