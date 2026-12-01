import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/"scripts"/(name+".py"))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
generator=load("write-ci-firebase-config")
release=load("check-release-inputs")
bindings=load("check-staging-bindings")
generated=load("check-generated-staging")

class StagingVariantTest(unittest.TestCase):
    def test_staging_fixture_and_production_release_are_separate(self):
        with tempfile.TemporaryDirectory() as d:
            target=Path(d)/"google-services.json"
            generator.write_config(target, staging=True)
            cfg=json.loads(target.read_text())
            self.assertEqual(cfg["project_info"]["project_id"],"demo-fastcash-staging")
            self.assertEqual(cfg["client"][0]["client_info"]["android_client_info"]["package_name"],
                             "com.aistudio.fastcash.lkapp.staging")
            with self.assertRaises(FileExistsError):generator.write_config(target,staging=True)
            with self.assertRaises(ValueError):release.check_project(cfg,"demo-fastcash-staging")
            self.assertEqual(cfg,json.loads((ROOT/"scripts/fixtures/synthetic-staging-google-services.json").read_text()))
    def test_manifest_declares_network_and_provider_removal(self):
        ns="{http://schemas.android.com/apk/res/android}"
        tools="{http://schemas.android.com/tools}"
        manifest=ET.parse(ROOT/"app/src/staging/AndroidManifest.xml").getroot()
        self.assertTrue(any(x.get(ns+"name")=="android.permission.INTERNET" and x.get(tools+"node")=="remove"
                            for x in manifest.findall("uses-permission")))
        self.assertTrue(any(x.get(ns+"name")=="com.google.firebase.provider.FirebaseInitProvider" and x.get(tools+"node")=="remove"
                            for x in manifest.findall("./application/provider")))
    def test_prepare_without_new_buckets_and_reject_shared_aliases(self):
        plan={};config={"env":{}}
        for i,env in enumerate(("staging","production"),1):
            p={"workerName":f"test-{env}","projectId":f"demo-{env}","databaseId":f"test-{env}-db",
               "d1Id":f"00000000-0000-0000-0000-00000000000{i}"}
            plan[env]=p
            config["env"][env]={"name":p["workerName"],"d1_databases":[{"binding":"DB","database_id":p["d1Id"]}],
                 "vars":{"FIREBASE_PROJECT_ID":p["projectId"],"FIRESTORE_DATABASE_ID":p["databaseId"],
                         "RECEIPTS_ENABLED":"false","PROVISIONING_ENABLED":"false"}}
        bindings.verify(plan,config,prepare_only=True)
        with self.assertRaises(ValueError):bindings.verify(plan,config)
        stage=config["env"]["staging"]
        stage["d1_databases"].append({"binding":"OTHER","database_id":plan["production"]["d1Id"]})
        with self.assertRaises(ValueError):bindings.verify(plan,config,prepare_only=True)
        stage["d1_databases"].pop()
        stage["services"]=[{"binding":"OTHER","service":"production"}]
        with self.assertRaises(ValueError):bindings.verify(plan,config,prepare_only=True)
        del stage["services"]
        plan["staging"]["receiptBucket"]="test-stage-receipts"
        stage["r2_buckets"]=[{"binding":"RECEIPTS","bucket_name":"test-stage-receipts"}]
        for k in ("RECEIPTS_ENABLED","PROVISIONING_ENABLED"):stage["vars"][k]="true"
        bindings.verify(plan,config)
        with self.assertRaises(ValueError):bindings.verify(plan,config,prepare_only=True)
    def test_generated_artifacts_fail_closed(self):
        a=generated.ANDROID
        manifest=ET.fromstring(f'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{generated.PACKAGE}"><application android:label="@string/staging_app_name" android:usesCleartextTraffic="false" android:allowBackup="false"><provider android:name="androidx.core.content.FileProvider" android:authorities="{generated.PACKAGE}.fileprovider" android:exported="false"/></application></manifest>')
        build="\n".join(f"  public static final {typ} {key} = {value};" for key,(typ,value) in generated.EXPECTED_FIELDS.items())
        resources=ET.Element("resources")
        for key,value in generated.EXPECTED_RESOURCES.items():
            ET.SubElement(resources,"string",name=key).text=value
        generated.check(manifest,build,resources)
        for field in ("https://synthetic.invalid/",'"staging"','SYNTHETIC_STAGING = true'):
            with self.assertRaises(ValueError):generated.check(manifest,build.replace(field,"bad"),resources)
        internet=ET.SubElement(manifest,"uses-permission",{a+"name":"android.permission.INTERNET"})
        with self.assertRaises(ValueError):generated.check(manifest,build,resources)
        manifest.remove(internet)
        init=ET.SubElement(manifest.find("application"),"provider",{a+"name":"com.google.firebase.provider.FirebaseInitProvider"})
        with self.assertRaises(ValueError):generated.check(manifest,build,resources)
        manifest.find("application").remove(init)
        resources.find("string[@name='project_id']").text="wrong-project"
        with self.assertRaises(ValueError):generated.check(manifest,build,resources)
