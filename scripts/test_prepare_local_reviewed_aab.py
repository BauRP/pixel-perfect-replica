"""Local handoff tests use non-app bytes and substitute the expensive build/checks."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import prepare_local_reviewed_aab as local


class LocalReviewedAabTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.root = base / "checkout"
        self.android = self.root / "android"
        self.gradle = self.android / "app/build.gradle"
        self.gradle.parent.mkdir(parents=True)
        self.gradle.touch()
        (self.android / "gradlew").touch()
        (self.android / "gradlew.bat").touch()
        self.tools = base / "36.0.0"
        self.tools.mkdir()
        for name in ("apksigner", "apksigner.bat", "zipalign", "zipalign.exe"):
            (self.tools / name).touch()
        self.output = base / "private-output"
        self.apk = self.android / "app/build/outputs/apk/debug/app-debug.apk"
        self.aab = self.android / "app/build/outputs/bundle/release/app-release.aab"
        self.calls = []
        def run(command, **kwargs):
            self.calls.append((command, kwargs))
            if "assembleDebug" in command:
                for path, contents in ((self.apk, b"apk fixture"), (self.aab, b"aab fixture")):
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(contents)
        def record(name):
            return lambda *args, **kwargs: self.calls.append((name, args, kwargs))
        self.review = self.start_patch("require_review")
        self.configure = self.start_patch("configure")
        self.start_patch("subprocess.run", side_effect=run)
        self.start_patch("verify_apk_inventory", side_effect=record("apk-inventory"))
        self.start_patch("verify_apk_manifest", side_effect=record("apk-manifest"))
        self.start_patch("verify_bundle", side_effect=record("aab-inventory"))
        self.start_patch("verify_aab_version", side_effect=record("aab-version"))
        self.match = self.start_patch("verify_matching_offline_assets", side_effect=record("match"))

    def start_patch(self, name, **kwargs):
        p = patch("scripts.prepare_local_reviewed_aab." + name, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def prepare(self, output=None):
        return local.prepare(self.root, output or self.output, self.tools, "42", "1.2.3")

    def test_exact_private_bytes_and_version_are_retained(self):
        receipt = self.prepare()
        self.review.assert_called_once_with(self.root)
        self.configure.assert_called_once_with(self.gradle, "42", "1.2.3")
        self.assertIn("clean", self.calls[0][0])
        self.assertIn("bundleRelease", self.calls[0][0])
        self.assertEqual((self.output / "soundworld-unsigned.aab").read_bytes(), b"aab fixture")
        self.assertEqual(receipt, json.loads((self.output / "verification.json").read_text()))
        self.assertEqual(receipt["aabSha256"], hashlib.sha256(b"aab fixture").hexdigest())
        self.assertEqual(receipt["matchingApkSha256"], hashlib.sha256(b"apk fixture").hexdigest())
        self.assertEqual((receipt["versionCode"], receipt["versionName"]), (42, "1.2.3"))
        self.assertFalse(receipt["signed"] or receipt["published"])
        self.assertEqual({p.name for p in self.output.iterdir()}, {"soundworld-unsigned.aab", "verification.json"})
        self.assertNotEqual(self.match.call_args.args[0], self.apk)
        self.assertNotEqual(self.match.call_args.args[1], self.aab)

    def test_blocked_review_prevents_build_and_handoff(self):
        self.review.side_effect = ValueError("blocked")
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.prepare()
        self.configure.assert_not_called()
        self.assertEqual(self.calls, [])
        self.assertFalse(self.output.exists())

    def test_failed_pair_verification_never_retains_aab(self):
        self.match.side_effect = ValueError("different bytes")
        with self.assertRaisesRegex(ValueError, "different bytes"):
            self.prepare()
        self.assertFalse(self.output.exists())

    def test_existing_or_repository_output_is_rejected_before_build(self):
        self.output.mkdir()
        (self.output / "existing.txt").write_text("preserve")
        with self.assertRaisesRegex(ValueError, "new private"):
            self.prepare()
        with self.assertRaisesRegex(ValueError, "outside the checkout"):
            self.prepare(self.root / "out")
        self.assertEqual((self.output / "existing.txt").read_text(), "preserve")
        self.review.assert_not_called()
        self.assertEqual(self.calls, [])
