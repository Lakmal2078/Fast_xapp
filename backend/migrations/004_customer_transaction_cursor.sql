-- Additive index for owner-scoped, stable descending keyset pagination.
CREATE INDEX transactions_customer_cursor ON transactions(customer_id, timestamp DESC, id DESC);
