#!/usr/bin/env python3
"""Verify generated Android staging artifacts offline without echoing any config values."""
import argparse
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ANDROID="{http://schemas.android.com/apk/res/android}"
PACKAGE="com.aistudio.fastcash.lkapp.staging"
EXPECTED_FIELDS={
    "APPLICATION_ID": ('String', '"'+PACKAGE+'"'),
    "BUILD_TYPE": ('String','"staging"'),
    "BACKEND_BASE_URL": ('String','"https://synthetic.invalid/"'),
    "PRIVATE_RECEIPT_BASE_URL": ('String','""'),
    "RECEIPT_STORAGE_MODE": ('String','"firestore_base64"'),
    "SYNTHETIC_STAGING": ('boolean','true'),
    "MEMORY_CACHE_ENABLED": ('boolean','true'),
    "TRANSACTION_WINDOW_ENABLED": ('boolean','false'),
    "WITHDRAWAL_CODE_ENCRYPTION_ENABLED": ('boolean','false'),
}
EXPECTED_RESOURCES={
    "default_web_client_id":"000000000002-synthetic.apps.googleusercontent.com",
    "gcm_defaultSenderId":"000000000002",
    "google_api_key":"SYNTHETIC_BUILD_ONLY_NOT_A_CREDENTIAL",
    "google_app_id":"1:000000000002:android:0000000000000000",
    "google_crash_reporting_api_key":"SYNTHETIC_BUILD_ONLY_NOT_A_CREDENTIAL",
    "google_storage_bucket":"demo-fastcash-staging.invalid",
    "project_id":"demo-fastcash-staging",
}

def require(condition):
    if not condition:
        raise ValueError("generated staging isolation mismatch")

def check(manifest, build_config, firebase_resources):
    require(manifest.tag=="manifest" and manifest.get("package")==PACKAGE)
    for node in manifest:
        if node.tag.startswith("uses-permission"):
            require(node.get(ANDROID+"name")!="android.permission.INTERNET")
    app=manifest.find("application")
    require(app is not None and app.get(ANDROID+"label")=="@string/staging_app_name")
    require(app.get(ANDROID+"usesCleartextTraffic")=="false")
    require(app.get(ANDROID+"allowBackup")=="false")
    providers=app.findall("provider")
    require(not any(p.get(ANDROID+"name")=="com.google.firebase.provider.FirebaseInitProvider" for p in providers))
    files=[p for p in providers if p.get(ANDROID+"name")=="androidx.core.content.FileProvider"]
    require(len(files)==1 and files[0].get(ANDROID+"authorities")==PACKAGE+".fileprovider")
    require(files[0].get(ANDROID+"exported")=="false")
    for name,(typ,value) in EXPECTED_FIELDS.items():
        matches=re.findall(r"^\s*public static final "+typ+r" "+name+r"\s*=\s*(.*?);\s*$",build_config,re.M)
        require(matches==[value])
    pairs=[(x.get("name"),x.text) for x in firebase_resources.findall("string")]
    require(len(pairs)==len(EXPECTED_RESOURCES) and dict(pairs)==EXPECTED_RESOURCES)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-dir",type=Path,default=Path("app/build"))
    args=parser.parse_args()
    base=args.build_dir
    try:
        check(ET.parse(base/"intermediates/merged_manifest/staging/processStagingMainManifest/AndroidManifest.xml").getroot(),
            (base/"generated/source/buildConfig/staging/com/example/fastcash/BuildConfig.java").read_text(),
            ET.parse(base/"generated/res/processStagingGoogleServices/values/values.xml").getroot())
    except (ValueError,ET.ParseError,OSError,TypeError,AttributeError):
        print("FAIL: generated staging artifacts missing or not isolated",file=sys.stderr)
        return 1
    print("PASS: generated staging package, manifest, BuildConfig and Firebase resources are synthetic/offline")
    return 0

if __name__=="__main__":
    raise SystemExit(main())
