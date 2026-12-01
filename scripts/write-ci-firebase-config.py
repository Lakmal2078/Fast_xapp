#!/usr/bin/env python3
"""Create synthetic Firebase configuration for compile-only CI; never overwrite."""
import argparse
import json
import os
import sys
from pathlib import Path

def write_config(output, staging=False):
    config = {
        "project_info":{"project_number":"000000000001","project_id":"demo-fastcash-ci",
                        "storage_bucket":"demo-fastcash-ci.invalid"},
        "client":[{"client_info":{"mobilesdk_app_id":"1:000000000001:android:0000000000000000",
                                  "android_client_info":{"package_name":"com.aistudio.fastcash.lkapp"}},
                   "oauth_client":[{"client_id":"000000000001-synthetic.apps.googleusercontent.com","client_type":3}],
                   "api_key":[{"current_key":"SYNTHETIC_BUILD_ONLY_NOT_A_CREDENTIAL"}],
                   "services":{"appinvite_service":{"other_platform_oauth_client":[]}}}],
        "configuration_version":"1"
    }
    if staging:
        config = json.loads((Path(__file__).parent / "fixtures/synthetic-staging-google-services.json").read_text())
    fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(config,f)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output",required=True,type=Path)
    p.add_argument("--staging", action="store_true")
    args = p.parse_args()
    try:
        write_config(args.output, args.staging)
    except OSError:
        print("Refusing to overwrite or create unavailable build configuration",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
