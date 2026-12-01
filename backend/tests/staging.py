"""Run synthetic staging acceptance locally, without credentials or network.

Actual staging must use a separately approved runner and verified resources.
This replacement deliberately refuses legacy URL/credential environment inputs.
"""
import os
from pathlib import Path
import subprocess
import sys

def main():
    if any(name in os.environ for name in ("STAGING_URL", "STAGING_ALICE", "STAGING_BOB")):
        print("Refusing live staging inputs; use synthetic local acceptance only", file=sys.stderr)
        return 2
    return subprocess.run(["node", "--test", "tests/staging-acceptance.test.mjs"],
                          cwd=Path(__file__).resolve().parents[1], check=False).returncode

if __name__ == "__main__":
    raise SystemExit(main())
