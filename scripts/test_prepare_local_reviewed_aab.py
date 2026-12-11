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

    def test_private_test_cannot_build_aab(self):
        with self.assertRaisesRegex(ValueError,"cannot build an AAB"):
            local.prepare(self.root,self.output,self.tools,"42","1.2.3",private_test=True)
        self.assertFalse(self.output.exists())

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


class AndroidPlaybackObservationTests(unittest.TestCase):
    def test_only_exact_app_playing_session_is_accepted(self):
        from scripts.collect_reviewed_android_playback import playing_media_session
        playing="""Sessions Stack - have 2 sessions:
  SoundWorld AR kz.soundworld.ar (userId=0)
    package=kz.soundworld.ar
    state=PlaybackState {state=3, position=-1, speed=1.0}
  Other Player com.other.app (userId=0)
    package=com.other.app
    state=PlaybackState {state=3, position=100, speed=1.0}
"""
        self.assertTrue(playing_media_session(playing))
        self.assertFalse(playing_media_session(playing.replace("state=3","state=2",1)))
        self.assertFalse(playing_media_session(playing.replace("package=kz.soundworld.ar","package=com.other.app",1)))
        self.assertFalse(playing_media_session(playing.replace("SoundWorld AR","Other",1)))

    def test_actual_wav_bytes_must_be_complete_and_not_silent(self):
        import wave
        from scripts.collect_reviewed_android_playback import inspect_wav
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"fixture.wav"
            chunk=b"\x01\x00\x02\x00"*48000
            with wave.open(str(path),"wb") as out:
                out.setparams((2,2,48000,0,"NONE","not compressed"))
                for _ in range(60):
                    out.writeframesraw(chunk)
            result=inspect_wav(path)
            self.assertEqual(result["durationSeconds"],60)
            self.assertEqual(result["pcmSha256"],hashlib.sha256(chunk*60).hexdigest())
            with path.open("r+b") as stream:
                stream.truncate(path.stat().st_size-4)
            with self.assertRaises(ValueError):
                inspect_wav(path)
            with wave.open(str(path),"wb") as out:
                out.setparams((2,2,48000,0,"NONE","not compressed"))
                for _ in range(60):
                    out.writeframesraw(bytes(len(chunk)))
            with self.assertRaisesRegex(ValueError,"silent"):
                inspect_wav(path)

    def test_offline_gate_rejects_wifi_and_default_routes_without_changing_settings(self):
        from scripts.collect_reviewed_android_playback import Device
        device=Device("test-arm64")
        base={"airplane_mode_on":"1","wifi_on":"0","mobile_data":"0"}
        def shell(*args):
            if args[0]=="settings":
                return base[args[-1]]
            return ""
        with patch.object(device,"shell",side_effect=shell):
            device.require_offline()
            base["wifi_on"]="1"
            with self.assertRaisesRegex(ValueError,"airplane mode"):
                device.require_offline()
        base["wifi_on"]="0"
        def wired(*args):
            return "default via 192.0.2.1 dev eth0" if args[0]=="ip" else base[args[-1]]
        with patch.object(device,"shell",side_effect=wired):
            with self.assertRaisesRegex(ValueError,"default route"):
                device.require_offline()

    def test_private_observation_receipt_exact_identity_and_scope(self):
        from scripts.collect_reviewed_android_playback import require_private_build_receipt
        package={"reviewManifestSha256":"b"*64,"apkSha256":"c"*64,"apkBytes":123}
        receipt={**package,"schemaVersion":1,"sourceCommit":"a"*40,
                 "reviewScope":"owner-authorized-private-test","independentReviewVerified":False,
                 "publicDistributionApproved":False,"productionSigned":False,"published":False,
                 "apkSignatureVerified":True}
        require_private_build_receipt(receipt,package,"a"*40)
        for key,value in (("apkSha256","d"*64),("apkBytes",124),("sourceCommit","d"*40),
                          ("publicDistributionApproved",True),("independentReviewVerified",0),
                          ("published",True),("reviewScope","public")):
            with self.subTest(key=key):
                with self.assertRaisesRegex(ValueError,"receipt"):
                    require_private_build_receipt({**receipt,key:value},package,"a"*40)

    def test_private_observation_without_matching_receipt_never_touches_device(self):
        from scripts import collect_reviewed_android_playback as observation
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            apk=root/"private.apk"
            apk.write_bytes(b"fixture")
            output=root/"evidence.json"
            receipt=root/"verification.json"
            receipt.write_text("{}")
            with patch.object(observation,"Device") as device, patch.object(observation,"require_selected_apk_review",return_value={"apkSha256":"c"*64}) as admission:
                with self.assertRaisesRegex(ValueError,"receipt"):
                    observation.collect(apk,root/"36.0.0","test-arm64","a"*40,"b"*64,output,10,10,root=root,private_test=True)
                admission.assert_not_called()
                with self.assertRaisesRegex(ValueError,"receipt"):
                    observation.collect(apk,root/"36.0.0","test-arm64","a"*40,"b"*64,output,10,10,root=root,private_test=True,build_receipt=receipt)
                admission.assert_called_once()
                self.assertTrue(admission.call_args.kwargs["private_test"])
                device.assert_not_called()
                self.assertFalse(output.exists())

    def test_no_device_action_before_independent_review(self):
        from scripts import collect_reviewed_android_playback as observation
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            apk=root/"test.apk"
            apk.write_bytes(b"not a real apk")
            output=root/"evidence.json"
            with patch.object(observation,"require_selected_apk_review",side_effect=ValueError("review blocked")), \
                 patch.object(observation,"Device") as device:
                with self.assertRaisesRegex(ValueError,"review blocked"):
                    observation.collect(apk,root/"36.0.0","test-arm64","a"*40,"b"*64,output,10,10,root=root)
                device.assert_not_called()
                self.assertFalse(output.exists())


