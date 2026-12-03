"""Build a combined, unapproved inventory from the actual text-only candidate.

This module is not imported by the production assembler. The original
assembler still requires its own ordinary native evidence and license gate.
"""
import json
from pathlib import Path

from scripts.create_music_review_candidate import (
    _build_candidate_inventory, SONIVOX_REVISION,
)
from scripts.prepare_fermata_mnn import read_json, verify_conversion_files
from scripts.collect_native_music_evidence import (
    digest, verify_evidence, verify_source_declarations,
)


def bind_confirmed_evidence(review, confirmed, library_sha, conversion_sha):
    """Tie the previously observed host result to the same source variant
    and the actual ARM64 binary/model. Never infer Android equivalence.
    """
    if (confirmed.get("scope") != "confirmed-host-comparison-and-arm64-exclusion-not-release-approval"
            or confirmed.get("exactTokenMatch") is not True
            or confirmed.get("knownBsdCompilerInputsAbsent") is not True
            or confirmed.get("cases") != 4 or confirmed.get("generatedIds") != 192
            or confirmed.get("outputSha256") != confirmed.get("candidateOutputSha256")
            or confirmed.get("arm64LibrarySha256") != library_sha
            or confirmed.get("conversionSha256") != conversion_sha
            or confirmed.get("sourceRevision") != review.get("sourceRevision")
            or any(confirmed.get(key) is not False for key in
                   ("androidInferenceVerified", "licenseApproved", "productionApproved"))):
        raise ValueError("Actual runtime/model differs from confirmed diagnostic scope")
    if (review.get("scope") != "modified-text-only-candidate-review-not-production-receipt"
            or review.get("reviewStatus") != "UNAPPROVED"
            or review.get("librarySha256") != library_sha
            or review.get("knownBsdCompilerInputsAbsent") is not True
            or review.get("additionalLicenseReviewPaths") != []
            or any(review.get(key) is not False for key in
                   ("realInferenceVerified", "licenseApproved", "productionApproved"))):
        raise ValueError("Expected unapproved text-only ARM64 inventory")
    changes = review["candidateSourceChanges"]
    actual = {item["path"]: item["candidateSha256"] for item in changes}
    if (len(changes) != 4 or len(actual) != 4
            or actual != confirmed["candidateSourceHashes"]
            or review["derivedRegistration"]["candidateSha256"] != confirmed["derivedRegistrationSha256"]
            or review["derivedRegistration"]["removedImageRegistrationLines"] != 2):
        raise ValueError("Text-only source transformations differ from confirmed candidate")


def build_text_only_review(conversion, mnn, synth, bank, synth_evidence,
                           receipt_path):
    # The caller generates this inventory in the same build process using
    # review_inventory(), not from user-supplied license declarations.
    review = read_json(receipt_path)
    confirmed = read_json(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json"))
    metadata_path = conversion.parent / "conversion.json"
    metadata = read_json(metadata_path)
    verify_conversion_files(conversion, metadata)
    bind_confirmed_evidence(review, confirmed, digest(mnn), digest(metadata_path))
    if metadata.get("mnnRevision") != review["sourceRevision"]:
        raise ValueError("Conversion and candidate source revision differ")
    inputs = review["compiledInputs"]
    summary = verify_source_declarations(review["sourceDeclarations"], inputs)
    native = {
        "mnn": {
            "scope": review["scope"],
            "sourceRevision": review["sourceRevision"],
            "librarySha256": review["librarySha256"],
            "receiptSha256": digest(receipt_path),
            "compiledInputCount": len(inputs),
            "sourceDeclarationSummary": summary,
            "additionalLicenseReviewPaths": [],
            "additionalLicenseReviewInputs": [],
            "notices": review["notices"],
            "linkEvidence": review["linkEvidence"],
            "ndkEvidence": review["ndkEvidence"],
            "candidateSourceChanges": review["candidateSourceChanges"],
            "derivedRegistration": review["derivedRegistration"],
            "confirmedHostComparison": confirmed,
        },
        "sonivox": verify_evidence("sonivox", synth_evidence, synth, SONIVOX_REVISION),
    }
    # This exact native evidence (including the host scope and modified
    # source identity) becomes part of the existing build fingerprint.
    data = _build_candidate_inventory(conversion, mnn, synth, bank, metadata, native)
    data["candidateVariant"] = "isolated-text-only-mnn"
    return data
