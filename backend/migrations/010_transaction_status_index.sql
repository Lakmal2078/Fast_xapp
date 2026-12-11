-- Cover the public queue-depth count without changing transaction semantics.
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
