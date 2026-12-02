-- Push notification device tokens and live agent status configuration
CREATE TABLE IF NOT EXISTS fcm_tokens (
    owner_uid TEXT NOT NULL,
    token TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'android',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_uid, token)
);

CREATE INDEX IF NOT EXISTS idx_fcm_tokens_owner ON fcm_tokens(owner_uid);

CREATE TABLE IF NOT EXISTS agent_status (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_online INTEGER NOT NULL DEFAULT 1,
    estimated_minutes INTEGER NOT NULL DEFAULT 8,
    active_agents INTEGER NOT NULL DEFAULT 2,
    updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO agent_status (id, is_online, estimated_minutes, active_agents, updated_at)
VALUES (1, 1, 8, 2, 0);
