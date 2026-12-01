-- Additive only. Apply to an isolated staging D1 after 001 and owner review.
CREATE TABLE provision_grants (
    grant_id TEXT PRIMARY KEY NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    customer_id TEXT NOT NULL,
    issued_by TEXT NOT NULL,
    issued_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    revoked_at INTEGER,
    claim_id TEXT UNIQUE
);
CREATE INDEX provision_grants_issuer_time ON provision_grants(issued_by, issued_at);
CREATE INDEX provision_grants_customer ON provision_grants(customer_id);
CREATE TABLE provisioned_customer_credentials (
    key_hash TEXT PRIMARY KEY NOT NULL,
    customer_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    grant_id TEXT UNIQUE NOT NULL REFERENCES provision_grants(grant_id)
);
CREATE INDEX provisioned_credentials_customer ON provisioned_customer_credentials(customer_id);
CREATE TABLE provision_events (
    event_id TEXT PRIMARY KEY NOT NULL,
    actor_uid TEXT NOT NULL,
    target_uid TEXT NOT NULL,
    event_type TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX provision_events_rate ON provision_events(actor_uid, event_type, created_at);
