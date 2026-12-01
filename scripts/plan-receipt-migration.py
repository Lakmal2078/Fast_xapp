#!/usr/bin/env python3
"""Offline dry-run only. Use synthetic or owner-approved isolated staging JSONL.
Never accesses Firebase, R2, credentials or network. No object deletion/upload."""
import argparse
import base64
import hashlib
import json
import os
import tempfile
import re
import sys
from pathlib import Path

IDENTIFIER = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
MAX_BYTES = 255000

def plan(row):
    uid, tx, inline = row.get("userId"), row.get("id"), row.get("slipImageBase64")
    if not all(isinstance(x, str) and IDENTIFIER.fullmatch(x) for x in (uid, tx)):
        raise ValueError("invalid identifier")
    if not isinstance(inline, str) or len(inline) > 340000:
        raise ValueError("invalid image size")
    try:
        data = base64.b64decode(inline, validate=True)
    except (ValueError, TypeError):
        raise ValueError("invalid base64") from None
    if not 4 <= len(data) <= MAX_BYTES or data[:2] != b"\xff\xd8" or data[-2:] != b"\xff\xd9":
        raise ValueError("invalid JPEG markers or size")
    return {"id": tx, "receiptStoragePath": f"receipts/{uid}/{tx}/slip.jpg",
            "receiptSha256": hashlib.sha256(data).hexdigest(), "receiptSizeBytes": len(data),
            "receiptMimeType": "image/jpeg"}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--dry-run", required=True, action="store_true")
    parser.add_argument("--batch-size", type=int, default=50)
    args = parser.parse_args()
    if not 1 <= args.batch_size <= 200:
        parser.error("batch size must be 1..200")
    if args.input.resolve() == args.output.resolve():
        parser.error("input and output must differ")
    if args.output.exists() or args.output.is_symlink():
        parser.error("output must not already exist")
    ok = failures = 0
    seen = set()
    temporary = None
    try:
        # mkstemp creates mode 0600 immediately. Publish only the complete plan
        # using an exclusive hard link in the same directory; never overwrite.
        fd, name = tempfile.mkstemp(prefix=".receipt-plan-", dir=args.output.parent)
        temporary = Path(name)
        with os.fdopen(fd, "w", encoding="utf-8") as out, args.input.open("r", encoding="utf-8") as source:
            n = 0
            while True:
                line = source.readline(400001)
                if not line:
                    break
                n += 1
                try:
                    if len(line) > 400000:
                        raise ValueError("record too large")
                    row = json.loads(line)
                    if not isinstance(row, dict):
                        raise ValueError("invalid record")
                    entry = plan(row)
                    if entry["id"] in seen:
                        raise ValueError("duplicate record")
                    seen.add(entry["id"])
                    entry["batch"] = ok // args.batch_size + 1
                    out.write(json.dumps(entry, separators=(",", ":")) + "\n")
                    ok += 1
                except (ValueError, TypeError):
                    print(f"Rejected input line {n}; no plan published", file=sys.stderr)
                    failures += 1
                    break
            if not failures and ok:
                out.flush()
                os.fsync(out.fileno())
        if not failures and ok:
            os.link(temporary, args.output)
            print(f"Dry-run only: planned={ok}; no network writes")
            return 0
        print("Dry-run rejected; no plan published", file=sys.stderr)
        return 1
    except (OSError, UnicodeError):
        print("Dry-run unavailable; no new plan published", file=sys.stderr)
        return 1
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)

if __name__ == "__main__":
    raise SystemExit(main())
