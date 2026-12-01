#!/usr/bin/env python3
"""Rehearse the additive staging migrations in memory; never connect to D1."""
import sqlite3
import re
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
MIGRATIONS=ROOT/"backend/migrations"

def rehearse():
    # Reconstruct the observed legacy schema shape without real data/default contacts.
    with sqlite3.connect(":memory:") as db:
        db.execute("PRAGMA foreign_keys=ON")
        schema=(ROOT/"backend/schema.sql").read_text()
        schema=re.sub(r"whatsappNumber TEXT NOT NULL DEFAULT '[^']*'",
                      "whatsappNumber TEXT NOT NULL DEFAULT 'SYNTHETIC-NOT-CONTACT'",schema)
        db.executescript(schema)
        db.executescript((MIGRATIONS/"001_customer_ownership.sql").read_text())
        db.executescript("""ALTER TABLE agent_accounts ADD COLUMN holder TEXT;
            ALTER TABLE customer_credentials ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE transactions ADD COLUMN destination_id INTEGER;
            ALTER TABLE transactions ADD COLUMN decided_by TEXT;
            ALTER TABLE transactions ADD COLUMN decided_at INTEGER;
            CREATE INDEX transactions_owner_decisions ON transactions(customer_id, decided_at);""")
        def shape():
            return db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").fetchall()
        before=shape()
        db.execute("INSERT INTO transactions(reference,type,amount,playerId,timestamp,customer_id,request_key) VALUES('SYNTHETIC-ONLY','DEPOSIT',1000,'TEST_PLAYER',1,'demo-user','synthetic-request')")
        db.commit()
        baseline=db.execute("SELECT * FROM transactions").fetchall()
        scripts=[(MIGRATIONS/name).read_text() for name in
                 ("002_staging_provisioning.sql","003_receipt_upload_quota.sql","004_customer_transaction_cursor.sql","007_distributed_rate_limits.sql")]
        # Rehearse transaction rollback, not D1 backup/restore semantics.
        try:
            db.executescript("BEGIN;\n"+"\n".join(scripts)+"\nSELECT * FROM intentional_missing_table;\nCOMMIT;")
            raise AssertionError("expected rollback rehearsal failure")
        except sqlite3.OperationalError:
            db.rollback()
        assert shape()==before
        assert db.execute("SELECT * FROM transactions").fetchall()==baseline
        for migration in scripts:
            db.executescript("BEGIN;\n"+migration+"\nCOMMIT;")
        assert db.execute("SELECT * FROM transactions").fetchall()==baseline
        names={r[1] for r in shape()}
        assert {"provision_grants","provisioned_customer_credentials","provision_events",
                "receipt_upload_quota","transactions_customer_cursor","edge_rate_limits"}<=names
        # Legacy schema and extra fields remain unchanged.
        assert set(before)<=set(shape())
        return len(scripts)

if __name__=="__main__":
    print(f"PASS: {rehearse()} additive migrations rehearsed in synthetic SQLite; rollback verified locally")
