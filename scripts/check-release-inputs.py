#!/usr/bin/env python3
"""Offline release identity verification, without printing config or certificate data."""
import argparse
import json
import os
import re
import sys
from pathlib import Path

def normalize(value):
    result=value.replace(":","").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}",result):
        raise ValueError("invalid certificate fingerprint")
    return result

def check_project(config, expected):
    if not expected or expected.startswith("demo-") or config["project_info"]["project_id"] != expected:
        raise ValueError("Firebase project mismatch")
    clients=[c for c in config["client"] if c["client_info"]["android_client_info"]["package_name"]=="com.aistudio.fastcash.lkapp"]
    if len(clients)!=1:
        raise ValueError("ambiguous release package")

def check_certs(apk, aab, expected):
    expected=normalize(expected)
    # Exactly one APK signer. For AAB, compare the leaf fingerprint of exactly one signer.
    apk_values=re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9A-Fa-f:]+)\s*$",apk,re.M)
    signers=re.findall(r"^Signer #\d+:\s*$",aab,re.M)
    first_cert=re.search(r"^Certificate #1:\s*$([\s\S]*?)(?=^Certificate #\d+:|^Signer #\d+:|\Z)",aab,re.M)
    aab_values=re.findall(r"^\s*SHA256:\s*([0-9A-Fa-f:]+)\s*$",first_cert.group(1),re.M) if first_cert else []
    if len(apk_values)!=1 or len(signers)!=1 or len(aab_values)!=1:
        raise ValueError("ambiguous certificate identity")
    if normalize(apk_values[0])!=expected or normalize(aab_values[0])!=expected:
        raise ValueError("certificate mismatch")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--google-services",type=Path)
    p.add_argument("--apk-certs",type=Path)
    p.add_argument("--aab-certs",type=Path)
    args=p.parse_args()
    try:
        if args.google_services and not args.apk_certs and not args.aab_certs:
            check_project(json.loads(args.google_services.read_text()),os.environ["EXPECTED_FIREBASE_PROJECT"])
            normalize(os.environ["EXPECTED_CERT_SHA256"])
        elif args.apk_certs and args.aab_certs and not args.google_services:
            check_certs(args.apk_certs.read_text(),args.aab_certs.read_text(),os.environ["EXPECTED_CERT_SHA256"])
        else: raise ValueError("invalid mode")
    except (ValueError,KeyError,TypeError,AttributeError,OSError):
        print("FAIL: release identity missing, ambiguous or mismatched",file=sys.stderr)
        return 1
    print("PASS: release identity matches approved declarations")
    return 0
if __name__=="__main__":
    raise SystemExit(main())
