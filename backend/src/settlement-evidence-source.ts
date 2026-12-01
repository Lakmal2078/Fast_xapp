import type { VerifiedSettlement } from './settlement-review';

const id = /^[A-Za-z0-9_-]{1,128}$/;
function validId(value: unknown): value is string {
  return typeof value === 'string' && id.test(value);
}
export interface IndependentSettlementSource {
  // Must be backed by an independently authenticated, read-only provider feed,
  // not an operator assertion or client receipt. No implementation shipped.
  readConfirmedEvidence(evidenceId: string): Promise<VerifiedSettlement | null>;
}
export function createPinnedSettlementVerifier(issuerId: string, source: IndependentSettlementSource) {
  if (!validId(issuerId) || !source || typeof source.readConfirmedEvidence !== 'function')
    throw new Error('Invalid settlement source');
  return async (evidenceId: string): Promise<VerifiedSettlement | null> => {
    if (!validId(evidenceId)) return null;
    try {
      const row = await source.readConfirmedEvidence(evidenceId);
      if (!row || row.issuerId !== issuerId || row.evidenceId !== evidenceId ||
          row.state !== 'CONFIRMED' || row.currency !== 'LKR' ||
          !['DEPOSIT','WITHDRAWAL'].includes(row.direction) ||
          ![row.transactionId,row.ownerUid,row.canonicalReference].every(validId) ||
          !Number.isSafeInteger(row.amountMinor) || row.amountMinor <= 0) return null;
      // Copy only approved fields; do not carry provider payloads or PII.
      return {transactionId:row.transactionId,ownerUid:row.ownerUid,amountMinor:row.amountMinor,
        currency:'LKR',evidenceId,issuerId,canonicalReference:row.canonicalReference,
        direction:row.direction,state:'CONFIRMED'};
    } catch { return null; }
  };
}
