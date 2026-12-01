import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]

class StagingRunnerTest(unittest.TestCase):
    def test_refuses_each_legacy_live_input(self):
        clean = {k:v for k,v in os.environ.items() if k not in ("STAGING_URL","STAGING_ALICE","STAGING_BOB")}
        for key in ("STAGING_URL","STAGING_ALICE","STAGING_BOB"):
            result = subprocess.run([sys.executable,str(ROOT/"backend/tests/staging.py")],
                env={**clean,key:"SYNTHETIC_ONLY"},capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,2)
            self.assertNotIn("SYNTHETIC_ONLY",result.stdout+result.stderr)
