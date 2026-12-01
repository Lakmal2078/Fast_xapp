import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("reconcile", ROOT/"scripts/reconcile-receipt-plan.py")
rec = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rec)

class ReconcileTest(unittest.TestCase):
    def test_exact_match_and_rollback_metadata(self):
        image = (ROOT/"backend/tests/fixtures/synthetic-red.b64").read_text().strip()
        row = {"id":"TEST_TX","userId":"TEST_OWNER","slipImageBase64":image}
        expected = rec.planner.plan(row)
        with tempfile.TemporaryDirectory() as d:
            source,plan,target,rollback = [Path(d)/x for x in ("source","plan","target","rollback")]
            def write(path, values):
                path.write_text("".join(json.dumps(x)+"\n" for x in values))
            write(source,[row]);write(rollback,[row]);write(plan,[{**expected,"batch":1}])
            entry = {k:v for k,v in expected.items() if k!="id"}
            write(target,[entry])
            self.assertEqual(rec.reconcile(source,plan,target,rollback),(1,0))
            for bad in ([],[{**entry,"receiptSha256":"0"*64}],[entry,entry]):
                write(target,bad)
                with self.assertRaises(ValueError): rec.reconcile(source,plan,target,rollback)
            write(target,[entry,{**entry,"receiptStoragePath":"receipts/TEST_OWNER/EXTRA/slip.jpg"}])
            self.assertEqual(rec.reconcile(source,plan,target,rollback),(1,1))
            write(target,[entry]);write(rollback,[{**row,"userId":"OTHER_OWNER"}])
            with self.assertRaises(ValueError): rec.reconcile(source,plan,target,rollback)
            write(rollback,[row]);write(plan,[{**expected,"batch":1,"receiptSizeBytes":1}])
            with self.assertRaises(ValueError): rec.reconcile(source,plan,target,rollback)
