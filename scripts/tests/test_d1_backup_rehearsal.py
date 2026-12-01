import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
spec = importlib.util.spec_from_file_location(
    "rehearse_d1_backup", ROOT / "scripts" / "rehearse-d1-backup.py"
)
mod = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(mod)


class TestD1BackupRehearsal(unittest.TestCase):
    def setUp(self):
        self.summary = mod.rehearse_backup_restore()

    def test_backup_and_restore_parity(self):
        self.assertGreaterEqual(self.summary["migrations"], 6)  # 006 is now included
        self.assertGreaterEqual(self.summary["tables"], 10)     # withdrawal_redaction_audit added
        self.assertEqual(self.summary["restored_rows"], 2)      # two rehearsal rows

    def test_indexes_restored(self):
        self.assertGreaterEqual(self.summary["indexes"], 1)

    def test_triggers_restored(self):
        self.assertGreaterEqual(self.summary["triggers"], 2)   # trg_guard_settlement_* triggers


if __name__ == "__main__":
    unittest.main()
