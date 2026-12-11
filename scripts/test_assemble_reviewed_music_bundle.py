"""Pure developer-side preflight tests; fixtures are metadata, not music."""
import unittest
import io
import struct
import hashlib
import json
import tempfile
from pathlib import Path
import zipfile
from scripts.assemble_reviewed_music_bundle import preflight, REQUIRED, require_music_license_clearance, require_reviewed_velocity_calibration, require_candidate_variant_clearance, TEXT_ONLY_VARIANT, TEXT_ONLY_NOTICE
from scripts.verify_android_apk import elf_load_alignment, verify_music_inventory, require_packaged_music_manifest, packaged_music_entries, native_abi_inventory, verify_native_abis, verify_packaged_elf_abis
from scripts.verify_diagnostic_aab import verify as verify_aab

def reviewed_fixture():
    paths={**REQUIRED,"licenses/source.txt":"notice"}
    return {"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
        "reviewedBy":"test-only","reviewedAt":"2026-11-30","files":[
            {"path":path,"role":role,"license":"Apache-2.0","owner":"fixture",
             "sourceUrl":"https://example.invalid/fixture","sha256":"a"*64,
             "sizeBytes":1,"noticePath":"licenses/source.txt"}
            for path,role in paths.items()]}

class BundlePreflight(unittest.TestCase):
    def test_user_authorized_project_velocity_is_not_original_evidence(self):
        from scripts.assemble_reviewed_music_bundle import reviewed_decoder_status
        report=json.loads((Path(__file__).parent/"fermata_project_velocity_v1.json").read_text())
        manifest=reviewed_fixture()
        def bind():
            raw=json.dumps(report)
            manifest["velocityCalibration"]={"schemaVersion":1,"reviewedBy":"test-only","reviewedAt":"2026-12-11",
                "reportJson":raw,"reviewedReportSha256":hashlib.sha256(raw.encode()).hexdigest()}
        bind()
        self.assertEqual(require_reviewed_velocity_calibration(manifest),list(range(4,125,8)))
        self.assertEqual(reviewed_decoder_status(manifest),"verified-compatible-v1")
        for key,value in (("originalCalibration",True),("values",list(range(1,17))),("receipts",[]),
                          ("userAuthorizationDate","2026-12-10"),("scope","paired-midi-arithmetic-candidate")):
            previous=report.get(key)
            report[key]=value
            bind()
            with self.assertRaises(ValueError):require_reviewed_velocity_calibration(manifest)
            if previous is None:del report[key]
            else:report[key]=previous

    def test_actual_elf_load_alignment_requires_power_of_two_and_congruence(self):
        def elf(align,offset,address):
            header=bytearray(64)
            header[:6]=b"\x7fELF\x02\x01"
            struct.pack_into("<Q",header,32,64)
            struct.pack_into("<HH",header,54,56,1)
            ph=bytearray(56)
            struct.pack_into("<I",ph,0,1)
            struct.pack_into("<QQ",ph,8,offset,address)
            struct.pack_into("<Q",ph,48,align)
            return io.BytesIO(header+ph)
        self.assertEqual(elf_load_alignment(elf(16384,0x100,0x4100)),16384)
        self.assertEqual(elf_load_alignment(elf(4096,0,0x1000)),4096)
        for alignment,offset,address in ((0,0,0),(24576,0,0),(16384,1,0)):
            with self.assertRaisesRegex(ValueError,"Invalid ELF LOAD"):
                elf_load_alignment(elf(alignment,offset,address))

    def test_elf_load_segments_must_fit_actual_packaged_bytes(self):
        def elf(disk,memory,offset=0):
            header=bytearray(64)
            header[:6]=b"\x7fELF\x02\x01"
            struct.pack_into("<Q",header,32,64)
            struct.pack_into("<HH",header,54,56,1)
            ph=bytearray(56)
            struct.pack_into("<I",ph,0,1)
            struct.pack_into("<QQ",ph,8,offset,offset)
            struct.pack_into("<QQQ",ph,32,disk,memory,16384)
            return io.BytesIO(header+ph)
        self.assertEqual(elf_load_alignment(elf(120,240),120),16384)
        for disk,memory,offset in ((121,240,0),(100,99,0),(10,10,120)):
            with self.subTest(disk=disk,memory=memory,offset=offset),self.assertRaisesRegex(ValueError,"ELF LOAD segment exceeds"):
                elf_load_alignment(elf(disk,memory,offset),120)
        with self.assertRaisesRegex(ValueError,"table exceeds"):
            elf_load_alignment(elf(1,1),119)

    def test_velocity_review_binds_exact_candidate_bytes_and_pinned_identity(self):
        report={"model":"haster/Fermata-0.2B-v1","revision":"18b647098f579ee41db67c0ad4c7f7f39ce0eac1",
                "originalVocabularySha256":"40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224",
                "scope":"paired-midi-arithmetic-candidate","values":list(range(1,17)),
                "provenanceVerified":False,"productionApproved":False,
                "receipts":[{"sourceUrl":"https://example.invalid/test-only","receiptSha256":"a"*64,
                             "midiSha256":"b"*64,"noteCount":16}]}
        manifest=reviewed_fixture()
        def bind():
            raw=json.dumps(report)
            manifest["velocityCalibration"]={"schemaVersion":1,"reviewedBy":"test-only",
                "reviewedAt":"2026-12-03","reportJson":raw,
                "reviewedReportSha256":hashlib.sha256(raw.encode()).hexdigest()}
        with self.assertRaisesRegex(ValueError,"review required"):
            require_reviewed_velocity_calibration(manifest)
        bind()
        self.assertEqual(require_reviewed_velocity_calibration(manifest),list(range(1,17)))
        manifest["velocityCalibration"]["reportJson"]+=" "
        with self.assertRaisesRegex(ValueError,"digest differs"):
            require_reviewed_velocity_calibration(manifest)
        report["values"][1]=1
        bind()
        with self.assertRaisesRegex(ValueError,"velocity values"):
            require_reviewed_velocity_calibration(manifest)
        report["values"][1]=2
        report["revision"]="wrong"
        bind()
        with self.assertRaisesRegex(ValueError,"original evidence"):
            require_reviewed_velocity_calibration(manifest)
        report["revision"]="18b647098f579ee41db67c0ad4c7f7f39ce0eac1"
        report["receipts"].append(report["receipts"][0])
        bind()
        with self.assertRaisesRegex(ValueError,"evidence receipt"):
            require_reviewed_velocity_calibration(manifest)
        report["receipts"][-1]={**report["receipts"][0],"receiptSha256":"c"*64}
        bind()
        with self.assertRaisesRegex(ValueError,"evidence receipt"):
            require_reviewed_velocity_calibration(manifest)
        report["receipts"][-1]["midiSha256"]="d"*64
        bind()
        self.assertEqual(require_reviewed_velocity_calibration(manifest),list(range(1,17)))

    def test_complete_metadata_is_only_preflight(self):
        self.assertEqual(len(preflight(reviewed_fixture())),len(REQUIRED)+1)

    def test_valid_metadata_cannot_override_known_incompatible_dependency(self):
        preflight(reviewed_fixture())
        with self.assertRaisesRegex(ValueError,"Exact distribution evidence"):
            require_music_license_clearance()

    def test_modified_runtime_needs_exact_separate_clearance(self):
        pin=json.loads(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json").read_text())
        manifest=reviewed_fixture()
        library=next(item for item in manifest["files"] if item["path"]=="libsoundworld_fermata_mnn.so")
        library["sha256"]=pin["arm64LibrarySha256"]
        policy={"status":"CLEARED","blockers":[]}
        with self.assertRaisesRegex(ValueError,"explicit candidate variant"):
            require_candidate_variant_clearance(manifest,policy)
        manifest["candidateVariant"]=TEXT_ONLY_VARIANT
        manifest["reviewedBuildEvidenceSha256"]="b"*64
        notice={**manifest["files"][-1],"path":TEXT_ONLY_NOTICE,"sha256":"c"*64}
        manifest["files"].append(notice)
        with self.assertRaisesRegex(ValueError,"exact text-only"):
            require_candidate_variant_clearance(manifest,policy)
        policy["textOnlyClearance"]={"reviewedBuildEvidenceSha256":"b"*64,
            "librarySha256":library["sha256"],"modificationNoticeSha256":"c"*64,
            "modificationNoticeSizeBytes":notice["sizeBytes"]}
        require_candidate_variant_clearance(manifest,policy) # synthetic gate contract, not approval
        notice["sha256"]="d"*64
        with self.assertRaisesRegex(ValueError,"exact text-only"):
            require_candidate_variant_clearance(manifest,policy)
        notice["sha256"]="c"*64
        policy["status"]="BLOCKED"
        with self.assertRaisesRegex(ValueError,"exact text-only"):
            require_candidate_variant_clearance(manifest,policy)

    def test_required_artifact_and_license_are_mandatory(self):
        data=reviewed_fixture()
        data["files"][0]["role"]="notice"
        with self.assertRaises(ValueError):preflight(data)
        data=reviewed_fixture()
        data["files"][0]["license"]="GPL-3.0"
        with self.assertRaises(ValueError):preflight(data)

    def test_mit_and_combined_license_require_matching_notice(self):
        data=reviewed_fixture()
        data["files"][0]["license"]="MIT"
        with self.assertRaisesRegex(ValueError,"does not cover declared terms"):preflight(data)
        data["files"][-1]["license"]="Apache-2.0 AND MIT"
        self.assertEqual(len(preflight(data)),len(data["files"]))
        data["files"][0]["license"]="Apache-2.0 AND MIT"
        self.assertEqual(len(preflight(data)),len(data["files"]))
        data["files"][0]["license"]="Apache-2.0 OR GPL-3.0"
        with self.assertRaises(ValueError):preflight(data)

    def test_llvm_permission_is_exact_and_needs_matching_notice(self):
        data=reviewed_fixture()
        data["files"][0]["license"]="Apache-2.0 WITH LLVM-exception"
        with self.assertRaisesRegex(ValueError,"does not cover declared terms"):
            preflight(data)
        data["files"][-1]["license"]="Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception"
        preflight(data)
        for unsupported in ("GPL-2.0","Apache-2.0 WITH Classpath-exception-2.0",
                            "Apache-2.0 OR MIT","MIT WITH LLVM-exception"):
            data["files"][0]["license"]=unsupported
            with self.assertRaises(ValueError):preflight(data)

    def test_bsd3_user_permission_is_exact_and_requires_notice(self):
        from scripts.assemble_reviewed_music_bundle import require_bsd3_notice, read_music_license_policy
        policy=read_music_license_policy()
        self.assertIn("BSD-3-Clause",policy["allowedLicenses"])
        self.assertEqual(policy["status"],"BLOCKED")
        data=reviewed_fixture()
        data["files"][0]["license"]="Apache-2.0 AND BSD-3-Clause"
        with self.assertRaisesRegex(ValueError,"does not cover declared terms"):
            preflight(data)
        data["files"][-1]["license"]="Apache-2.0 AND BSD-3-Clause"
        preflight(data)
        for unsupported in ("BSD-2-Clause","BSD-4-Clause","GPL-3.0","Apache-2.0 OR BSD-3-Clause"):
            data["files"][0]["license"]=unsupported
            with self.assertRaises(ValueError):preflight(data)
        original=(Path(__file__).resolve().parents[1]/"docs/fermata-license-review/skia-m69-original-LICENSE").read_text()
        require_bsd3_notice("BSD-3-Clause",original)
        with self.assertRaisesRegex(ValueError,"BSD-3-Clause"):
            require_bsd3_notice("BSD-3-Clause","SPDX-License-Identifier: BSD-3-Clause")

    def test_owner_private_test_is_exact_and_never_public(self):
        from scripts.assemble_reviewed_music_bundle import PRIVATE_TEST_MANIFEST
        data=json.loads(PRIVATE_TEST_MANIFEST.read_text())
        preflight(data,private_test=True)
        self.assertFalse(data["independentReviewVerified"])
        self.assertFalse(data["publicDistributionApproved"])
        with self.assertRaisesRegex(ValueError,"cannot be used for distribution"):
            preflight(data)
        data["files"][0]["sha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"exact owner-authorized"):
            preflight(data,private_test=True)
        with self.assertRaises(ValueError):
            preflight(reviewed_fixture(),private_test=True)

    def test_size_and_notice_are_checked_before_copy(self):
        data=reviewed_fixture()
        data["files"][0]["sizeBytes"]=900_000_001
        with self.assertRaises(ValueError):preflight(data)
        data=reviewed_fixture()
        data["files"][0]["noticePath"]="licenses/missing.txt"
        with self.assertRaises(ValueError):preflight(data)

    def test_unexpected_native_and_tokenizer_paths_are_rejected(self):
        for role,name in (("mnn-arm64","libother.so"),("tokenizer","tokenizer/unknown.json"),
                          ("model","model/subdir/weights"),("notice","model/extra.txt")):
            data=reviewed_fixture()
            data["files"].append({**data["files"][0],"role":role,"path":name})
            with self.subTest(role=role,name=name), self.assertRaises(ValueError):
                preflight(data)

    def test_final_packaged_inventory_rejects_extra_missing_and_wrong_abi(self):
        data=reviewed_fixture()
        entries=["assets/offline-music/manifest.json"]+[
            ("lib/arm64-v8a/" if item["role"] in ("mnn-arm64","synth-arm64")
             else "assets/offline-music/")+item["path"] for item in data["files"]]
        self.assertEqual(len(verify_music_inventory(None,data,entries)),len(data["files"]))
        for altered in (entries+["assets/offline-music/extra.bin"],entries[:-1],
                        [name.replace("lib/arm64-v8a/","lib/x86_64/") for name in entries]):
            with self.assertRaisesRegex(ValueError,"inventory differs"):
                verify_music_inventory(None,data,altered)

    def test_required_music_cannot_silently_become_a_diagnostic_apk(self):
        shell=["assets/yamnet.tflite","AndroidManifest.xml"]
        require_packaged_music_manifest(shell,False)
        with self.assertRaisesRegex(ValueError,"missing from the final APK"):
            require_packaged_music_manifest(shell,True)
        require_packaged_music_manifest(shell+["assets/offline-music/manifest.json"],True)

    def test_reviewed_aab_inventory_is_exact_and_confined_to_base(self):
        data=reviewed_fixture()
        entries=["base/assets/offline-music/manifest.json"]+[
            ("base/lib/arm64-v8a/" if item["role"] in ("mnn-arm64","synth-arm64")
             else "base/assets/offline-music/")+item["path"] for item in data["files"]]
        unrelated=["base/assets/yamnet.tflite","base/lib/x86_64/libmediapipe.so"]
        self.assertEqual(packaged_music_entries(entries+unrelated,True),entries)
        self.assertEqual(len(verify_music_inventory(None,data,entries,"base/")),len(data["files"]))
        for extra in ("feature/assets/offline-music/extra.bin",
                      "feature/lib/arm64-v8a/libsoundworld_sonivox.so",
                      "base/lib/x86_64/libsoundworld_fermata_mnn.so"):
            altered=packaged_music_entries(entries+[extra],True)
            with self.assertRaisesRegex(ValueError,"inventory differs"):
                verify_music_inventory(None,data,altered,"base/")

    def test_unsigned_reviewed_aab_cannot_bypass_current_license_block(self):
        required=("BundleConfig.pb","base/manifest/AndroidManifest.xml",
                  "base/dex/classes.dex","base/assets/public/index.html","base/assets/yamnet.tflite")
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"fixture.aab"
            with zipfile.ZipFile(path,"w") as bundle:
                for name in required:bundle.writestr(name,b"fixture")
            with self.assertRaisesRegex(ValueError,"missing from the final AAB"):
                verify_aab(path,require_music=True)
            with zipfile.ZipFile(path,"a") as bundle:
                bundle.writestr("base/assets/offline-music/manifest.json",b"{}")
            with self.assertRaisesRegex(ValueError,"Unapproved music runtime"):
                verify_aab(path)
            with self.assertRaisesRegex(ValueError,"Exact distribution evidence"):
                verify_aab(path,require_music=True)

    def test_complete_music_requires_arm64_only_across_all_modules(self):
        names=["lib/arm64-v8a/"+name for name in
               ("libsoundworld_fermata_mnn.so","libsoundworld_sonivox.so","libmediapipe.so")]
        verify_native_abis(native_abi_inventory(names),True)
        verify_native_abis(native_abi_inventory(["base/"+name for name in names],True),True)
        for abi in ("x86_64","armeabi-v7a","x86"):
            extra="lib/"+abi+"/libmediapipe.so"
            with self.assertRaisesRegex(ValueError,"only ARM64"):
                verify_native_abis(native_abi_inventory(names+[extra]),True)
            with self.assertRaisesRegex(ValueError,"only ARM64"):
                verify_native_abis(native_abi_inventory(["base/"+name for name in names]+["feature/"+extra],True),True)
        with self.assertRaisesRegex(ValueError,"music runtime is missing"):
            verify_native_abis(native_abi_inventory(names[1:]),True)

    def test_x86_64_elf_segments_are_checked_in_apk_and_aab(self):
        header=bytearray(64)
        header[:7]=b"\x7fELF\x02\x01\x01"
        struct.pack_into("<HH",header,16,3,62)
        struct.pack_into("<Q",header,32,64)
        struct.pack_into("<HH",header,54,56,1)
        ph=bytearray(56)
        struct.pack_into("<I",ph,0,1)
        struct.pack_into("<QQQ",ph,32,120,120,4096)
        for bundle in (False,True):
            name=("base/" if bundle else "")+"lib/x86_64/libfixture.so"
            for raw,valid in ((header+ph,True),(header+ph[:30],False)):
                data=io.BytesIO()
                with zipfile.ZipFile(data,"w") as archive:archive.writestr(name,raw)
                with zipfile.ZipFile(data) as archive:
                    if valid:verify_packaged_elf_abis(archive,[name],bundle)
                    else:
                        with self.assertRaisesRegex(ValueError,"table exceeds"):
                            verify_packaged_elf_abis(archive,[name],bundle)

    def test_diagnostic_preserves_existing_abi_coverage(self):
        names=["lib/arm64-v8a/libmediapipe.so","lib/x86_64/libmediapipe.so"]
        verify_native_abis(native_abi_inventory(names),False)
        with self.assertRaisesRegex(ValueError,"Missing ARM64 or x86_64"):
            verify_native_abis(native_abi_inventory(names[:1]),False)
        with self.assertRaisesRegex(ValueError,"Missing ARM64 counterparts"):
            verify_native_abis(native_abi_inventory(names+["lib/x86_64/extra.so"]),False)

    def test_paths_and_duplicate_entries_fail(self):
        for bad in ("model/../weights","model//weights","model/config.json"):
            data=reviewed_fixture()
            data["files"][1]["path"]=bad
            with self.assertRaises(ValueError):preflight(data)

if __name__=="__main__":unittest.main()
