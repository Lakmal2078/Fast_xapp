#!/usr/bin/env python3
"""Verify generated Android stagingTransaction artifacts without echoing any config values."""
import argparse
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ANDROID = "{http://schemas.android.com/apk/res/android}"
PACKAGE = "com.aistudio.fastcash.lkapp.staging.tx"
PROD_HOST = "fastcash-backend.lakmal-gamage.workers.dev"

EXPECTED_BOOL_AND_MODE = {
    "APPLICATION_ID": ("String", f'"{PACKAGE}"'),
    "BUILD_TYPE": ("String", '"stagingTransaction"'),
    "RECEIPT_STORAGE_MODE": ("String", '"object_storage"'),
    "SYNTHETIC_STAGING": ("boolean", "false"),
    "MEMORY_CACHE_ENABLED": ("boolean", "true"),
    "TRANSACTION_WINDOW_ENABLED": ("boolean", "true"),
    "WITHDRAWAL_CODE_ENCRYPTION_ENABLED": ("boolean", "true"),
}


def require(condition: bool, message: str = "stagingTransaction isolation mismatch"):
    if not condition:
        raise ValueError(message)


def check(manifest: ET.Element, build_config: str, firebase_resources: ET.Element):
    require(manifest.tag == "manifest" and manifest.get("package") == PACKAGE, "package mismatch")
    app = manifest.find("application")
    require(app is not None, "missing application")
    require(app.get(ANDROID + "allowBackup") == "false", "allowBackup must be false")
    require(app.get(ANDROID + "usesCleartextTraffic") == "false", "cleartext must be false")
    require(app.get(ANDROID + "debuggable") != "true", "must be non-debuggable")

    files = [
        p for p in app.findall("provider")
        if p.get(ANDROID + "name") == "androidx.core.content.FileProvider"
    ]
    require(len(files) == 1 and files[0].get(ANDROID + "authorities") == f"{PACKAGE}.fileprovider", "fileprovider mismatch")
    require(files[0].get(ANDROID + "exported") == "false", "fileprovider exported")

    for name, (typ, value) in EXPECTED_BOOL_AND_MODE.items():
        matches = re.findall(rf"^\s*public static final {typ} {name}\s*=\s*(.*?);\s*$", build_config, re.M)
        require(matches == [value], f"BuildConfig {name} mismatch")

    for url_field in ("BACKEND_BASE_URL", "PRIVATE_RECEIPT_BASE_URL"):
        matches = re.findall(rf'^\s*public static final String {url_field}\s*=\s*"(.*?)";\s*$', build_config, re.M)
        require(len(matches) == 1 and re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?/", matches[0]), f"invalid {url_field}")
        from urllib.parse import urlsplit
        host = (urlsplit(matches[0]).hostname or "").rstrip(".")
        require(bool(host) and host != "workers.dev" and not host.endswith(".workers.dev"), f"invalid {url_field}")

    pairs = {x.get("name"): x.text for x in firebase_resources.findall("string")}
    project_id = pairs.get("project_id", "")
    require(bool(project_id) and "production" not in project_id.lower() and project_id != "fastcash-prod", "production project_id")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-dir", type=Path, default=Path("app/build"))
    args = parser.parse_args()
    base = args.build_dir
    try:
        check(
            ET.parse(base / "intermediates/merged_manifest/stagingTransaction/processStagingTransactionMainManifest/AndroidManifest.xml").getroot(),
            (base / "generated/source/buildConfig/stagingTransaction/com/example/fastcash/BuildConfig.java").read_text(),
            ET.parse(base / "generated/res/processStagingTransactionGoogleServices/values/values.xml").getroot(),
        )
    except (ValueError, ET.ParseError, OSError, TypeError, AttributeError) as err:
        print(f"FAIL: {err}", file=sys.stderr)
        return 1
    print("PASS: generated stagingTransaction package, manifest, BuildConfig and Firebase resources are isolated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
