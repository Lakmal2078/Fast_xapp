#!/usr/bin/env python3
"""Read-only offline authentication configuration preflight; no credentials printed."""
import argparse
import json
import re
import sys
from pathlib import Path

PROJECT="prime-rainfall-481300-s8"
PACKAGE="com.aistudio.fastcash.lkapp.staging"
PROD_PACKAGE="com.aistudio.fastcash.lkapp"

def require(ok):
    if not ok:raise ValueError("staging authentication inputs invalid or overlapping")

def inspect(staging,production):
    s,p=staging["project_info"],production["project_info"]
    require(s["project_id"]==PROJECT and p["project_id"]!=PROJECT)
    require(str(s["project_number"])!=str(p["project_number"]))
    clients=staging["client"]
    require(len(clients)==1)
    client=clients[0]
    require(client["client_info"]["android_client_info"]["package_name"]==PACKAGE)
    require(sum(x["client_info"]["android_client_info"]["package_name"]==PROD_PACKAGE
                for x in production["client"])==1)
    require(client["client_info"]["mobilesdk_app_id"] not in
            [x["client_info"]["mobilesdk_app_id"] for x in production["client"]])
    def oauth(config):
        ids=[]
        for c in config["client"]:
            for row in c.get("oauth_client",[]):
                value=row["client_id"]
                require(isinstance(value,str) and re.fullmatch(r"[A-Za-z0-9_-]+\.apps\.googleusercontent\.com",value))
                ids.append(value)
        return set(ids)
    require(not oauth(staging)&oauth(production))
    web=[row for row in client.get("oauth_client",[]) if row.get("client_type")==3]
    android=[row for row in client.get("oauth_client",[]) if row.get("client_type")==1]
    require(len(web)<=1)
    for row in android:
        require(row.get("android_info",{}).get("package_name")==PACKAGE)
        require(re.fullmatch(r"[a-fA-F0-9]{40}",row.get("android_info",{}).get("certificate_hash","")) is not None)
    return {"isolatedConfig":True,"webOAuthClientPresent":len(web)==1,
            "androidOAuthClientCount":len(android),"liveActivationAuthorized":False}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--staging-google-services",required=True,type=Path)
    p.add_argument("--production-google-services",required=True,type=Path)
    a=p.parse_args()
    try:
        r=inspect(json.loads(a.staging_google_services.read_text()),
                  json.loads(a.production_google_services.read_text()))
    except (ValueError,KeyError,TypeError,AttributeError,OSError):
        print("FAIL: authentication review inputs missing or not isolated",file=sys.stderr);return 1
    print(json.dumps(r))
    print("Offline config review only; does not verify registered SHA fingerprints, OAuth ownership, provider activation, IAM or runtime")
    return 0
if __name__=="__main__":raise SystemExit(main())
