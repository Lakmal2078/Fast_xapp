import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/(name+".py"))
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
release=load("check-release-inputs")
ci=load("write-ci-firebase-config")

class ReleaseInputsTest(unittest.TestCase):
    def test_synthetic_config_exclusive_and_release_denied(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"google-services.json"
            ci.write_config(p)
            config=json.loads(p.read_text())
            self.assertEqual(config["project_info"]["project_id"],"demo-fastcash-ci")
            with self.assertRaises(FileExistsError):ci.write_config(p)
            with self.assertRaises(ValueError):release.check_project(config,"demo-fastcash-ci")
            config["project_info"]["project_id"]="test-release-placeholder"
            release.check_project(config,"test-release-placeholder")
            with self.assertRaises(ValueError):release.check_project(config,"test-other")
            config["client"]*=2
            with self.assertRaises(ValueError):release.check_project(config,"test-release-placeholder")
    def test_single_expected_signer(self):
        fingerprint="ab"*32
        apk="Signer #1 certificate SHA-256 digest: "+fingerprint+"\n"
        aab="Signer #1:\n\nCertificate #1:\nCertificate fingerprints:\n SHA256: "+":".join(["AB"]*32)+"\nSignature algorithm name: SHA256withRSA\n"
        release.check_certs(apk,aab,fingerprint)
        for a,b in [(apk+apk,aab),(apk,aab+aab),(apk,aab.replace("AB","CD")),(apk,"")]:
            with self.assertRaises(ValueError):release.check_certs(a,b,fingerprint)
        with self.assertRaises(ValueError):release.check_certs(apk,aab,"bad")
