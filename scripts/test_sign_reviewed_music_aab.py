"""Local signing contract; temporary test certificate and non-app ZIP only."""
import hashlib
import stat
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from scripts import sign_reviewed_music_aab as signing
from scripts.verify_diagnostic_aab import verify_single_base_module, verify_matching_offline_assets
from scripts.verify_android_apk import verify_reviewed_web_entry
import json

class SigningTests(unittest.TestCase):
    def test_signature_covers_exact_payload_and_pinned_certificate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            original = root/"unsigned.aab"
            signed = root/"signed.aab"
            key = root/"test.p12"
            with zipfile.ZipFile(original, "w") as bundle:
                bundle.writestr("base/assets/test.txt", b"not an app")
                bundle.writestr("base/dex/classes.dex", b"fixture")
            def run(args):
                return subprocess.run(args, check=True, capture_output=True).stdout
            run(["keytool", "-genkeypair", "-alias", "fixture", "-keyalg", "RSA",
                 "-keysize", "2048", "-validity", "2", "-dname", "CN=Test only",
                 "-storetype", "PKCS12", "-keystore", str(key), "-storepass", "fixture123"])
            cert = run(["keytool", "-exportcert", "-alias", "fixture", "-keystore",
                        str(key), "-storepass", "fixture123"])
            fingerprint = hashlib.sha256(cert).hexdigest()
            run(["jarsigner", "-keystore", str(key), "-storepass", "fixture123",
                 "-signedjar", str(signed), str(original), "fixture"])
            expected = signing.payload_hashes(original)
            signing.verify_signed_payload(signed, expected, fingerprint)
            with self.assertRaises(subprocess.CalledProcessError):
                signing.verify_signed_payload(signed, expected, "0"*64)
            with self.assertRaisesRegex(ValueError, "already signed"):
                signing.payload_hashes(signed)
            with zipfile.ZipFile(signed, "a") as bundle:
                bundle.writestr("base/assets/injected.txt", b"unsigned")
            with self.assertRaisesRegex(ValueError, "payload differs"):
                signing.verify_signed_payload(signed, expected, fingerprint)
            with self.assertRaises(subprocess.CalledProcessError):
                signing.verify_signed_payload(signed, signing.payload_hashes(signed, True), fingerprint)

    def test_missing_decoder_never_reaches_signing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root/"unsigned.aab"
            key = root/"test.p12"
            key.touch()
            with zipfile.ZipFile(source, "w") as bundle:
                bundle.writestr("base/assets/offline-music/tokenizer/codec.json", '{"decoderStatus":"not-implemented"}')
            with patch.object(signing, "verify") as verify, patch.object(signing.subprocess, "run") as run:
                with self.assertRaisesRegex(ValueError, "decoder has not been verified"):
                    signing.sign(source, root/"out.aab", key, "fixture", "a"*64)
                verify.assert_called_once()
                run.assert_not_called()
            self.assertFalse((root/"out.aab").exists())

    def test_compatible_decoder_reaches_exact_release_gates_without_bypassing_review(self):
        from scripts.test_aab_manifest import manifest
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            source=root/"unsigned.aab"
            key=root/"test.p12"
            key.touch()
            with zipfile.ZipFile(source,"w") as bundle:
                bundle.writestr("base/manifest/AndroidManifest.xml",manifest())
                bundle.writestr("base/assets/offline-music/tokenizer/codec.json",
                                '{"decoderStatus":"verified-compatible-v1"}')
            # The complete verifier is mandatory even for the compatible mode.
            with patch.object(signing,"verify",side_effect=ValueError("independent review missing")), patch.object(signing.subprocess,"run") as run:
                with self.assertRaisesRegex(ValueError,"independent review missing"):
                    signing.sign(source,root/"out.aab",key,"fixture","a"*64)
                run.assert_not_called()
            with patch.object(signing,"verify") as verify, patch.object(signing.subprocess,"run") as run:
                with self.assertRaisesRegex(ValueError,"release version"):
                    signing.sign(source,root/"out.aab",key,"fixture","a"*64)
                verify.assert_called_once()
                with self.assertRaisesRegex(ValueError,"AAB SHA-256"):
                    signing.sign(source,root/"out.aab",key,"fixture","a"*64,(42,"1.2.3"),"0"*64)
                run.assert_not_called()
            self.assertFalse((root/"out.aab").exists())

    def test_signing_rejects_wrong_or_missing_actual_release_version(self):
        from scripts.test_aab_manifest import manifest
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            source=root/"unsigned.aab"
            key=root/"test.p12"
            key.touch()
            with zipfile.ZipFile(source,"w") as bundle:
                bundle.writestr("base/manifest/AndroidManifest.xml",manifest())
                bundle.writestr("base/assets/offline-music/tokenizer/codec.json",'{"decoderStatus":"verified-original"}')
            with patch.object(signing,"verify"), patch.object(signing.subprocess,"run") as run:
                for version in (None,(43,"1.2.3"),(42,"1.2.4")):
                    with self.subTest(version=version), self.assertRaisesRegex(ValueError,"release version"):
                        signing.sign(source,root/"out.aab",key,"fixture","a"*64,version)
                run.assert_not_called()
            self.assertFalse((root/"out.aab").exists())

    def test_signing_requires_exact_reviewed_unsigned_aab_sha256(self):
        from scripts.test_aab_manifest import manifest
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            source=root/"unsigned.aab"
            key=root/"test.p12"
            key.touch()
            with zipfile.ZipFile(source,"w") as bundle:
                bundle.writestr("base/manifest/AndroidManifest.xml",manifest())
                bundle.writestr("base/assets/offline-music/tokenizer/codec.json",'{"decoderStatus":"verified-original"}')
            digest=hashlib.sha256(source.read_bytes()).hexdigest()
            with patch.object(signing,"verify"), patch.object(signing.subprocess,"run") as run:
                for invalid in (None,"bad","0"*64):
                    with self.subTest(digest=invalid), self.assertRaisesRegex(ValueError,"AAB SHA-256"):
                        signing.sign(source,root/"out.aab",key,"fixture","a"*64,(42,"1.2.3"),invalid)
                run.assert_not_called()
            # A second bundle can have the same version but different bytes.
            with zipfile.ZipFile(source,"a") as bundle:
                bundle.writestr("base/assets/extra.txt",b"changed after review")
            with patch.object(signing,"verify"), patch.object(signing.subprocess,"run") as run:
                with self.assertRaisesRegex(ValueError,"differs from verified build"):
                    signing.sign(source,root/"out.aab",key,"fixture","a"*64,(42,"1.2.3"),digest)
                run.assert_not_called()
            self.assertFalse((root/"out.aab").exists())
            signing.verify_source_sha256(source,hashlib.sha256(source.read_bytes()).hexdigest().upper())

    def test_rejects_unsafe_bundle_entries_before_signing(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/"fixture.aab"
            for name in ("../outside","base/../outside","/outside",
                         "base//file","base\\file","base/./file","C:/file","base//"):
                with self.subTest(name=name):
                    with zipfile.ZipFile(source,"w") as bundle:
                        bundle.writestr(name,b"fixture")
                    with self.assertRaisesRegex(ValueError,"Unsafe bundle entry"):
                        signing.payload_hashes(source)
            with zipfile.ZipFile(source,"w") as bundle:
                link=zipfile.ZipInfo("base/link")
                link.create_system=3
                link.external_attr=(stat.S_IFLNK|0o777)<<16
                bundle.writestr(link,b"outside")
            with self.assertRaisesRegex(ValueError,"Unsafe bundle entry"):
                signing.payload_hashes(source)
            with zipfile.ZipFile(source,"w") as bundle:
                bundle.writestr("base/file",b"fixture")
                bundle.writestr("base/file/child",b"fixture")
            with self.assertRaisesRegex(ValueError,"both file and directory"):
                signing.payload_hashes(source)
            with zipfile.ZipFile(source,"w") as bundle:
                bundle.writestr("base/",b"")
                bundle.writestr("base/assets/file",b"fixture")
            self.assertEqual(len(signing.payload_hashes(source)),1)

    def test_only_base_can_supply_installable_bundle_payload(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/"fixture.aab"
            for extra in (None,"extra/manifest/AndroidManifest.xml","extra/lib/arm64-v8a/libexample.so",
                          "BUNDLE-METADATA/lib/arm64-v8a/libexample.so","extra/assets/data"):
                with self.subTest(extra=extra):
                    with zipfile.ZipFile(source,"w") as bundle:
                        bundle.writestr("BundleConfig.pb",b"config")
                        bundle.writestr("base/manifest/AndroidManifest.xml",b"manifest")
                        bundle.writestr("base/lib/arm64-v8a/libexample.so",b"library")
                        bundle.writestr("BUNDLE-METADATA/com.android.tools.build.gradle/app-metadata.properties",b"metadata")
                        if extra:bundle.writestr(extra,b"unexpected")
                    with zipfile.ZipFile(source) as bundle:
                        if extra:
                            with self.assertRaisesRegex(ValueError,"Unexpected"):
                                verify_single_base_module(bundle,bundle.namelist())
                        else:
                            verify_single_base_module(bundle,bundle.namelist())

    def test_apk_aab_offline_payload_must_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk=Path(tmp)/"fixture.apk"
            aab=Path(tmp)/"fixture.aab"
            assets={"public/index.html":b"index","public/assets/main.js":b"script","yamnet.tflite":b"model"}
            with zipfile.ZipFile(apk,"w") as z:
                for name,data in assets.items():z.writestr("assets/"+name,data)
            for difference in (None,"changed","missing","extra"):
                with self.subTest(difference=difference):
                    with zipfile.ZipFile(aab,"w") as z:
                        for name,data in assets.items():
                            if difference=="missing" and name=="public/assets/main.js":continue
                            z.writestr("base/assets/"+name,b"mutant" if difference=="changed" and name=="public/assets/main.js" else data)
                        if difference=="extra":z.writestr("base/assets/public/extra.js",b"extra")
                    if difference:
                        with self.assertRaisesRegex(ValueError,"offline assets differ"):
                            verify_matching_offline_assets(apk,aab)
                    else:verify_matching_offline_assets(apk,aab)

    def test_reviewed_web_entry_binds_manifest_codec_calibration_and_actual_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/"fixture.aab"
            raw=b"fixture review"
            codec=b'{"decoderStatus":"verified-original"}'
            values=list(range(1,17))
            entry="assets/music-entry.js"
            code=b"fixture compiled module"
            digest=lambda data:hashlib.sha256(data).hexdigest()
            receipt=dict(schemaVersion=1,manifestSha256=digest(raw),codecSha256=digest(codec),
                         calibration=values,entry=entry,entrySha256=digest(code))
            prefix="base/assets/public/"
            for change in (None,"missing","manifest","codec","calibration","entry","bytes","html"):
                with self.subTest(change=change):
                    modified=dict(receipt)
                    if change=="manifest":modified["manifestSha256"]="0"*64
                    if change=="codec":modified["codecSha256"]="0"*64
                    if change=="calibration":modified["calibration"]=[2]*16
                    if change=="entry":modified["entry"]="../music-entry.js"
                    with zipfile.ZipFile(source,"w") as bundle:
                        if change!="missing":bundle.writestr(prefix+"reviewed-music-web.json",json.dumps(modified))
                        bundle.writestr(prefix+entry,b"changed" if change=="bytes" else code)
                        bundle.writestr(prefix+"index.html",'<script type="module" src="/'+
                            ("assets/other.js" if change=="html" else entry)+'"></script>')
                    with zipfile.ZipFile(source) as bundle:
                        if change:
                            with self.assertRaises(ValueError):
                                verify_reviewed_web_entry(bundle,raw,codec,values,"base/")
                        else:verify_reviewed_web_entry(bundle,raw,codec,values,"base/")

    def test_existing_output_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            output = root/"out.aab"
            output.write_bytes(b"existing")
            with self.assertRaisesRegex(ValueError, "new .aab"):
                signing.sign(root/"in.aab", output, root/"key", "fixture", "a"*64)
            self.assertEqual(output.read_bytes(), b"existing")
