import copy
from pathlib import Path
from unittest import TestCase
from scripts.create_text_only_music_review import bind_confirmed_evidence, modification_notice
from scripts.assemble_reviewed_music_bundle import build_evidence_fingerprint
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
