-- Transaction and Firestore amounts are whole rupees. New provider evidence
-- uses minor units. Existing outbox rows require independent reconciliation.
ALTER TABLE firestore_sync_outbox ADD COLUMN amount_unit TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (amount_unit IN ('UNVERIFIED', 'LKR'));
ALTER TABLE settlement_audit_log ADD COLUMN transaction_version TEXT;
DROP TRIGGER trg_guard_settlement_claim_insert;
DROP TRIGGER trg_guard_settlement_audit_insert;

CREATE TRIGGER IF NOT EXISTS trg_guard_settlement_claim_insert
BEFORE INSERT ON settlement_evidence_claims
BEGIN
    SELECT RAISE(ABORT, 'AUTH_FROZEN')
    WHERE (SELECT frozen FROM auth_epoch_state WHERE id = 1) != 0;

    SELECT RAISE(ABORT, 'SETTLEMENT_CLAIM_MISMATCH')
    WHERE NOT EXISTS (
        SELECT 1 FROM transactions
        WHERE reference = NEW.transaction_id
          AND customer_id = NEW.owner_uid
          AND typeof(amount) = 'integer'
          AND amount BETWEEN 1 AND 90071992547409
          AND amount * 100 = NEW.amount_minor
          AND NEW.currency = 'LKR'
          AND type = NEW.direction
          AND status IN ('PENDING', 'PROCESSING')
    );
END;

-- Guard 2: Audit insert aborts the entire D1 batch if CAS did not transition the transaction to COMPLETED
-- or if the authorization epoch changed / froze before commit.
CREATE TRIGGER IF NOT EXISTS trg_guard_settlement_audit_insert
BEFORE INSERT ON settlement_audit_log
BEGIN
    SELECT RAISE(ABORT, 'AUTH_EPOCH_MISMATCH')
    WHERE (SELECT frozen FROM auth_epoch_state WHERE id = 1) != 0
       OR (SELECT epoch FROM auth_epoch_state WHERE id = 1) != NEW.auth_epoch;

    SELECT RAISE(ABORT, 'SETTLEMENT_CAS_NOT_COMPLETED')
    WHERE NOT EXISTS (
        SELECT 1 FROM transactions
        WHERE reference = NEW.transaction_id
          AND status = 'COMPLETED'
          AND version = NEW.transaction_version
          AND customer_id = NEW.owner_uid
          AND typeof(amount) = 'integer'
          AND amount BETWEEN 1 AND 90071992547409
          AND amount * 100 = NEW.amount_minor
          AND NEW.currency = 'LKR'
          AND type = NEW.direction
    );
END;
