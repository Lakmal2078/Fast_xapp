#!/usr/bin/env python3
"""Run staging candidate rule tests against a disposable demo emulator only."""
import os
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT=Path(__file__).resolve().parents[1]
PROJECT="demo-fastcash-staging-review"
def main():
    spec=importlib.util.spec_from_file_location("review",ROOT/"scripts/prepare-staging-review.py")
    review=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(review)
    modules=ROOT/"node_modules"
    if not (modules/".bin/firebase").is_file():
        raise SystemExit("Install pinned root test dependencies before running")
    with tempfile.TemporaryDirectory(prefix="fastcash-demo-staging-rules-") as d:
        target=Path(d)
        (target/"firestore.rules").write_text(review.stage_rules((ROOT/"firestore.rules").read_text()))
        shutil.copyfile(ROOT/"firestore.staging.test.js",target/"firestore.staging.test.js")
        # Fixed demo-only emulator configuration, never copy deployment config.
        (target/"firebase.emulator.json").write_text(
            '{"firestore":{"rules":"firestore.rules"},"emulators":{"firestore":{"host":"127.0.0.1","port":18085},"ui":{"enabled":false}}}')
        (target/"node_modules").symlink_to(modules.resolve(),target_is_directory=True)
        env=os.environ.copy()
        for name in ("GOOGLE_APPLICATION_CREDENTIALS","FIREBASE_TOKEN","CLOUDSDK_AUTH_ACCESS_TOKEN",
                     "FIRESTORE_EMULATOR_HOST","GCLOUD_PROJECT","GOOGLE_CLOUD_PROJECT","FIREBASE_CONFIG"):
            env.pop(name,None)
        env["GCP_PROJECT"]=PROJECT
        env["CI"]="true"
        subprocess.run([str(modules/".bin/firebase"),"emulators:exec","--non-interactive",
            "--config","firebase.emulator.json","--only","firestore","--project",PROJECT,
            "node --test firestore.staging.test.js"],cwd=target,env=env,check=True)
if __name__=="__main__":
    main()
