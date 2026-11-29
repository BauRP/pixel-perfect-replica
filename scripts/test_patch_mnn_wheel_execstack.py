import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import patch_mnn_wheel_execstack as patcher


class MnnWheelExecStackTests(unittest.TestCase):
    def test_parses_executable_and_non_executable_stack_flags(self):
        self.assertEqual(patcher.parse_gnu_stack_flags(
            "Program Headers:\n  GNU_STACK 0x0 0x0 0x0 0x0 0x0 RWE 0x10\n"), "RWE")
        self.assertEqual(patcher.parse_gnu_stack_flags(
            "Program Headers:\n  GNU_STACK 0x0 0x0 0x0 0x0 0x0 RW 0x10\n"), "RW")

    def test_rejects_missing_or_malformed_gnu_stack(self):
        with self.assertRaises(ValueError):
            patcher.parse_gnu_stack_flags("Program Headers:\n  LOAD 0x0\n")
        with self.assertRaises(ValueError):
            patcher.parse_gnu_stack_flags("GNU_STACK 0x0 0x0")

    def test_patches_only_mnn_owned_objects_and_verifies_the_result(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "_mnncengine.cpython-311-x86_64-linux-gnu.so").write_bytes(b"mnn")
            (root / "MNN").mkdir()
            (root / "MNN" / "libmnn.so").write_bytes(b"mnn")
            (root / "unrelated.so").write_bytes(b"not-mnn")
            states={"_mnncengine.cpython-311-x86_64-linux-gnu.so": ["RWE","RW"],
                    "libmnn.so": ["RW"]}
            def flags(path, readelf="readelf"):
                values=states[path.name]
                return values.pop(0)
            with patch.object(patcher, "read_stack_flags", side_effect=flags), \
                 patch.object(patcher.subprocess, "run") as run:
                changed = patcher.patch_mnn_shared_objects(root)
            self.assertEqual(changed, 1)
            run.assert_called_once()
            self.assertEqual(run.call_args.args[0][0:2], ["patchelf", "--clear-execstack"])
            self.assertIn("_mnncengine", run.call_args.args[0][2])

    def test_finds_top_level_tools_owned_by_mnn_distribution(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tools = root / "_tools.cpython-311-x86_64-linux-gnu.so"
            tools.write_bytes(b"mnn")
            (root / "unrelated.so").write_bytes(b"other")
            metadata = root / "mnn-3.6.1.dist-info"
            metadata.mkdir()
            (metadata / "METADATA").write_text("Name: MNN\nVersion: 3.6.1\n")
            (metadata / "RECORD").write_text(tools.name + ",,\n")
            self.assertEqual(patcher.find_mnn_shared_objects(root), [tools])

    def test_fails_if_patchelf_does_not_clear_the_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "_mnncengine.so").write_bytes(b"mnn")
            with patch.object(patcher, "read_stack_flags", return_value="RWE"), \
                 patch.object(patcher.subprocess, "run"):
                with self.assertRaisesRegex(ValueError, "still requests executable stack"):
                    patcher.patch_mnn_shared_objects(root)


if __name__ == "__main__":
    unittest.main()
