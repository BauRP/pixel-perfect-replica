import copy
import hashlib
import json
from tempfile import TemporaryDirectory
from unittest.mock import patch
from pathlib import Path
from unittest import TestCase
from scripts.create_text_only_music_review import bind_confirmed_evidence, modification_notice, export_text_only_review_inputs
from scripts.assemble_reviewed_music_bundle import build_evidence_fingerprint, text_only_notice_sources
from scripts.prepare_fermata_mnn import read_json


class TextOnlyReviewTests(TestCase):
    def setUp(self):
        self.pin = read_json(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json"))
        self.review = {
            "scope": "modified-text-only-candidate-review-not-production-receipt",
            "reviewStatus": "UNAPPROVED",
            "sourceRevision": self.pin["sourceRevision"],
            "librarySha256": self.pin["arm64LibrarySha256"],
            "knownBsdCompilerInputsAbsent": True,
            "additionalLicenseReviewPaths": [],
            "realInferenceVerified": False, "licenseApproved": False, "productionApproved": False,
            "candidateSourceChanges": [{"path": p, "candidateSha256": h}
                                       for p, h in self.pin["candidateSourceHashes"].items()],
            "derivedRegistration": {"candidateSha256": self.pin["derivedRegistrationSha256"],
                                    "removedImageRegistrationLines": 2},
        }

    def bind(self, review=None, pin=None, library=None, conversion=None):
        bind_confirmed_evidence(review if review is not None else self.review,
                                pin if pin is not None else self.pin,
                                library or self.pin["arm64LibrarySha256"],
                                conversion or self.pin["conversionSha256"])

    def test_confirmed_scope_only(self):
        self.bind()

    def test_different_real_artifacts_fail(self):
        with self.assertRaises(ValueError):
            self.bind(library="a"*64)
        with self.assertRaises(ValueError):
            self.bind(conversion="a"*64)

    def test_reject_wrong_candidate_source(self):
        for change in ("digest", "duplicate", "derived"):
            review = copy.deepcopy(self.review)
            if change == "digest":
                review["candidateSourceChanges"][0]["candidateSha256"] = "a"*64
            elif change == "duplicate":
                review["candidateSourceChanges"][0] = review["candidateSourceChanges"][1]
            else:
                review["derivedRegistration"]["candidateSha256"] = "a"*64
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.bind(review)

    def test_no_approval_or_unreviewed_source(self):
        for key, value in (("licenseApproved", True), ("productionApproved", True),
                           ("realInferenceVerified", True), ("additionalLicenseReviewPaths", ["Matrix.h"]),
                           ("knownBsdCompilerInputsAbsent", False)):
            review = copy.deepcopy(self.review)
            review[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.bind(review)
        for key, value in (("androidInferenceVerified", True), ("exactTokenMatch", False),
                           ("candidateOutputSha256", "a"*64)):
            pin = copy.deepcopy(self.pin)
            pin[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.bind(pin=pin)

    def test_modification_notice_is_exact_and_never_approval(self):
        changes=[{**item,"originalSha256":"a"*64} for item in self.review["candidateSourceChanges"]]
        native={"sourceRevision":self.pin["sourceRevision"],"librarySha256":self.pin["arm64LibrarySha256"],
                "confirmedHostComparison":self.pin,"candidateSourceChanges":changes,
                "derivedRegistration":{**self.review["derivedRegistration"],"originalPath":"source/backend/cpu/CPUOPRegister.cpp","originalSha256":"b"*64}}
        candidate={"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
                   "sourceWeightsSha256":"a"*64,"sourceVocabularySha256":"b"*64,"mnnRevision":self.pin["sourceRevision"],
                   "bankEvidence":{},"upstreamEvidence":[],"nativeBuildEvidence":{"mnn":native},
                   "files":[{"path":"libsoundworld_fermata_mnn.so","role":"mnn-arm64","sizeBytes":1,"sha256":self.pin["arm64LibrarySha256"]}],
                   "candidateVariant":"isolated-text-only-mnn","reviewStatus":"UNAPPROVED"}
        candidate["buildEvidenceSha256"]=build_evidence_fingerprint(candidate)
        notice=modification_notice(candidate)
        self.assertIn(b"not license approval",notice)
        for item in changes:
            self.assertIn(item["path"].encode(),notice)
        self.assertEqual(notice,modification_notice(candidate))
        candidate["reviewStatus"]="APPROVED"
        with self.assertRaises(ValueError):
            modification_notice(candidate)

    def test_original_notice_export_and_assembly_sources(self):
        # Synthetic bytes exercise the file handoff, never real approval.
        with TemporaryDirectory() as temp:
            root=Path(temp)
            for name in ("conversion","source","ndk","mnn","synth"):
                (root/name).mkdir()
            conversion=root/"conversion"/"mnn"
            conversion.mkdir()
            def put(path,content):
                path.write_bytes(content)
                return {"sha256":hashlib.sha256(content).hexdigest(),"sizeBytes":len(content)}
            shared=b"original shared license"
            upstream=put(root/"conversion"/"MNN_LICENSE",shared)
            mnn_notice=put(root/"source"/"LICENSE.txt",shared)
            ndk_notice=put(root/"ndk"/"NOTICE",b"original NDK notice")
            synth_notice=put(root/"synth"/"NDK_NOTICE",b"original NDK notice")
            sonivox=put(root/"synth"/"SONIVOX_LICENSE",b"original synth license")
            mnn_receipt=put(root/"mnn"/"receipt.json",b"mnn receipt")
            synth_receipt=put(root/"synth"/"receipt.json",b"synth receipt")
            link=put(root/"mnn"/"link.map",b"link evidence")
            candidate={"buildEvidenceSha256":"a"*64,"upstreamEvidence":[{"name":"MNN_LICENSE",**upstream}],
                "nativeBuildEvidence":{
                    "mnn":{"receiptSha256":mnn_receipt["sha256"],"notices":{
                        "MNN_LICENSE":{"sourcePath":"LICENSE.txt",**mnn_notice},
                        "NDK_NOTICE":{"sourcePath":"NOTICE",**ndk_notice}},
                        "linkEvidence":{"files":{"map":{"path":"link.map",**link}}}},
                    "sonivox":{"receiptSha256":synth_receipt["sha256"],"notices":{
                        "NDK_NOTICE":synth_notice,"SONIVOX_LICENSE":sonivox},"linkEvidence":{"files":{}}}}}
            output=root/"review-inputs"
            with patch("scripts.create_text_only_music_review.modification_notice",return_value=b"modification attribution"):
                index=export_text_only_review_inputs(candidate,conversion,root/"source",root/"ndk",root/"mnn",
                    root/"mnn"/"receipt.json",root/"synth",output)
                self.assertEqual(index["reviewStatus"],"UNAPPROVED")
                sources=text_only_notice_sources(candidate,output)
                self.assertEqual(len(sources),4)
                self.assertEqual(sources["licenses/MNN_LICENSE"].read_bytes(),shared)
                self.assertFalse((output/"manifest.json").exists())
                self.assertEqual((output/"evidence/mnn/link.map").read_bytes(),b"link evidence")
                sources["licenses/NDK_NOTICE"].write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError,"changed"):
                    text_only_notice_sources(candidate,output)
                (root/"synth"/"NDK_NOTICE").write_bytes(b"conflicting")
                with self.assertRaisesRegex(ValueError,"Conflicting"):
                    export_text_only_review_inputs(candidate,conversion,root/"source",root/"ndk",root/"mnn",
                        root/"mnn"/"receipt.json",root/"synth",root/"rejected")
                self.assertFalse((root/"rejected").exists())