class IntegratedReviewedMusicBuildTests(unittest.TestCase):
    def setUp(self):
        from argparse import Namespace
        from scripts import build_local_reviewed_music_apk as full
        self.full=full
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base=Path(temp.name)
        self.root=base/"checkout"
        self.root.mkdir()
        tools=base/"36.0.0"
        tools.mkdir()
        for name in ("apksigner","zipalign"):
            (tools/name).touch()
        paths={}
        for name in ("conversion","mnn","synth","bank_evidence","synth_evidence","mnn_evidence"):
            path=base/name
            if name in ("conversion","synth_evidence","mnn_evidence"):
                path.mkdir()
            else:
                path.touch()
            paths[name]=path
        self.review=b'{"candidateVariant":null}'
        self.source="a"*40
        self.args=Namespace(**paths,build_tools=tools,output_dir=base/"out",
                            text_only_receipt=None,text_only_review_inputs=None,
                            source_commit=self.source,review_sha256=hashlib.sha256(self.review).hexdigest(),
                            version_code="42",version_name="1.2.3")
        self.calls=[]
        def run(argv,root,**kwargs):
            self.calls.append(argv)
            if "scripts.assemble_reviewed_music_bundle" in argv:
                path=self.root/"offline-music/manifest.json"
                path.parent.mkdir()
                path.write_bytes(self.review)
        self.review_mock=self.start("require_review",return_value=self.review)
        self.source_mock=self.start("clean_source",return_value=self.source)
        self.run_mock=self.start("run",side_effect=run)
        self.prepare=self.start("prepare",return_value={"published":False})
        self.start("sys.platform",new="linux")

    def start(self,name,**kwargs):
        p=patch("scripts.build_local_reviewed_music_apk."+name,**kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def build(self):
        return self.full.build(self.args,root=self.root)

    def test_full_pipeline_calls_original_assembler_then_host_then_apk(self):
        self.assertEqual(self.build(),{"published":False})
        self.assertEqual(len(self.calls),2)
        self.assertIn("scripts.assemble_reviewed_music_bundle",self.calls[0])
        self.assertIn("--mnn-evidence",self.calls[0])
        self.assertEqual(self.calls[1],["bash","scripts/prepare_local_reviewed_host.sh"])
        self.prepare.assert_called_once_with(self.root,self.args.output_dir,self.args.build_tools,
            "42","1.2.3",apk_only=True,expected_review_sha256=self.args.review_sha256,source_commit=self.source)

    def test_blocked_or_mismatching_review_never_starts_build(self):
        self.review_mock.side_effect=ValueError("review blocked")
        with self.assertRaisesRegex(ValueError,"review blocked"):
            self.build()
        self.run_mock.assert_not_called()
        self.prepare.assert_not_called()
        self.review_mock.side_effect=None
        self.args.review_sha256="0"*64
        with self.assertRaisesRegex(ValueError,"explicitly selected"):
            self.build()
        self.run_mock.assert_not_called()

    def test_wrong_variant_or_source_cannot_start_build(self):
        self.args.text_only_receipt=self.args.mnn
        self.args.mnn_evidence=None
        with self.assertRaisesRegex(ValueError,"reviewed MNN variant"):
            self.build()
        self.args.mnn_evidence=self.args.conversion
        self.args.text_only_receipt=None
        self.source_mock.return_value="b"*40
        with self.assertRaisesRegex(ValueError,"selected source commit"):
            self.build()
        self.run_mock.assert_not_called()

    def test_review_change_after_assembly_stops_before_host(self):
        self.review_mock.side_effect=[self.review,b'{"changed":true}']
        with self.assertRaisesRegex(ValueError,"changed during build"):
            self.build()
        self.assertEqual(len(self.calls),1)
        self.prepare.assert_not_called()

    def test_existing_generated_host_is_preserved(self):
        (self.root/"android").mkdir()
        with self.assertRaisesRegex(ValueError,"fresh checkout"):
            self.build()
        self.run_mock.assert_not_called()
        self.assertTrue((self.root/"android").is_dir())
