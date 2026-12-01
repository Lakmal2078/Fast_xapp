#!/usr/bin/env python3
"""Offline preflight of owner-approved staging inputs. No network, edits or secret output."""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))

def require(value, reason):
    if not value:
        raise ValueError(reason)

def host(url):
    parsed = urlsplit(url)
    require(parsed.scheme == "https" and parsed.hostname and not parsed.username
            and not parsed.password and parsed.path in ("", "/") and not parsed.query
            and not parsed.fragment and parsed.port in (None, 443), "invalid HTTPS origin")
    require(re.fullmatch(r"[a-z0-9.-]+", parsed.hostname) is not None, "invalid host")
    return parsed.hostname

def verify(plan, firebase, resource, worker_url):
    """Input identifiers must be independently supplied/verified by the owner."""
    staging, production = plan["staging"], plan["production"]
    for name in ("projectId", "databaseId"):
        for config in (staging, production):
            require(isinstance(config[name], str) and
                    (re.fullmatch(r"[A-Za-z0-9_-]{2,128}", config[name]) or
                     (name == "databaseId" and config[name] == "(default)")), "invalid identifier")
        require(staging[name] != production[name], "staging and production identifier overlap")
    require(host(staging["workerOrigin"]) != host(production["workerOrigin"]),
            "staging and production Worker overlap")
    require(host(worker_url) == host(staging["workerOrigin"]), "Worker origin mismatch")
    require(firebase["project_info"]["project_id"] == staging["projectId"], "Firebase project mismatch")
    package = plan["androidPackage"]
    clients = firebase["client"]
    require(isinstance(clients, list) and sum(
        c.get("client_info", {}).get("android_client_info", {}).get("package_name") == package
        for c in clients) == 1, "Android package mismatch or ambiguity")
    tree = ET.parse(resource)
    matches = tree.findall("./string[@name='firestore_database_id']")
    require(len(matches) == 1 and (matches[0].text or "").strip() == staging["databaseId"],
            "Firestore database resource mismatch")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True)
    parser.add_argument("--google-services", required=True)
    parser.add_argument("--database-resource", required=True)
    parser.add_argument("--worker-url", required=True)
    args = parser.parse_args()
    try:
        verify(load_json(args.plan), load_json(args.google_services), args.database_resource, args.worker_url)
    except (ValueError, KeyError, TypeError, AttributeError, OSError, ET.ParseError):
        # Do not echo config values, credentials, filenames or parser error payloads.
        print("FAIL: staging inputs are missing, ambiguous, malformed or not isolated", file=sys.stderr)
        return 1
    print("PASS: supplied staging inputs are distinct from declared production inputs")
    print("Offline only: cloud resource existence, actual isolation and compiled APK are not verified")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
