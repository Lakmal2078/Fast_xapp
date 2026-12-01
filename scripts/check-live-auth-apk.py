#!/usr/bin/env python3
"""Verify an isolated staging auth APK without opening any private signing material."""
import argparse
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path

PACKAGE="com.aistudio.fastcash.lkapp.staging"
PROJECT="prime-rainfall-481300-s8"
SIGNER="acf69a85ff2d8231635be38ab0496f9ac93d26bdca886c2047187f8b34501e79"
CONFIG="b0f7a67e69d205f472258dc495ba40073aa65cb67c4eddd5b96c5294c2494d5f"

def check(condition, label):
    if not condition:raise SystemExit("FAIL: "+label)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("apk",type=Path)
    p.add_argument("--build-tools",type=Path,required=True)
    p.add_argument("--config",type=Path,required=True)
    p.add_argument("--unsigned",action="store_true",help="Compile-only verification; never install this artifact")
    a=p.parse_args()
    def run(tool,*args):
        return subprocess.check_output([str(a.build_tools/tool),*map(str,args)],text=True,stderr=subprocess.STDOUT)
    cfg=a.config.read_bytes()
    check(hashlib.sha256(cfg).hexdigest()==CONFIG,"reviewed staging config digest")
    config=json.loads(cfg);client=config["client"][0]
    badging=run("aapt","dump","badging",a.apk)
    check("package: name='"+PACKAGE+"'" in badging,"staging package")
    check("versionName='1.0.0-live-auth-only'" in badging,"auth-only variant")
    check("LIVE STAGING AUTH ONLY" in badging,"staging label")
    check("application-debuggable" not in badging,"not debuggable")
    manifest=run("aapt","dump","xmltree",a.apk,"AndroidManifest.xml")
    for name in ("FirebaseInitProvider","FileProvider","com.example.fastcash.MainActivity","com.whatsapp"):
        check(name not in manifest,"excluded manifest component "+name)
    check("com.example.fastcash.stagingauth.LiveAuthActivity" in manifest,"auth-only launcher")
    check("android.permission.INTERNET" in manifest,"auth network permission")
    for attr in ("allowBackup","fullBackupContent","usesCleartextTraffic"):
        check(re.search(r"android:"+attr+r"\([^)]*\)=\(type 0x12\)0x0(?:\s|$)",manifest) is not None,"disabled "+attr)
    resources=run("aapt","dump","--values","resources",a.apk)
    for value in (PROJECT,client["client_info"]["mobilesdk_app_id"],client["api_key"][0]["current_key"],
                  next(o["client_id"] for o in client["oauth_client"] if o["client_type"]==3)):
        check(value in resources,"expected staging Firebase resource")
    with zipfile.ZipFile(a.apk) as z:
        dex=[z.read(n) for n in z.namelist() if re.fullmatch(r"classes\d*\.dex",n)]
        check(bool(dex),"DEX code exists")
        for marker in (b"Lcom/google/firebase/firestore/",b"Lcom/example/fastcash/data/",b"Lcom/example/fastcash/ui/",
                       b"Lretrofit2/",b"fastcash-backend.lakmal-gamage.workers.dev",b"fastcash-android-staging.lakmal-gamage.workers.dev"):
            check(not any(marker in data for data in dex),"excluded application/backend code")
        check(any(SIGNER.encode() in data for data in dex),"runtime signer pin")
    verify=subprocess.run([str(a.build_tools/"apksigner"),"verify","--print-certs",str(a.apk)],capture_output=True,text=True)
    if a.unsigned:
        check(verify.returncode!=0,"unsigned compile-only artifact")
        print("PASS: isolated unsigned auth-only APK; owner signing required")
    else:
        check(verify.returncode==0,"APK signature verification")
        hashes=re.findall(r"Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]+)",verify.stdout)
        check([h.lower() for h in hashes]==[SIGNER],"dedicated staging signer")
        print("PASS: isolated auth-only APK with exact staging signature")

if __name__=="__main__":main()
