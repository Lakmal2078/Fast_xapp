import importlib.util
import unittest
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
spec = importlib.util.spec_from_file_location("check_worker_isolation", ROOT / "scripts" / "check-worker-isolation.py")
mod = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(mod)

MAIN = (ROOT / "backend" / "wrangler.toml").read_text(encoding="utf-8")
RECEIPTS = (ROOT / "backend" / "wrangler.staging-receipts.toml").read_text(encoding="utf-8")


class TestWorkerIsolation(unittest.TestCase):
    def test_repository_configs_are_isolated(self):
        self.assertEqual(mod.validate_texts(MAIN, RECEIPTS), [])

    def test_staging_worker_publicly_reachable_is_rejected(self):
        bad, count = re.subn(r'(?m)^workers_dev = false$', 'workers_dev = true', MAIN)
        self.assertEqual(count, 1)
        self.assertNotEqual(bad, MAIN)
        self.assertTrue(any("workers_dev" in e for e in mod.validate_texts(bad, RECEIPTS)))

    def test_missing_preview_urls_false_is_rejected(self):
        bad = MAIN.replace("workers_dev = false\npreview_urls = false", "workers_dev = false")
        self.assertTrue(any("preview_urls" in e for e in mod.validate_texts(bad, RECEIPTS)))

    def test_missing_explicit_disabled_receipt_access_is_rejected(self):
        bad = RECEIPTS.replace('STAGING_RECEIPT_ACCESS = "disabled"', "")
        self.assertTrue(any("STAGING_RECEIPT_ACCESS" in e for e in mod.validate_texts(MAIN, bad)))

    def test_enabled_receipt_access_committed_to_config_is_rejected(self):
        bad = RECEIPTS.replace('STAGING_RECEIPT_ACCESS = "disabled"', 'STAGING_RECEIPT_ACCESS = "approved-restricted-ingress"')
        self.assertTrue(any("STAGING_RECEIPT_ACCESS" in e for e in mod.validate_texts(MAIN, bad)))

    def test_production_d1_binding_in_staging_is_rejected(self):
        bad = MAIN.replace('database_id = "ff4fa113-2239-4da4-9c58-036543edebc6"', 'database_id = "c8a024b2-c861-4f81-84e6-e102ae2b6ef1"', 1)
        self.assertTrue(any("production D1" in e for e in mod.validate_texts(bad, RECEIPTS)))

    def test_ai_or_kv_binding_in_staging_is_rejected(self):
        bad = MAIN.replace('[env.staging]\nname = "fastcash-android-staging"', '[env.staging]\nname = "fastcash-android-staging"\n[env.staging.ai]\nbinding = "AI"')
        self.assertTrue(any("forbidden" in e for e in mod.validate_texts(bad, RECEIPTS)))

    def test_routes_on_staging_worker_are_rejected(self):
        bad = MAIN.replace('[env.staging]\nname = "fastcash-android-staging"', '[env.staging]\nname = "fastcash-android-staging"\nroutes = ["staging.example.com/*"]')
        self.assertTrue(any("routes" in e for e in mod.validate_texts(bad, RECEIPTS)))

    def test_missing_staging_environment_is_rejected(self):
        bad = MAIN.replace("env.staging", "env.other")
        self.assertNotEqual(bad, MAIN)
        self.assertTrue(any("[env.staging] is missing" in e for e in mod.validate_texts(bad, RECEIPTS)))


if __name__ == "__main__":
    unittest.main()
