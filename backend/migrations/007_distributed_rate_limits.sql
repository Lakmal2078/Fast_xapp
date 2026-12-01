-- Shared fixed-minute rate limits for the isolated receipt Worker.
-- Store only hashed client keys; never persist IP addresses or tokens.
CREATE TABLE IF NOT EXISTS edge_rate_limits (
    key_hash TEXT PRIMARY KEY NOT NULL CHECK(length(key_hash) = 64),
    minute_window INTEGER NOT NULL,
    request_count INTEGER NOT NULL CHECK(request_count >= 1)
);
CREATE INDEX IF NOT EXISTS edge_rate_limits_window ON edge_rate_limits(minute_window);
