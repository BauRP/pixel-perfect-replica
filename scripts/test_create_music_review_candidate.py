import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from scripts import create_music_review_candidate as candidate
from scripts.assemble_reviewed_music_bundle import preflight

class CandidateTests(TestCase):
    def test_inventory_is_bound_to_real_bytes_but_never_approved(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            model=root/"mnn"
            model.mkdir()
            names=[name.removeprefix("model/") for name,role in candidate.REQUIRED.items()
                   if role in ("model","tokenizer")]
            for name in names:
                path=model/name
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(name.encode())
            (root/"conversion.json").write_text(json.dumps({"files":{n:{} for n in names}}))
            for name in ("FERMATA_UPSTREAM_README.md","MNN_LICENSE"):
                (root/name).write_text("fixture")
            mnn=root/"mnn.so";mnn.write_bytes(b"runtime-fixture")
            synth=root/"synth.so";synth.write_bytes(b"synth-fixture")
            bank=root/"bank.json"
            proof={"schemaVersion":1,"embedded":True,"revision":candidate.SONIVOX_REVISION,
                "sourcePath":"arm-wt-22k/lib_src/wt_22khz.c","sourceSha256":candidate.BANK_SHA,
                "librarySha256":candidate.digest(synth)}
            bank.write_text(json.dumps(proof))
            with patch.object(candidate,"verify_conversion_files") as verify:
                data=candidate.build_candidate(model,mnn,synth,bank)
                verify.assert_called_once()
                self.assertIsNone(data["reviewedBy"])
                self.assertEqual(data["reviewStatus"],"UNAPPROVED")
                self.assertEqual(data["distributionPolicy"]["status"],"BLOCKED")
                self.assertEqual(data["distributionPolicy"]["allowedLicenses"],["Apache-2.0","MIT"])
                self.assertTrue(any(b["component"]=="RapidJSON" and b["license"]=="MIT"
                                    for b in data["distributionPolicy"]["additionalReview"]))
                self.assertTrue(any(b["component"]=="Exact distribution evidence"
                                    for b in data["distributionPolicy"]["blockers"]))
                self.assertEqual(len(data["files"]),len(candidate.REQUIRED))
                self.assertEqual(next(f["sha256"] for f in data["files"] if f["role"]=="synth-arm64"),candidate.digest(synth))
                with self.assertRaises(ValueError):preflight(data)
                synth.write_bytes(b"different")
                with self.assertRaisesRegex(ValueError,"does not match"):candidate.build_candidate(model,mnn,synth,bank)
