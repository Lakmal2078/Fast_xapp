-- Phase 15 & 16: Withdrawal decryption audit log, settlement evidence uniqueness, and atomic review audit.
ALTER TABLE transactions ADD COLUMN version TEXT NOT NULL DEFAULT 'v1';

CREATE TABLE IF NOT EXISTS withdrawal_decryption_audit (
    audit_id TEXT PRIMARY KEY NOT NULL,
    actor_uid TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('ATTEMPT', 'SUCCESS', 'DENIED', 'FAILED')),
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decryption_audit_tx ON withdrawal_decryption_audit(transaction_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settlement_evidence_claims (
    issuer_id TEXT NOT NULL,
    canonical_reference TEXT NOT NULL,
    transaction_id TEXT NOT NULL UNIQUE,
    owner_uid TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    direction TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (issuer_id, canonical_reference)
);

CREATE TABLE IF NOT EXISTS settlement_audit_log (
    audit_id TEXT PRIMARY KEY NOT NULL,
    actor_uid TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    issuer_id TEXT NOT NULL,
    canonical_reference TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    direction TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_settlement_audit_tx ON settlement_audit_log(transaction_id, created_at DESC);
