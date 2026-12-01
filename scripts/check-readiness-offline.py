#!/usr/bin/env python3
"""Exercise offline validator CLIs with disposable synthetic inputs, never owner configs."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"


def run(name, *args, env=None):
    print("CHECK:", name, flush=True)
    subprocess.run([sys.executable, str(SCRIPTS / name), *map(str, args)],
                   cwd=ROOT, env=env, check=True)


def write_json(path, data):
    path.write_text(json.dumps(data))
    return path


def main():
    with tempfile.TemporaryDirectory(prefix="fastcash-synthetic-checks-") as tmp:
        base = Path(tmp)
        # This exercises the release checker, not a real certificate or release.
        config = write_json(base / "release-fixture.json", {
            "project_info": {"project_id": "test-release-placeholder"},
            "client": [{"client_info": {"android_client_info": {
                "package_name": "com.aistudio.fastcash.lkapp"}}}]
        })
        env = dict(os.environ, EXPECTED_FIREBASE_PROJECT="test-release-placeholder",
                   EXPECTED_CERT_SHA256="ab" * 32)
        run("check-release-inputs.py", "--google-services", config, env=env)
        apk, aab = base / "apk-certs.txt", base / "aab-certs.txt"
        apk.write_text("Signer #1 certificate SHA-256 digest: " + "ab" * 32 + "\n")
        aab.write_text("Signer #1:\nCertificate #1:\n SHA256: " + ":".join(["AB"] * 32) + "\n")
        run("check-release-inputs.py", "--apk-certs", apk, "--aab-certs", aab, env=env)

        # Use the exact expected staging project identifier from the validator,
        # but only invented project numbers, app IDs and OAuth identifiers.
        spec = importlib.util.spec_from_file_location("auth_review", SCRIPTS / "check-staging-auth-review.py")
        auth = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(auth)
        def firebase(project, package, number):
            return {"project_info": {"project_id": project, "project_number": number},
                    "client": [{"client_info": {"mobilesdk_app_id": "synthetic-" + number,
                                "android_client_info": {"package_name": package}},
                                "oauth_client": [{"client_type": 3,
                                                  "client_id": number + "-synthetic.apps.googleusercontent.com"}]}]}
        stage = write_json(base / "stage.json", firebase(auth.PROJECT, auth.PACKAGE, "111"))
        prod = write_json(base / "prod.json", firebase("synthetic-production", auth.PROD_PACKAGE, "222"))
        run("check-staging-auth-review.py", "--staging-google-services", stage,
            "--production-google-services", prod)

        plan = {"androidPackage": auth.PACKAGE}
        toml = []
        for i, name in enumerate(("staging", "production"), 1):
            p = {"workerName": "test-" + name, "projectId": auth.PROJECT if i == 1 else "synthetic-production",
                 "databaseId": "test-" + name + "-db",
                 "d1Id": "00000000-0000-0000-0000-00000000000" + str(i),
                 "workerOrigin": "https://" + name + ".example.invalid/"}
            plan[name] = p
            toml += [f"[env.{name}]", f'name = "{p["workerName"]}"',
                     f"[[env.{name}.d1_databases]]", 'binding = "DB"',
                     f'database_id = "{p["d1Id"]}"', f"[env.{name}.vars]",
                     f'FIREBASE_PROJECT_ID = "{p["projectId"]}"',
                     f'FIRESTORE_DATABASE_ID = "{p["databaseId"]}"',
                     'RECEIPTS_ENABLED = "false"', 'PROVISIONING_ENABLED = "false"']
        plan_file = write_json(base / "plan.json", plan)
        cfg = base / "bindings.toml"
        cfg.write_text("\n".join(toml) + "\n")
        xml = base / "database.xml"
        xml.write_text('<resources><string name="firestore_database_id">test-staging-db</string></resources>')
        run("check-staging-bindings.py", "--plan", plan_file, "--wrangler-config", cfg, "--prepare-only")
        run("check-staging-isolation.py", "--plan", plan_file, "--google-services", stage,
            "--database-resource", xml, "--worker-url", plan["staging"]["workerOrigin"])
    run("check-worker-isolation.py")
    print("PASS: synthetic CLI checks; no live identity, configuration or release attested")


if __name__ == "__main__":
    main()
