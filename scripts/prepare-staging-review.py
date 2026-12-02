#!/usr/bin/env python3
"""Prepare a private, non-deployable review bundle. Never contacts any cloud API."""
import argparse
import importlib.util
import json
import os
import re
import sys
import tempfile
import tomllib
from pathlib import Path
import xml.etree.ElementTree as ET

sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[1]
PROJECT="prime-rainfall-481300-s8"
PACKAGE="com.aistudio.fastcash.lkapp.staging"
WORKER="fastcash-android-staging"
# Offline review only: no approved live ingress has been supplied.
ORIGIN="https://synthetic.invalid/"
PROD_PACKAGE="com.aistudio.fastcash.lkapp"

def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/"scripts"/(name+".py"))
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod

def require(ok):
    if not ok:raise ValueError("staging review inputs inconsistent")

def stage_rules(source):
    replacements={
        "return operationalDatabase();":"return true;",
        "return request.auth != null;":"""return request.auth != null &&
        exists(/databases/$(database)/documents/staging_testers/$(request.auth.uid)) &&
        get(/databases/$(database)/documents/staging_testers/$(request.auth.uid)).data.enabled == true;""",
        """          withdrawalKeyExists() ?
            (encryptionRequired() &&
             'encryptedWithdrawal' in data && data.encryptedWithdrawal == true && !('securityCode' in data) &&
             existsAfter(/databases/$(database)/documents/transactions/$(transactionId)/private/withdrawal)) :
            (!('encryptedWithdrawal' in data) && 'securityCode' in data &&
             data.securityCode is string && data.securityCode.size() >= 1 && data.securityCode.size() <= 128)""":"""          encryptionRequired() &&
            'encryptedWithdrawal' in data && data.encryptedWithdrawal == true && !('securityCode' in data) &&
            existsAfter(/databases/$(database)/documents/transactions/$(transactionId)/private/withdrawal)""",
        """                         !withdrawalKeyExists() ||
                         (encryptionRequired() && incoming().encryptedWithdrawal == true && !('securityCode' in incoming()))""":"""                         (encryptionRequired() && incoming().encryptedWithdrawal == true && !('securityCode' in incoming()))""",
        "return !('encryptedWithdrawal' in data) && !('receiptStoragePath' in data);":"return false;",
        # Only the trusted settlement service may create a completion notification.
        "isValidNotification(incoming());":"""isValidNotification(incoming()) &&
                         incoming().type != 'COMPLETED';""",
    }
    for old,new in replacements.items():
        require(source.count(old)==1)
        source=source.replace(old,new)
    marker="    match /admins/{adminUid} {"
    require(source.count(marker)==1)
    source=source.replace(marker, """    // Non-sensitive freeze flag only; writes are restricted to trusted IAM.
    match /staging_config/revocation {
      allow get: if isSignedIn() && resource.data.keys().hasOnly(['issuanceFrozen']) &&
        resource.data.issuanceFrozen is bool;
      allow list, create, update, delete: if false;
    }

"""+marker)
    admin_create_pattern = re.compile(
        r"(match /admins/\{adminUid\} \{\s+allow get:[^\n]+\n)\s+allow create:[\s\S]*?(?=\n\s+allow list, update, delete: if false;)"
    )
    require(len(admin_create_pattern.findall(source))==1)
    source=admin_create_pattern.sub(r"\1      allow create: if false;", source)
    return "// STAGING REVIEW ONLY: server-provisioned tester allowlist; no plaintext withdrawal or client completion.\n"+source

def prepare(root, stage_cfg, prod_cfg, *, receipt_bucket=False):
    prod=prod_cfg["project_info"]["project_id"]
    require(isinstance(prod,str) and prod!=PROJECT and not prod.startswith("demo-"))
    require(sum(c.get("client_info",{}).get("android_client_info",{}).get("package_name")==PROD_PACKAGE
                for c in prod_cfg["client"])==1)
    clients=stage_cfg["client"]
    require(stage_cfg["project_info"]["project_id"]==PROJECT and len(clients)==1 and
            clients[0]["client_info"]["android_client_info"]["package_name"]==PACKAGE)
    require(stage_cfg["project_info"]["project_number"]!=prod_cfg["project_info"]["project_number"])
    require(clients[0]["client_info"]["mobilesdk_app_id"] not in
            [x.get("client_info",{}).get("mobilesdk_app_id") for x in prod_cfg["client"]])
    raw=tomllib.loads((root/"backend/wrangler.toml").read_text())
    env=raw["env"]
    require(env["staging"]["name"]==WORKER and env["production"]["name"]=="fastcash-backend")
    db=ET.parse(root/"app/src/main/res/values/firebase_applet_config.xml").getroot().find("string[@name='firestore_database_id']").text
    prod_origin="https://fastcash-backend.lakmal-gamage.workers.dev/"
    plan={"androidPackage":PACKAGE,"staging":{"projectId":PROJECT,"databaseId":"(default)","workerOrigin":ORIGIN,
           "workerName":WORKER,"d1Id":env["staging"]["d1_databases"][0]["database_id"]},
          "production":{"projectId":prod,"databaseId":db,"workerOrigin":prod_origin,"workerName":env["production"]["name"],
           "d1Id":env["production"]["d1_databases"][0]["database_id"]}}
    # A review declaration is deliberately non-deployable and has no production entry point.
    candidate={"env":{}}
    for name in ("staging","production"):
        x=plan[name]
        candidate["env"][name]={"name":x["workerName"],"workers_dev":False,"routes":[],
            "d1_databases":[{"binding":"DB","database_id":x["d1Id"]}],
            "vars":{"FIREBASE_PROJECT_ID":x["projectId"],"FIRESTORE_DATABASE_ID":x["databaseId"],
                    "RECEIPTS_ENABLED":"false","PROVISIONING_ENABLED":"false"}}
    if receipt_bucket:
        bucket = "fastcash-staging-receipts"
        # Refuse any configured production alias of the staging bucket.
        require(not any(str(row.get("bucket_name", "")).lower() == bucket
                        for config in (raw, env["production"])
                        for row in config.get("r2_buckets", [])))
        plan["staging"]["receiptBucket"] = bucket
        candidate["env"]["staging"]["r2_buckets"] = [{"binding":"RECEIPTS","bucket_name":bucket}]
    load("check-staging-bindings").verify(plan,candidate,prepare_only=True)
    return plan,candidate

