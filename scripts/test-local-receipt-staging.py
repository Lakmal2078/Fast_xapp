#!/usr/bin/env python3
"""Exercise receipt staging locally against demo-only Firebase emulators."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
from http.server import ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "demo-fastcash-receipt-local"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    socket_path = os.environ.get("CLAMD_SOCKET")
    if not socket_path or not Path(socket_path).is_socket():
        raise SystemExit("Set CLAMD_SOCKET to a running local ClamAV Unix socket")
    review = load("review", ROOT / "scripts/prepare-staging-review.py")
    processor = load("receipt_service", ROOT / "backend/staging-services/receipt_service.py")
    server = ThreadingHTTPServer(("127.0.0.1", 0), processor.make_handler("processor", socket_path))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix="fastcash-receipt-demo-") as directory:
            target = Path(directory)
            (target / "firestore.rules").write_text(review.stage_rules((ROOT / "firestore.rules").read_text()))
            (target / "firebase.json").write_text(json.dumps({
                "firestore": {"rules": "firestore.rules"},
                "emulators": {
                    "firestore": {"host": "127.0.0.1", "port": 18086},
                    "auth": {"host": "127.0.0.1", "port": 19099},
                    "hub": {"host": "127.0.0.1", "port": 14401},
                    "logging": {"host": "127.0.0.1", "port": 14501},
                    "ui": {"enabled": False},
                },
            }))
            env = os.environ.copy()
            for name in ("GOOGLE_APPLICATION_CREDENTIALS", "FIREBASE_TOKEN", "CLOUDSDK_AUTH_ACCESS_TOKEN",
                         "GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "FIREBASE_CONFIG"):
                env.pop(name, None)
            env.update(CI="true", FASTCASH_LOCAL_PROCESSOR=f"http://127.0.0.1:{server.server_port}")
            backend = ROOT / "backend"
            import shlex
            command = f"cd {shlex.quote(str(backend))} && node --test staging-services/local-receipt-flow.mjs"
            subprocess.run([str(ROOT / "node_modules/.bin/firebase"), "emulators:exec",
                            "--non-interactive", "--config", "firebase.json", "--only", "auth,firestore",
                            "--project", PROJECT, command], cwd=target, env=env, check=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
