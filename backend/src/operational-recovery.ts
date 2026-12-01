// Read-only internal inspection; no automatic retry, deletion, restore or unfreeze.
// Use a consistent restored copy for local rehearsal; real targets need approval.
export interface RecoveryEvidence {
  checkedAt: number;
  ingressClosed: boolean;
  firestoreFrozen: boolean;
  drained: boolean;
  backupVerified: boolean;
  auditPreserved: boolean;
  keysPreserved: boolean;
  independentReconciliation: boolean;
}
interface RecoveryCounts {
  frozen: number;
  epoch: number;
  pendingRevocations: number;
  pendingOutbox: number;
  failedOutbox: number;
  mismatchedOutbox: number;
}
export type RecoveryBlocker = 'EVIDENCE_INCOMPLETE' | 'DATABASE_UNAVAILABLE' |
  'D1_NOT_FROZEN' | 'REVOCATION_PENDING' | 'OUTBOX_PENDING' | 'OUTBOX_FAILED' | 'OUTBOX_MISMATCH';

export async function inspectRecovery(db: D1Database, evidence: RecoveryEvidence, now: number):
  Promise<{decision:'HOLD'|'HUMAN_REVIEW_REQUIRED'; blockers:RecoveryBlocker[]; counts?:RecoveryCounts}> {
  const blockers: RecoveryBlocker[]=[];
  if (!Number.isSafeInteger(now) || now<0 || !Number.isSafeInteger(evidence.checkedAt) ||
      evidence.checkedAt<0 || evidence.checkedAt>now || now-evidence.checkedAt>60_000 ||
      ![evidence.ingressClosed,evidence.firestoreFrozen,evidence.drained,evidence.backupVerified,
        evidence.auditPreserved,evidence.keysPreserved,evidence.independentReconciliation].every(v=>v===true))
    blockers.push('EVIDENCE_INCOMPLETE');
  try {
    const row=await db.prepare(`SELECT frozen,epoch,
      (SELECT count(*) FROM provision_events WHERE event_type='REVOCATION_PENDING') AS pendingRevocations,
      (SELECT count(*) FROM firestore_sync_outbox WHERE state='PENDING') AS pendingOutbox,
      (SELECT count(*) FROM firestore_sync_outbox WHERE state='FAILED') AS failedOutbox,
      (SELECT count(*) FROM firestore_sync_outbox o WHERE NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.reference=o.transaction_id
          AND t.customer_id=o.owner_uid AND t.status=o.target_status
          AND t.amount=o.amount_lkr AND t.version=o.transaction_version
          AND t.type IN ('DEPOSIT','WITHDRAWAL')
          AND EXISTS (SELECT 1 FROM settlement_evidence_claims c
            WHERE c.transaction_id=t.reference AND c.owner_uid=t.customer_id
              AND c.evidence_id=o.evidence_id AND c.amount_minor=t.amount
              AND c.direction=t.type AND c.currency='LKR')
          AND EXISTS (SELECT 1 FROM settlement_audit_log a
            WHERE a.transaction_id=t.reference AND a.owner_uid=t.customer_id
              AND a.evidence_id=o.evidence_id AND a.amount_minor=t.amount
              AND a.direction=t.type AND a.currency='LKR')
      )) AS mismatchedOutbox FROM auth_epoch_state WHERE id=1`).first<RecoveryCounts>();
    if (!row || ![row.frozen,row.epoch,row.pendingRevocations,row.pendingOutbox,
      row.failedOutbox,row.mismatchedOutbox].every(v=>Number.isSafeInteger(v)&&v>=0) ||
      ![0,1].includes(row.frozen) || row.epoch<1) throw new Error();
    const counts: RecoveryCounts={frozen:row.frozen,epoch:row.epoch,pendingRevocations:row.pendingRevocations,
      pendingOutbox:row.pendingOutbox,failedOutbox:row.failedOutbox,mismatchedOutbox:row.mismatchedOutbox};
    if (counts.frozen!==1) blockers.push('D1_NOT_FROZEN');
    if (counts.pendingRevocations>0) blockers.push('REVOCATION_PENDING');
    if (counts.pendingOutbox>0) blockers.push('OUTBOX_PENDING');
    if (counts.failedOutbox>0) blockers.push('OUTBOX_FAILED');
    if (counts.mismatchedOutbox>0) blockers.push('OUTBOX_MISMATCH');
    return {decision:blockers.length?'HOLD':'HUMAN_REVIEW_REQUIRED',blockers,counts};
  } catch {
    return {decision:'HOLD',blockers:[...blockers,'DATABASE_UNAVAILABLE']};
  }
}
