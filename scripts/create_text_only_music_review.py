"""Build a combined, unapproved inventory from the actual text-only candidate.

This module cannot approve a distribution. The assembler can reconstruct
this distinct inventory only after explicit independent variant clearance.
"""
import argparse
import hashlib
import json
import re
import shutil
import tempfile
from pathlib import Path

if __package__:
    from .create_music_review_candidate import _build_candidate_inventory, SONIVOX_REVISION
    from .prepare_fermata_mnn import read_json, verify_conversion_files
    from .collect_native_music_evidence import digest, verify_evidence, verify_source_declarations
    from .assemble_reviewed_music_bundle import build_evidence_fingerprint, TEXT_ONLY_VARIANT
else:
    from create_music_review_candidate import _build_candidate_inventory, SONIVOX_REVISION
    from prepare_fermata_mnn import read_json, verify_conversion_files
    from collect_native_music_evidence import digest, verify_evidence, verify_source_declarations
    from assemble_reviewed_music_bundle import build_evidence_fingerprint, TEXT_ONLY_VARIANT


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
    data["candidateVariant"] = TEXT_ONLY_VARIANT
    return data


def modification_notice(candidate):
    """Exact deterministic attribution of the four changed sources and derived registration.

    It is a description of changes, not a substitute for the original license,
    third-party notices, independent approval, or actual runtime evidence.
    """
    if (candidate.get("candidateVariant") != TEXT_ONLY_VARIANT
            or candidate.get("reviewStatus") != "UNAPPROVED"
            or candidate.get("buildEvidenceSha256") != build_evidence_fingerprint(candidate)):
        raise ValueError("Exact unapproved text-only candidate inventory required")
    pin = read_json(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json"))
    native = candidate["nativeBuildEvidence"]["mnn"]
    changes = native["candidateSourceChanges"]
    derived = native["derivedRegistration"]
    library = next((item for item in candidate["files"] if item["path"] == "libsoundworld_fermata_mnn.so"), {})
    if (native.get("sourceRevision") != pin["sourceRevision"]
            or native.get("librarySha256") != pin["arm64LibrarySha256"]
            or library.get("sha256") != pin["arm64LibrarySha256"]
            or native.get("confirmedHostComparison") != pin
            or len(changes) != 4 or {x["path"]:x["candidateSha256"] for x in changes} != pin["candidateSourceHashes"]
            or derived.get("candidateSha256") != pin["derivedRegistrationSha256"]
            or derived.get("removedImageRegistrationLines") != 2
            or not isinstance(derived.get("originalPath"), str)
            or not re.fullmatch(r"[A-Za-z0-9_./-]+", derived["originalPath"])):
        raise ValueError("Modification notice source identity differs from confirmed candidate")
    lines = ["MNN 3.6.1 - Sound World AR text-only modifications",
             "Upstream: https://github.com/alibaba/MNN/tree/" + pin["sourceRevision"],
             "Modified by the Sound World AR project to exclude image/CV code.",
             "Original license and third-party notices remain applicable.",
             "This notice describes modifications only; it is not license approval.",
             "ARM64 library SHA-256: " + pin["arm64LibrarySha256"], ""]
    for item in sorted([*changes, {"path": derived["originalPath"],
                                 "originalSha256": derived.get("originalSha256"),
                                 "candidateSha256": derived["candidateSha256"]}], key=lambda x:x["path"]):
        if not isinstance(item.get("originalSha256"), str) or not re.fullmatch(r"[a-f0-9]{64}",item["originalSha256"]):
            raise ValueError("Missing original modified source hash")
        lines.extend([item["path"], "  original SHA-256: "+item["originalSha256"],
                      "  modified SHA-256: "+item["candidateSha256"]])
    lines.append("Derived registration: exactly two image registration lines removed.")
    return ("\n".join(lines)+"\n").encode("utf-8")


def export_text_only_review_inputs(candidate, conversion, source, ndk, library_folder,
                                   receipt, synth_evidence, output):
    """Preserve actual original notices and linker receipts, never runtime binaries.
    Shared notices must be byte-identical. No license decisions are inferred.
    """
    attribution = modification_notice(candidate)
    if output.exists() or output.is_symlink() or "offline-music" in output.parts:
        raise ValueError("Review input directory must be new and non-runtime")
    records = {}
    with tempfile.TemporaryDirectory(prefix="text-only-review-", dir=output.parent) as temp:
        staging = Path(temp) / "review-inputs"
        staging.mkdir()
        def preserve(path, relative, expected):
            if path.is_symlink() or not path.is_file():
                raise ValueError("Missing original review input: " + relative)
            target = staging / relative
            if target.exists():
                if (target.stat().st_size != path.stat().st_size or digest(target) != digest(path)):
                    raise ValueError("Conflicting original review input: " + relative)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, target)
            item = {"path": relative, "sha256": digest(target), "sizeBytes": target.stat().st_size}
            if (item["sha256"] != expected["sha256"]
                    or ("sizeBytes" in expected and item["sizeBytes"] != expected["sizeBytes"])):
                raise ValueError("Original review input changed: " + relative)
            records[relative] = item

        def filename(value):
            if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9_.-]+",value) or value in (".",".."):
                raise ValueError("Invalid original review filename")
            return value

        for item in candidate["upstreamEvidence"]:
            name = filename(item["name"])
            preserve(conversion.parent / name, "licenses/" + name, item)
        for kind, folder, receipt_file in (
                ("mnn", library_folder, receipt),
                ("sonivox", synth_evidence, synth_evidence / "receipt.json")):
            ev = candidate["nativeBuildEvidence"][kind]
            preserve(receipt_file, "evidence/" + kind + "/receipt.json", {"sha256":ev["receiptSha256"]})
            for name,item in ev["notices"].items():
                name = filename(name)
                if kind == "mnn":
                    relative = Path(item["sourcePath"])
                    if relative.is_absolute() or ".." in relative.parts:
                        raise ValueError("Invalid original notice source")
                    root = ndk if name in ("NDK_NOTICE","NDK_TOOLCHAIN_NOTICE") else source
                    path = root / relative
                else:
                    path = folder / name
                preserve(path,"licenses/" + name,item)
            for item in ev["linkEvidence"]["files"].values():
                name = filename(item["path"])
                preserve(folder / name,"evidence/" + kind + "/" + name,item)
        notice = "licenses/MNN_TEXT_ONLY_MODIFICATIONS.txt"
        target = staging / notice
        if target.exists():
            raise ValueError("Modification attribution conflicts with original notice")
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(attribution)
        records[notice] = {"path":notice,"sha256":hashlib.sha256(attribution).hexdigest(),"sizeBytes":len(attribution)}
        (staging / "candidate-unapproved.json").write_text(json.dumps(candidate,indent=2,sort_keys=True)+"\n",encoding="utf-8")
        index = {"schemaVersion":1,"reviewStatus":"UNAPPROVED","candidateVariant":TEXT_ONLY_VARIANT,
                 "buildEvidenceSha256":candidate["buildEvidenceSha256"],
                 "files":[records[key] for key in sorted(records)]}
        (staging / "review-input-index.json").write_text(json.dumps(index,indent=2,sort_keys=True)+"\n",encoding="utf-8")
        staging.rename(output)
    return index


def main():
    parser = argparse.ArgumentParser(description="Export unapproved text-only MNN modification attribution")
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--notice-output", type=Path, required=True)
    args = parser.parse_args()
    data = modification_notice(read_json(args.candidate))
    with args.notice_output.open("xb") as stream:
        stream.write(data)
    print("Exported modification attribution only; independent clearance is still required.")


if __name__ == "__main__":
    main()
