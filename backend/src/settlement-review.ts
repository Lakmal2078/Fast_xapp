// Unmounted internal verification contract, not a payment or payout API.
// The provider must attest an independently verified completed settlement.
// A receipt digest or operator-entered reference alone is never proof.
export interface ReviewRecord {
  transactionId: string;
  ownerUid: string;
  version: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';
  amountMinor: number;
  currency: 'LKR';
  direction: 'DEPOSIT' | 'WITHDRAWAL';
  protected: boolean;
}
export interface VerifiedSettlement {
  transactionId: string;
  ownerUid: string;
  amountMinor: number;
  currency: 'LKR';
  evidenceId: string;
  direction: 'DEPOSIT' | 'WITHDRAWAL';
  issuerId: string;
  canonicalReference: string;
  state: 'CONFIRMED' | 'UNCONFIRMED';
}
export interface VerifiedReviewCommit {
  actorUid: string; transactionId: string; expectedVersion: string;
  evidenceId: string; ownerUid: string; amountMinor: number; currency: 'LKR';
  direction: 'DEPOSIT' | 'WITHDRAWAL'; issuerId: string; canonicalReference: string;
}
export interface SettlementReviewDependencies {
  authorized(actorUid: string): Promise<boolean>;
  read(transactionId: string): Promise<ReviewRecord | null>;
  verifyIndependentEvidence(evidenceId: string): Promise<VerifiedSettlement | null>;
  // Adapter MUST atomically recheck current membership, record version/status,
  // uniqueness of evidenceId, and write completion + notification + durable audit.
  // No external money movement, network retries or plaintext in this operation.
  commitVerifiedReview(input: VerifiedReviewCommit): Promise<'COMMITTED' | 'ALREADY_COMMITTED' | 'CONFLICT'>;
}
export function lkrToMinor(amountLkr: number): number | null {
  if (!Number.isSafeInteger(amountLkr) || amountLkr <= 0) return null;
  const minor = amountLkr * 100;
  return Number.isSafeInteger(minor) ? minor : null;
}

const id = /^[A-Za-z0-9_-]{1,128}$/;
export async function reviewVerifiedSettlement(actorUid: string, transactionId: string,
  evidenceId: string, deps: SettlementReviewDependencies): Promise<'COMMITTED' | 'ALREADY_COMMITTED'> {
  try {
    if (![actorUid,transactionId,evidenceId].every(x=>id.test(x)) || !await deps.authorized(actorUid))
      throw new Error();
    const r = await deps.read(transactionId);
    if (!r || r.transactionId !== transactionId || !id.test(r.ownerUid) ||
        !r.protected || !['PENDING','PROCESSING','COMPLETED'].includes(r.status) ||
        !r.version || r.version.length > 256 || !Number.isSafeInteger(r.amountMinor) ||
        r.amountMinor <= 0 || r.currency !== 'LKR' || !['DEPOSIT','WITHDRAWAL'].includes(r.direction)) throw new Error();
    const v = await deps.verifyIndependentEvidence(evidenceId);
    if (!v || v.state !== 'CONFIRMED' || v.evidenceId !== evidenceId ||
        v.transactionId !== transactionId || v.ownerUid !== r.ownerUid ||
        v.amountMinor !== r.amountMinor || v.currency !== r.currency || v.direction !== r.direction ||
        !id.test(v.issuerId) || !id.test(v.canonicalReference) ||
        !await deps.authorized(actorUid)) throw new Error();
    const result = await deps.commitVerifiedReview({actorUid,transactionId,expectedVersion:r.version,
      evidenceId,ownerUid:r.ownerUid,amountMinor:r.amountMinor,currency:r.currency,
      direction:r.direction,issuerId:v.issuerId,canonicalReference:v.canonicalReference});
    if (result !== 'COMMITTED' && result !== 'ALREADY_COMMITTED') throw new Error();
    return result;
  } catch { throw new Error('Settlement review unavailable'); }
}
