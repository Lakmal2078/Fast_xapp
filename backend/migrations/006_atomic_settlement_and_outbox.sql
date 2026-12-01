-- Phase 20+ / Tasks 3, 4, 11: Additive D1 hardening for atomic settlement,
-- authorization epoch enforcement, owner-scoped notifications, and Firestore sync outbox.

-- 1. Authorization epoch & durable freeze state (enforced inside D1 batch transactions)
CREATE TABLE IF NOT EXISTS auth_epoch_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    epoch INTEGER NOT NULL DEFAULT 1,
    frozen INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO auth_epoch_state(id, epoch, frozen, updated_at) VALUES (1, 1, 0, 0);

-- 2. Owner-scoped notifications with DB-enforced uniqueness per transaction completion
ALTER TABLE notifications ADD COLUMN owner_uid TEXT;
ALTER TABLE notifications ADD COLUMN transaction_reference TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_tx_completion
    ON notifications(transaction_reference) WHERE transaction_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_owner_time
    ON notifications(owner_uid, createdAt DESC);

-- 3. Strengthen settlement_evidence_claims & settlement_audit_log
ALTER TABLE settlement_evidence_claims ADD COLUMN evidence_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlement_claims_evidence_id
    ON settlement_evidence_claims(evidence_id) WHERE evidence_id IS NOT NULL;

ALTER TABLE settlement_audit_log ADD COLUMN owner_uid TEXT;
ALTER TABLE settlement_audit_log ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 1;

-- 4. Durable transactional outbox for idempotent D1 -> Firestore synchronization (Task 4)
CREATE TABLE IF NOT EXISTS firestore_sync_outbox (
    outbox_id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL UNIQUE,
    owner_uid TEXT NOT NULL,
    target_status TEXT NOT NULL CHECK (target_status IN ('COMPLETED', 'REJECTED')),
    amount_lkr INTEGER NOT NULL CHECK (amount_lkr > 0),
    transaction_version TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'SYNCED', 'FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_state_created ON firestore_sync_outbox(state, created_at ASC);

-- 5. Database-enforced atomic settlement triggers (Task 3)
-- Guard 1: Evidence claim can only be created for an active matching transaction while auth is not frozen.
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
          AND amount = NEW.amount_minor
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
          AND customer_id = NEW.owner_uid
          AND amount = NEW.amount_minor
          AND type = NEW.direction
    );
END;

-- 6. Durable audit trail for withdrawal code redaction (Task 6)
CREATE TABLE IF NOT EXISTS withdrawal_redaction_audit (
    event_id TEXT PRIMARY KEY NOT NULL,
    reference TEXT NOT NULL,
    owner_uid TEXT NOT NULL,
    -- SHA-256 hex of the encrypted envelope (never the plaintext code)
    envelope_hash TEXT NOT NULL CHECK (length(envelope_hash) = 64),
    redacted_at INTEGER NOT NULL
);
