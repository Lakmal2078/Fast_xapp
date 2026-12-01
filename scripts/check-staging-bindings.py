#!/usr/bin/env python3
"""Offline check of explicit staging/production binding declarations, not cloud verification."""
import argparse
import json
import re
import sys
import tomllib
from pathlib import Path

IDENT = re.compile(r"^[A-Za-z0-9_-]{2,128}$")
UUID = re.compile(r"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

def require(condition):
    if not condition:
        raise ValueError("invalid or overlapping binding configuration")

def one_binding(config, collection, binding, key):
    rows = config.get(collection, [])
    require(isinstance(rows, list))
    matches = [row for row in rows if row.get("binding") == binding]
    require(len(matches) == 1)
    value = matches[0].get(key)
    require(isinstance(value, str) and value)
    return value

def verify(plan, config, *, prepare_only=False):
    # Explicit env tables only; never infer an inherited binding.
    envs = config["env"]
    for env in ("staging", "production"):
        expected, actual = plan[env], envs[env]
        for key in ("workerName", "projectId", "databaseId"):
            require(isinstance(expected[key], str) and (IDENT.fullmatch(expected[key]) or
                    (key == "databaseId" and expected[key] == "(default)")))
        require(isinstance(expected["d1Id"], str) and UUID.fullmatch(expected["d1Id"]))
        require(actual.get("name") == expected["workerName"])
        require(one_binding(actual, "d1_databases", "DB", "database_id") == expected["d1Id"])
        bucket = expected.get("receiptBucket")
        # A production receipt bucket is not a prerequisite for staging.
        # Preparation can also precede staging bucket creation, while both flags stay off.
        if bucket is None:
            require(env == "production" or prepare_only)
            require(not any(row.get("binding") == "RECEIPTS" for row in actual.get("r2_buckets", [])))
        else:
            require(isinstance(bucket, str) and IDENT.fullmatch(bucket))
            require(one_binding(actual, "r2_buckets", "RECEIPTS", "bucket_name") == bucket)
        vars_ = actual.get("vars", {})
        require(vars_.get("FIREBASE_PROJECT_ID") == expected["projectId"])
        require(vars_.get("FIRESTORE_DATABASE_ID") == expected["databaseId"])
        # Only staging may be activated for the proposed acceptance environment.
        for flag in ("RECEIPTS_ENABLED", "PROVISIONING_ENABLED"):
            require(vars_.get(flag) == ("true" if env == "staging" and not prepare_only else "false"))
    for key in ("workerName", "projectId", "databaseId", "d1Id"):
        require(plan["staging"][key].lower() != plan["production"][key].lower())
    stage, prod = envs["staging"], envs["production"]
    # Check every explicit resource binding, not just the expected alias.
    for collection, field in (("d1_databases", "database_id"), ("r2_buckets", "bucket_name"),
                              ("kv_namespaces", "id")):
        def values(env):
            rows = env.get(collection, [])
            require(isinstance(rows, list))
            return {row[field].lower() for row in rows if isinstance(row.get(field), str)}
        require(not values(stage) & values(prod))
    require(len(stage.get("d1_databases", [])) == 1)
    require(len(stage.get("r2_buckets", [])) == (1 if plan["staging"].get("receiptBucket") else 0))
    require(not stage.get("ai") and not stage.get("kv_namespaces"))
    require(not stage.get("services") and not stage.get("routes") and not stage.get("route"))
    # Explicit empty overrides prevent staging from inheriting top-level routes.
    for key in ("route", "routes"):
        require(key not in config or key in stage)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--wrangler-config", required=True, type=Path)
    parser.add_argument("--prepare-only", action="store_true", help="Both environments must keep protected features disabled")
    args = parser.parse_args()
    try:
        verify(json.loads(args.plan.read_text()), tomllib.loads(args.wrangler_config.read_text()), prepare_only=args.prepare_only)
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        print("FAIL: binding declarations missing, ambiguous, overlapping or not isolated", file=sys.stderr)
        return 1
    print("PASS: declared environment bindings match and production flags are disabled")
    print("Offline only: resource existence, IAM, deployment and runtime isolation not verified")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
