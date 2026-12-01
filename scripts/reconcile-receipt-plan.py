#!/usr/bin/env python3
"""Compare offline source/plan and independently exported target metadata. Never writes or deletes."""
import argparse
import importlib.util
import json
import sys
from pathlib import Path

spec = importlib.util.spec_from_file_location("planner", Path(__file__).with_name("plan-receipt-migration.py"))
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)
FIELDS = {"id", "receiptStoragePath", "receiptSha256", "receiptSizeBytes", "receiptMimeType"}

def rows(path):
    with path.open(encoding="utf-8") as source:
        while True:
            line = source.readline(400001)
            if not line:
                break
            if len(line) > 400000:
                raise ValueError("oversized row")
            value = json.loads(line)
            if not isinstance(value, dict):
                raise ValueError("invalid row")
            yield value

def unique(items, key):
    result = {}
    for item in items:
        value = item[key]
        if not isinstance(value, str) or value in result:
            raise ValueError("invalid or duplicate key")
        result[value] = item
    return result

def reconcile(source, plan, inventory, rollback_source):
    original = unique((planner.plan(row) for row in rows(source)), "id")
    planned = unique(rows(plan), "id")
    rollback = unique((planner.plan(row) for row in rows(rollback_source)), "id")
    target = unique(rows(inventory), "receiptStoragePath")
    if not original or set(original) != set(planned) or original != rollback:
        raise ValueError("source/plan/rollback set mismatch")
    expected_paths = set()
    for tx, expected in original.items():
        row = planned[tx]
        if set(row) != FIELDS | {"batch"} or type(row["batch"]) is not int or row["batch"] < 1:
            raise ValueError("invalid plan")
        if any(row[k] != expected[k] for k in FIELDS):
            raise ValueError("source/plan metadata mismatch")
        path = expected["receiptStoragePath"]
        expected_paths.add(path)
        actual = target.get(path)
        if actual is None or set(actual) != FIELDS - {"id"}:
            raise ValueError("target missing or malformed")
        if any(actual[k] != expected[k] for k in FIELDS - {"id"}):
            raise ValueError("target metadata mismatch")
    # Unexpected targets require separate review. Never suggest automatic deletion.
    return len(original), len(set(target) - expected_paths)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "plan", "inventory", "rollback-source"):
        p.add_argument("--"+name, required=True, type=Path)
    args = p.parse_args()
    try:
        count, extras = reconcile(args.source, args.plan, args.inventory, args.rollback_source)
    except (ValueError, KeyError, TypeError, OSError, UnicodeError):
        print("FAIL: reconciliation incomplete or inconsistent; retain source and targets", file=sys.stderr)
        return 1
    print(f"Matched planned receipts: {count}; extra target entries for review: {extras}")
    print("Offline metadata comparison only; no proof of actual stored bytes, snapshot completeness or rollback execution")
    return 1 if extras else 0

if __name__ == "__main__":
    raise SystemExit(main())
