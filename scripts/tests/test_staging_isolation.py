import importlib.util
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("isolation", Path(__file__).parents[1] / "check-staging-isolation.py")
isolation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(isolation)

class IsolationTest(unittest.TestCase):
    def test_distinct_and_matching_inputs(self):
        with tempfile.TemporaryDirectory() as d:
            xml = Path(d) / "database.xml"
            xml.write_text('<resources><string name="firestore_database_id">demo_staging_db</string></resources>')
            staging = {"projectId":"demo-staging","databaseId":"demo_staging_db","workerOrigin":"https://stage.example.invalid/"}
            production = {"projectId":"demo-production","databaseId":"demo_production_db","workerOrigin":"https://prod.example.invalid/"}
            plan = {"staging":staging,"production":production,"androidPackage":"example.synthetic"}
            config = {"project_info":{"project_id":"demo-staging"},"client":[
                {"client_info":{"android_client_info":{"package_name":"example.synthetic"}}}]}
            isolation.verify(plan,config,xml,staging["workerOrigin"])
            for change in ("projectId","databaseId","workerOrigin"):
                with self.assertRaises(ValueError):
                    isolation.verify({**plan,"staging":{**staging,change:production[change]}},config,xml,staging["workerOrigin"])
            for url in ("http://stage.example.invalid/","https://prod.example.invalid/",
                        "https://stage.example.invalid/?secret=SYNTHETIC","https://stage.example.invalid.evil.invalid/"):
                with self.assertRaises(ValueError):
                    isolation.verify(plan,config,xml,url)
            config["project_info"]["project_id"]="demo-production"
            with self.assertRaises(ValueError):
                isolation.verify(plan,config,xml,staging["workerOrigin"])
            config["project_info"]["project_id"]="demo-staging"
            xml.write_text('<resources><string name="firestore_database_id">demo_production_db</string></resources>')
            with self.assertRaises(ValueError):
                isolation.verify(plan,config,xml,staging["workerOrigin"])

if __name__ == "__main__":
    unittest.main()
