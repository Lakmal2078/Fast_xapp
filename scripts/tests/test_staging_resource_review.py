import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/"scripts"/(name+".py"))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

review=load("prepare-staging-review")
isolation=load("check-staging-isolation")
bindings=load("check-staging-bindings")
migrations=load("rehearse-staging-migrations")

def cfg(project,package,number):
    return {"project_info":{"project_id":project,"project_number":number},"client":[
        {"client_info":{"mobilesdk_app_id":"synthetic-"+number,"android_client_info":{"package_name":package}}}]}

class StagingResourceReviewTest(unittest.TestCase):
    def test_default_database_and_actual_target_declarations(self):
        s=cfg(review.PROJECT,review.PACKAGE,"111")
        p=cfg("synthetic-production",review.PROD_PACKAGE,"222")
        plan,candidate=review.prepare(ROOT,s,p)
        self.assertEqual(plan["staging"]["databaseId"],"(default)")
        bindings.verify(plan,candidate,prepare_only=True)
        with tempfile.TemporaryDirectory() as d:
            x=Path(d)/"db.xml";x.write_text('<resources><string name="firestore_database_id">(default)</string></resources>')
            isolation.verify(plan,s,x,review.ORIGIN)
            x.write_text('<resources><string name="firestore_database_id">default</string></resources>')
            with self.assertRaises(ValueError):isolation.verify(plan,s,x,review.ORIGIN)
        candidate["env"]["staging"]["vars"]["FIRESTORE_DATABASE_ID"]="(other)"
        with self.assertRaises(ValueError):bindings.verify(plan,candidate,prepare_only=True)
    def test_private_receipt_binding_review_keeps_flags_disabled(self):
        s=cfg(review.PROJECT,review.PACKAGE,"111")
        p=cfg("synthetic-production",review.PROD_PACKAGE,"222")
        plan,candidate=review.prepare(ROOT,s,p,receipt_bucket=True)
        stage=candidate["env"]["staging"]
        prod=candidate["env"]["production"]
        self.assertEqual(plan["staging"]["receiptBucket"],"fastcash-staging-receipts")
        self.assertEqual(stage["r2_buckets"],[{"binding":"RECEIPTS","bucket_name":"fastcash-staging-receipts"}])
        self.assertNotIn("r2_buckets",prod)
        self.assertFalse(stage["workers_dev"])
        self.assertEqual(stage["routes"],[])
        self.assertEqual(stage["vars"]["RECEIPTS_ENABLED"],"false")
        self.assertEqual(stage["vars"]["PROVISIONING_ENABLED"],"false")
        bindings.verify(plan,candidate,prepare_only=True)
        with self.assertRaises(ValueError):bindings.verify(plan,candidate)
        stage["vars"]["RECEIPTS_ENABLED"]="true"
        with self.assertRaises(ValueError):bindings.verify(plan,candidate,prepare_only=True)
    def test_receipt_only_worker_review_has_no_production_or_public_ingress(self):
        s=cfg(review.PROJECT,review.PACKAGE,"111")
        p=cfg("synthetic-production",review.PROD_PACKAGE,"222")
        plan,_=review.prepare(ROOT,s,p,receipt_bucket=True)
        doc=review.receipt_worker_review(plan)
        self.assertFalse(doc["deploymentAuthorized"])
        self.assertEqual(set(doc),{"deploymentAuthorized","target"})
        target=doc["target"]
        self.assertEqual(target["entrypoint"],"src/staging-receipt-worker.ts")
        self.assertFalse(target["workers_dev"])
        self.assertFalse(target["previews_enabled"])
        self.assertEqual(target["routes"],[])
        self.assertEqual(set(target["bindings"]),{"DB","RECEIPTS"})
        self.assertEqual(target["vars"]["STAGING_RECEIPT_ACCESS"],"disabled")
        self.assertEqual(target["vars"]["RECEIPTS_ENABLED"],"false")
        self.assertEqual(target["vars"]["PROVISIONING_ENABLED"],"false")
        plan["staging"]["d1Id"]=plan["production"]["d1Id"]
        with self.assertRaises(ValueError):review.receipt_worker_review(plan)
    def test_rejects_shared_identity_and_wrong_package(self):
        p=cfg("synthetic-production",review.PROD_PACKAGE,"222")
        for s in (cfg("other-project",review.PACKAGE,"111"),cfg(review.PROJECT,review.PROD_PACKAGE,"111"),cfg(review.PROJECT,review.PACKAGE,"222")):
            with self.assertRaises(ValueError):review.prepare(ROOT,s,p)
    def test_staging_rules_derived_fail_closed(self):
        source=(ROOT/"firestore.rules").read_text()
        candidate=review.stage_rules(source)
        self.assertIn("documents/staging_testers/$(request.auth.uid)",candidate)
        self.assertIn("function clientMayComplete(data) {\n      return false;",candidate)
        self.assertNotIn("!encryptionRequired());",candidate)
        self.assertIn("incoming().type != 'COMPLETED';",candidate)
        with self.assertRaises(ValueError):
            review.stage_rules(source.replace("isValidNotification(incoming());","true;"))
        with self.assertRaises(ValueError):review.stage_rules(source.replace("return request.auth != null;","return true;"))
    def test_synthetic_migration_rehearsal(self):
        self.assertEqual(migrations.rehearse(),4)
        self.assertEqual(migrations.rehearse_status_index(),10)
