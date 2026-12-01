#!/usr/bin/env python3
"""Offline Worker isolation validator (Task 8).

Reads the wrangler TOML files only. Never deploys, never calls Cloudflare.
Exit 0 when every staging Worker is isolated; exit 1 and list every violation otherwise.
"""
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "backend"

PRODUCTION_D1_IDS = {"c8a024b2-c861-4f81-84e6-e102ae2b6ef1"}
PRODUCTION_D1_NAMES = {"fastcash-android-production"}
APPROVED_STAGING_D1_IDS = {"ff4fa113-2239-4da4-9c58-036543edebc6"}
APPROVED_STAGING_WORKERS = {"fastcash-android-staging", "fastcash-android-staging-receipts"}
# Bindings that are not approved for any staging Worker (spec: no AI, KV or service bindings).
FORBIDDEN_STAGING_KEYS = {
    "ai", "kv_namespaces", "services", "vectorize", "queues", "browser",
    "hyperdrive", "durable_objects", "analytics_engine_datasets", "routes", "route",
}


def check_staging_worker(label, cfg, errors):
    if cfg.get("name") not in APPROVED_STAGING_WORKERS:
        errors.append(f"{label}: unapproved Worker name {cfg.get('name')!r}")
    if cfg.get("workers_dev") is not False:
        errors.append(f"{label}: workers_dev must be explicitly false")
    if cfg.get("preview_urls") is not False:
        errors.append(f"{label}: preview_urls must be explicitly false")
    for key in sorted(FORBIDDEN_STAGING_KEYS & set(cfg)):
        errors.append(f"{label}: forbidden binding/route key {key!r}")
    for db in cfg.get("d1_databases", []):
        if db.get("database_id") in PRODUCTION_D1_IDS or db.get("database_name") in PRODUCTION_D1_NAMES:
            errors.append(f"{label}: production D1 binding {db.get('binding')!r}")
        elif db.get("database_id") not in APPROVED_STAGING_D1_IDS:
            errors.append(f"{label}: unapproved D1 database {db.get('database_id')!r}")
    for bucket in cfg.get("r2_buckets", []):
        name = bucket.get("bucket_name", "")
        if "staging" not in name or "production" in name:
            errors.append(f"{label}: R2 bucket {name!r} is not an isolated staging bucket")


def check_receipts_vars(label, cfg, errors):
    variables = cfg.get("vars", {})
    if variables.get("STAGING_RECEIPT_ACCESS") != "disabled":
        errors.append(f"{label}: STAGING_RECEIPT_ACCESS must be explicitly \"disabled\" in config")
    if variables.get("RECEIPTS_ENABLED") != "false":
        errors.append(f"{label}: RECEIPTS_ENABLED must be \"false\"")
    if variables.get("PROVISIONING_ENABLED") != "false":
        errors.append(f"{label}: PROVISIONING_ENABLED must be \"false\"")


def validate_texts(main_text, receipts_text):
    """Validate the staging environment table and the dedicated receipt Worker from raw TOML text."""
    errors = []
    main = tomllib.loads(main_text)
    staging = main.get("env", {}).get("staging")
    if staging is None:
        errors.append("wrangler.toml: [env.staging] is missing")
    else:
        check_staging_worker("wrangler.toml [env.staging]", staging, errors)
    receipts = tomllib.loads(receipts_text)
    check_staging_worker("wrangler.staging-receipts.toml", receipts, errors)
    check_receipts_vars("wrangler.staging-receipts.toml", receipts, errors)
    return errors


def validate_repo(root=ROOT):
    return validate_texts(
        (root / "wrangler.toml").read_text(encoding="utf-8"),
        (root / "wrangler.staging-receipts.toml").read_text(encoding="utf-8"),
    )


if __name__ == "__main__":
    problems = validate_repo()
    for problem in problems:
        print("ISOLATION VIOLATION:", problem)
    if problems:
        sys.exit(1)
    print("Worker isolation: OK")
