import copy
import importlib.util
import unittest
from pathlib import Path

spec=importlib.util.spec_from_file_location("auth_review",Path(__file__).parents[1]/"check-staging-auth-review.py")
review=importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)

def config(project,package,number):
    return {"project_info":{"project_id":project,"project_number":number},"client":[{
        "client_info":{"mobilesdk_app_id":"synthetic-"+number,"android_client_info":{"package_name":package}},
        "oauth_client":[]}]}

class AuthReviewTest(unittest.TestCase):
    def setUp(self):
        self.stage=config(review.PROJECT,review.PACKAGE,"111")
        self.prod=config("synthetic-production",review.PROD_PACKAGE,"222")
    def test_missing_oauth_is_reported_not_activation(self):
        result=review.inspect(self.stage,self.prod)
        self.assertTrue(result["isolatedConfig"])
        self.assertFalse(result["webOAuthClientPresent"])
        self.assertFalse(result["liveActivationAuthorized"])
    def test_unique_staging_oauth(self):
        self.stage["client"][0]["oauth_client"]=[
            {"client_type":3,"client_id":"111-synthetic.apps.googleusercontent.com"},
            {"client_type":1,"client_id":"111-android.apps.googleusercontent.com",
             "android_info":{"package_name":review.PACKAGE,"certificate_hash":"1"*40}}]
        self.assertTrue(review.inspect(self.stage,self.prod)["webOAuthClientPresent"])
        self.prod["client"][0]["oauth_client"]=[copy.deepcopy(self.stage["client"][0]["oauth_client"][0])]
        with self.assertRaises(ValueError):review.inspect(self.stage,self.prod)
        self.prod["client"][0]["oauth_client"]=[]
        self.stage["client"][0]["oauth_client"][1]["android_info"]["package_name"]=review.PROD_PACKAGE
        with self.assertRaises(ValueError):review.inspect(self.stage,self.prod)
    def test_wrong_target_and_ambiguous_clients(self):
        self.stage["project_info"]["project_id"]="other"
        with self.assertRaises(ValueError):review.inspect(self.stage,self.prod)
        self.stage["project_info"]["project_id"]=review.PROJECT
        self.stage["client"]*=2
        with self.assertRaises(ValueError):review.inspect(self.stage,self.prod)
