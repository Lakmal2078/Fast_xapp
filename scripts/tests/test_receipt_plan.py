import base64
import json
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/plan-receipt-migration.py"
IMAGE = (ROOT / "backend/tests/fixtures/synthetic-red.b64").read_text().strip()

class ReceiptPlanTest(unittest.TestCase):
    def test_complete_plan_only_and_exclusive_output(self):
        with tempfile.TemporaryDirectory() as d:
            source, output = Path(d)/"source.jsonl", Path(d)/"plan.jsonl"
            row = {"id":"TEST_TX","userId":"TEST_OWNER","slipImageBase64":IMAGE}
            def run(rows):
                source.write_text("\n".join(json.dumps(r) for r in rows)+"\n" if rows else "")
                return subprocess.run([sys.executable,str(SCRIPT),"--input",str(source),"--output",str(output),"--dry-run","--batch-size","1"],capture_output=True,text=True)
            for rows in ([row,row],[row,{**row,"id":"TEST_BAD","slipImageBase64":"invalid"}],[]):
                self.assertNotEqual(run(rows).returncode,0)
                self.assertFalse(output.exists())
                self.assertEqual(list(Path(d).glob(".receipt-plan-*")),[])
            self.assertEqual(run([row,{**row,"id":"TEST_TX2"}]).returncode,0)
            entries=[json.loads(line) for line in output.read_text().splitlines()]
            self.assertEqual([e["batch"] for e in entries],[1,2])
            self.assertEqual(entries[0]["receiptSizeBytes"],len(base64.b64decode(IMAGE)))
            self.assertNotIn("slipImageBase64",entries[0])
            self.assertEqual(stat.S_IMODE(output.stat().st_mode),0o600)
            original=output.read_bytes()
            self.assertNotEqual(run([row]).returncode,0)
            self.assertEqual(output.read_bytes(),original)

if __name__ == "__main__":
    unittest.main()
