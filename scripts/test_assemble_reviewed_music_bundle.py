"""Pure developer-side preflight tests; fixtures are metadata, not music."""
import unittest
from scripts.assemble_reviewed_music_bundle import preflight, REQUIRED, require_music_license_clearance
from scripts.verify_android_apk import verify_music_inventory, require_packaged_music_manifest

def reviewed_fixture():
    paths={**REQUIRED,"licenses/source.txt":"notice"}
    return {"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
        "reviewedBy":"test-only","reviewedAt":"2026-11-30","files":[
            {"path":path,"role":role,"license":"Apache-2.0","owner":"fixture",
             "sourceUrl":"https://example.invalid/fixture","sha256":"a"*64,
             "sizeBytes":1,"noticePath":"licenses/source.txt"}
            for path,role in paths.items()]}

class BundlePreflight(unittest.TestCase):
    def test_complete_metadata_is_only_preflight(self):
        self.assertEqual(len(preflight(reviewed_fixture())),len(REQUIRED)+1)

    def test_valid_metadata_cannot_override_known_incompatible_dependency(self):
        preflight(reviewed_fixture())
        with self.assertRaisesRegex(ValueError,r"RapidJSON \(MIT\)"):
            require_music_license_clearance()

    def test_required_artifact_and_license_are_mandatory(self):
        data=reviewed_fixture()
        data["files"][0]["role"]="notice"
        with self.assertRaises(ValueError):preflight(data)
        data=reviewed_fixture()
        data["files"][0]["license"]="MIT"
        with self.assertRaises(ValueError):preflight(data)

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

    def test_paths_and_duplicate_entries_fail(self):
        for bad in ("model/../weights","model//weights","model/config.json"):
            data=reviewed_fixture()
            data["files"][1]["path"]=bad
            with self.assertRaises(ValueError):preflight(data)

if __name__=="__main__":unittest.main()
