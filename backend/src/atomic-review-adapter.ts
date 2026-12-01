// Internal adapter composition; not mounted or connected to live persistence.
// The runner must supply a serializable transaction, retry safely, and roll
// back EVERY write on any throw. No external calls may occur in its callback.
import { decideAtomicReview, type EvidenceClaim } from './atomic-review-policy';
import type { ReviewRecord, VerifiedReviewCommit } from './settlement-review';

export interface ReviewTransaction {
  membershipPresent(actorUid: string): Promise<boolean>;
  readRecord(transactionId: string): Promise<ReviewRecord | null>;
  readClaim(issuerId: string, canonicalReference: string): Promise<EvidenceClaim | null>;
  // Create-only writes with database-enforced canonical claim uniqueness.
  createClaim(claim: EvidenceClaim): Promise<void>;
  // Compare-and-set must throw if expectedVersion or active status no longer matches.
  complete(transactionId: string, expectedVersion: string): Promise<void>;
  createNotification(transactionId: string, ownerUid: string): Promise<void>;
  createAudit(input: VerifiedReviewCommit): Promise<void>;
}
export interface ReviewTransactionRunner {
  run<T>(callback: (tx: ReviewTransaction) => Promise<T>): Promise<T>;
}

const id = /^[A-Za-z0-9_-]{1,128}$/;
export function createAtomicReviewCommitter(runner: ReviewTransactionRunner) {
  return async (input: VerifiedReviewCommit): Promise<'COMMITTED'|'ALREADY_COMMITTED'|'CONFLICT'> => {
    if (![input.actorUid,input.transactionId,input.ownerUid,input.evidenceId,input.issuerId,input.canonicalReference]
        .every(value=>typeof value==='string' && id.test(value)) ||
        typeof input.expectedVersion !== 'string' || !input.expectedVersion || input.expectedVersion.length>256 ||
        !Number.isSafeInteger(input.amountMinor) || input.amountMinor<=0 ||
        input.currency!=='LKR' || !['DEPOSIT','WITHDRAWAL'].includes(input.direction)) return 'CONFLICT';
    // Snapshot primitives before asynchronous execution.
    const expected={...input};
    try {
      return await runner.run(async tx=>{
        const member=await tx.membershipPresent(expected.actorUid);
        if (!member) return 'CONFLICT';
        const current=await tx.readRecord(expected.transactionId);
        const claim=await tx.readClaim(expected.issuerId,expected.canonicalReference);
        const decision=decideAtomicReview(expected,current,member,claim);
        if (decision !== 'WRITE_ONCE') return decision;
        await tx.createClaim({
          transactionId:expected.transactionId,ownerUid:expected.ownerUid,
          issuerId:expected.issuerId,evidenceId:expected.evidenceId,canonicalReference:expected.canonicalReference,
          amountMinor:expected.amountMinor,currency:expected.currency,direction:expected.direction
        });
        await tx.complete(expected.transactionId,expected.expectedVersion);
        await tx.createNotification(expected.transactionId,expected.ownerUid);
        await tx.createAudit(expected);
        return 'COMMITTED';
      });
    } catch {
      // A concurrent commit may have won or its acknowledgement may have been
      // lost. Re-read without writing and accept only the exact committed proof.
      try {
        const replay = await runner.run(async tx => {
          if (!await tx.membershipPresent(expected.actorUid)) return 'CONFLICT';
          return decideAtomicReview(expected,await tx.readRecord(expected.transactionId),true,
            await tx.readClaim(expected.issuerId,expected.canonicalReference));
        });
        if (replay === 'ALREADY_COMMITTED') return replay;
      } catch { /* Preserve the generic service error. */ }
      throw new Error('Review commit unavailable');
    }
  };
}
