"""Local handoff tests use non-app bytes and substitute the expensive build/checks."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile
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
        self.review_bytes = b'{"review":"selected"}'
        def archive_bytes(name):
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr(name, self.review_bytes)
            return buffer.getvalue()
        self.apk_bytes = archive_bytes("assets/offline-music/manifest.json")
        self.aab_bytes = archive_bytes("base/assets/offline-music/manifest.json")
        def run(command, **kwargs):
            self.calls.append((command, kwargs))
            if "assembleDebug" in command:
                for path, contents in ((self.apk, self.apk_bytes), (self.aab, self.aab_bytes)):
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(contents)
        def record(name):
            return lambda *args, **kwargs: self.calls.append((name, args, kwargs))
        self.review = self.start_patch("require_review", return_value=self.review_bytes)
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
        self.assertEqual((self.output / "soundworld-unsigned.aab").read_bytes(), self.aab_bytes)
        self.assertEqual(receipt, json.loads((self.output / "verification.json").read_text()))
        self.assertEqual(receipt["aabSha256"], hashlib.sha256(self.aab_bytes).hexdigest())
        self.assertEqual(receipt["matchingApkSha256"], hashlib.sha256(self.apk_bytes).hexdigest())
        self.assertEqual((receipt["versionCode"], receipt["versionName"]), (42, "1.2.3"))
        self.assertEqual(receipt["reviewManifestSha256"], hashlib.sha256(self.review_bytes).hexdigest())
        self.assertFalse(receipt["signed"] or receipt["published"])
        self.assertEqual({p.name for p in self.output.iterdir()}, {"soundworld-unsigned.aab", "verification.json"})
        self.assertNotEqual(self.match.call_args.args[0], self.apk)
        self.assertNotEqual(self.match.call_args.args[1], self.aab)

    def test_selected_cloud_review_binds_exact_apk_bytes(self):
        self.apk.parent.mkdir(parents=True)
        self.apk.write_bytes(self.apk_bytes)
        expected = hashlib.sha256(self.review_bytes).hexdigest()
        receipt = local.require_selected_apk_review(self.apk, self.root, expected)
        self.assertEqual(receipt, {"reviewManifestSha256": expected,
                                  "apkSha256": hashlib.sha256(self.apk_bytes).hexdigest(),
                                  "apkBytes": len(self.apk_bytes)})

    def test_selected_cloud_review_rejects_changed_review(self):
        self.apk.parent.mkdir(parents=True)
        self.apk.write_bytes(self.apk_bytes)
        self.review.return_value = b'{"review":"changed"}'
        with self.assertRaisesRegex(ValueError, "changed after preflight"):
            local.require_selected_apk_review(
                self.apk, self.root, hashlib.sha256(self.review_bytes).hexdigest())

    def test_selected_cloud_review_rejects_other_packaged_manifest(self):
        self.apk.parent.mkdir(parents=True)
        self.apk.write_bytes(self.apk_bytes)
        other = b'{"review":"other"}'
        self.review.return_value = other
        with self.assertRaisesRegex(ValueError, "differs from selected independent review"):
            local.require_selected_apk_review(
                self.apk, self.root, hashlib.sha256(other).hexdigest())

    def test_apk_only_retains_installable_bytes_without_aab(self):
        receipt = local.prepare(self.root, self.output, self.tools, "42", "1.2.3",
                                apk_only=True)
        self.assertNotIn("bundleRelease", self.calls[0][0])
        self.assertIn("assembleDebug", self.calls[0][0])
        self.match.assert_not_called()
        self.assertFalse(any(call[0] in ("aab-inventory", "aab-version")
                             for call in self.calls))
        actual = self.output / "soundworld-reviewed-debug.apk"
        self.assertEqual(actual.read_bytes(), self.apk_bytes)
        self.assertEqual(receipt["apkSha256"], hashlib.sha256(self.apk_bytes).hexdigest())
        self.assertEqual(receipt["apkBytes"], len(self.apk_bytes))
        self.assertEqual(receipt, json.loads((self.output / "verification.json").read_text()))
        self.assertTrue(receipt["apkSignatureVerified"])
        self.assertFalse(receipt["productionSigned"] or receipt["playbackVerified"]
                         or receipt["published"])
        self.assertEqual({p.name for p in self.output.iterdir()},
                         {"soundworld-reviewed-debug.apk", "verification.json"})

    def test_apk_only_blocked_review_prevents_build(self):
        self.review.side_effect = ValueError("blocked")
        with self.assertRaisesRegex(ValueError, "blocked"):
            local.prepare(self.root, self.output, self.tools, "42", "1.2.3",
                          apk_only=True)
        self.assertEqual(self.calls, [])
        self.assertFalse(self.output.exists())

    def test_apk_only_wrong_review_prevents_handoff(self):
        self.review.return_value = b'{"review":"different"}'
        with self.assertRaisesRegex(ValueError, "differs from selected independent review"):
            local.prepare(self.root, self.output, self.tools, "42", "1.2.3",
                          apk_only=True)
        self.assertFalse(self.output.exists())

    def test_apk_only_failed_verification_prevents_handoff(self):
        with patch.object(local, "verify_apk_inventory", side_effect=ValueError("invalid APK")):
            with self.assertRaisesRegex(ValueError, "invalid APK"):
                local.prepare(self.root, self.output, self.tools, "42", "1.2.3",
                              apk_only=True)
        self.assertFalse(self.output.exists())

    def test_apk_only_failed_signature_prevents_handoff(self):
        original = local.subprocess.run.side_effect
        def reject_signature(command, **kwargs):
            if "verify" in command:
                raise ValueError("invalid signature")
            return original(command, **kwargs)
        local.subprocess.run.side_effect = reject_signature
        with self.assertRaisesRegex(ValueError, "invalid signature"):
            local.prepare(self.root, self.output, self.tools, "42", "1.2.3",
                          apk_only=True)
        self.assertFalse(self.output.exists())

    def test_blocked_review_prevents_build_and_handoff(self):
        self.review.side_effect = ValueError("blocked")
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.prepare()
        self.configure.assert_not_called()
        self.assertEqual(self.calls, [])
        self.assertFalse(self.output.exists())

    def test_different_selected_review_never_retains_other_music_bundle(self):
        self.review.return_value = b'{"review":"previous"}'
        with self.assertRaisesRegex(ValueError, "differs from selected independent review"):
            self.prepare()
        self.assertFalse(self.output.exists())
        self.match.assert_not_called()

    def test_aab_review_mismatch_rejects_even_with_matching_apk(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("base/assets/offline-music/manifest.json", b'{"review":"previous"}')
        self.aab_bytes = buffer.getvalue()
        with self.assertRaisesRegex(ValueError, "differs from selected independent review"):
            self.prepare()
        self.assertFalse(self.output.exists())
        self.match.assert_not_called()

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
