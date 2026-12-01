import copy
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("bindings", Path(__file__).parents[1]/"check-staging-bindings.py")
bindings = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bindings)

class BindingTest(unittest.TestCase):
    def test_explicit_isolation_and_disabled_production(self):
        plan, config = {}, {"env":{}}
        for i, env in enumerate(("staging","production"),1):
            p = {"workerName":f"test-{env}", "projectId":f"demo-{env}",
                 "databaseId":f"test-{env}-db", "receiptBucket":f"test-{env}-receipts",
                 "d1Id":f"00000000-0000-0000-0000-00000000000{i}"}
            plan[env]=p
            config["env"][env]={"name":p["workerName"],
                "d1_databases":[{"binding":"DB","database_id":p["d1Id"]}],
                "r2_buckets":[{"binding":"RECEIPTS","bucket_name":p["receiptBucket"]}],
                "vars":{"FIREBASE_PROJECT_ID":p["projectId"],"FIRESTORE_DATABASE_ID":p["databaseId"],
                    "RECEIPTS_ENABLED":"true" if i==1 else "false",
                    "PROVISIONING_ENABLED":"true" if i==1 else "false"}}
        bindings.verify(plan,config)
        for key in ("d1_databases","r2_buckets","vars"):
            bad=copy.deepcopy(config);del bad["env"]["staging"][key]
            with self.assertRaises((ValueError,KeyError)): bindings.verify(plan,bad)
        bad=copy.deepcopy(config);bad["env"]["staging"]["r2_buckets"]*=2
        with self.assertRaises(ValueError): bindings.verify(plan,bad)
        bad=copy.deepcopy(config);bad["env"]["production"]["vars"]["RECEIPTS_ENABLED"]="true"
        with self.assertRaises(ValueError): bindings.verify(plan,bad)
        bad=copy.deepcopy(config);badplan=copy.deepcopy(plan)
        badplan["staging"]["d1Id"]=plan["production"]["d1Id"]
        bad["env"]["staging"]["d1_databases"][0]["database_id"]=plan["production"]["d1Id"]
        with self.assertRaises(ValueError): bindings.verify(badplan,bad)
        bad=copy.deepcopy(config);bad["env"]["staging"]["vars"]["FIREBASE_PROJECT_ID"]="demo-other"
        with self.assertRaises(ValueError): bindings.verify(plan,bad)
        for key, empty, nonempty in (("route", "", "example.com/*"),
                                     ("routes", [], ["example.com/*"])):
            with self.subTest(route_key=key):
                bad=copy.deepcopy(config);bad[key]=nonempty
                with self.assertRaises(ValueError): bindings.verify(plan,bad)
                bad["env"]["staging"][key]=empty
                bindings.verify(plan,bad)
                bad["env"]["staging"][key]=nonempty
                with self.assertRaises(ValueError): bindings.verify(plan,bad)
                # Presence, even with an empty top-level value, requires an override.
                bad[key]=empty;del bad["env"]["staging"][key]
                with self.assertRaises(ValueError): bindings.verify(plan,bad)
        bad=copy.deepcopy(config);bad.update({"route":"example.com/*", "routes":["example.org/*"]})
        bad["env"]["staging"]["route"]=""
        with self.assertRaises(ValueError): bindings.verify(plan,bad)
        bad["env"]["staging"]["routes"]=[]
        bindings.verify(plan,bad)