def receipt_worker_review(plan):
    """Non-deployable single-target declaration, not a Wrangler configuration."""
    stage=plan["staging"]
    prod=plan["production"]
    require(stage["workerName"]==WORKER and stage["projectId"]==PROJECT and
            stage["databaseId"]=="(default)" and stage["receiptBucket"]=="fastcash-staging-receipts")
    require(all(stage[k]!=prod[k] for k in ("workerName","projectId","databaseId","d1Id")))
    require(load("check-staging-bindings").UUID.fullmatch(stage["d1Id"]))
    return {"deploymentAuthorized":False,"target":{"workerName":WORKER,
        "entrypoint":"src/staging-receipt-worker.ts","workers_dev":False,"previews_enabled":False,
        "routes":[],"bindings":{"DB":{"databaseId":stage["d1Id"]},
        "RECEIPTS":{"bucketName":stage["receiptBucket"]}},
        "vars":{"FIREBASE_PROJECT_ID":PROJECT,"FIRESTORE_DATABASE_ID":"(default)",
                "RECEIPTS_ENABLED":"false","PROVISIONING_ENABLED":"false",
                "STAGING_RECEIPT_ACCESS":"disabled"}}}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--staging-google-services",required=True,type=Path)
    p.add_argument("--production-google-services",required=True,type=Path)
    p.add_argument("--output-parent",required=True,type=Path)
    p.add_argument("--include-staging-receipts",action="store_true",
                   help="Review declaration only; no activation, billing or live changes")
    a=p.parse_args()
    try:
        stage=json.loads(a.staging_google_services.read_text());prod=json.loads(a.production_google_services.read_text())
        plan,candidate=prepare(ROOT,stage,prod,receipt_bucket=a.include_staging_receipts)
        # New private directory, no overwrite; no copies of real client config.
        out=Path(tempfile.mkdtemp(prefix="fastcash-staging-review-",dir=a.output_parent))
        def write(name,content):
            fd=os.open(out/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,"w") as f:f.write(content)
        write("identity-review.json",json.dumps(plan,indent=2)+"\n")
        write("worker-bindings.review.json",json.dumps(candidate,indent=2)+"\n")
        if a.include_staging_receipts:
            write("staging-receipt-worker.review.json",json.dumps(receipt_worker_review(plan),indent=2)+"\n")
        write("database-resource.review.xml",'<resources><string name="firestore_database_id" translatable="false">(default)</string></resources>\n')
        load("check-staging-isolation").verify(plan,stage,out/"database-resource.review.xml",ORIGIN)
        write("firestore-bootstrap.rules","rules_version = '2';\nservice cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if false; } } }\n")
        write("firestore-staging.review.rules",stage_rules((ROOT/"firestore.rules").read_text()))
        write("firestore-indexes.review.json",(ROOT/"firestore.indexes.json").read_text())
        write("firebase-target.review.json",json.dumps({"projectId":PROJECT,"databaseId":"(default)","rules":"firestore-staging.review.rules","indexes":"firestore-indexes.review.json","deploymentAuthorized":False},indent=2)+"\n")
        write("authentication.review.json",json.dumps({"projectId":PROJECT,"packageName":PACKAGE,"provider":"google.com","enabled":False,"requiresSeparateTestAccounts":True,"requiresRegisteredSigningCertificate":True,"requiresWebOAuthClient":True,"allowlistCollection":"staging_testers","adminCollection":"admins","receiptUploaderCollection":"receipt_uploaders","createAccountsAuthorized":False},indent=2)+"\n")
        print("PASS: staging identity, disabled bindings and local rules/index/auth review prepared")
        print("Private review directory:",out)
        return 0
    except (ValueError,KeyError,TypeError,AttributeError,OSError,ET.ParseError):
        print("FAIL: local staging review inputs missing, inconsistent or unsafe",file=sys.stderr);return 1

if __name__=="__main__":raise SystemExit(main())
