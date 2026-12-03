"""Non-release evidence for the isolated text-only ARM64 candidate.
Never grants a license or writes an accepted music-bundle manifest.
"""
import argparse
import json
import shlex
import subprocess
from pathlib import Path

from scripts.collect_native_music_evidence import (
    compiled_inputs, digest, link_evidence, MNN_BSD_REVIEW_PATHS,
    ndk_evidence, REQUIRED, NDK_REQUIRED, additional_review_paths,
    require_pinned_rapidjson_inventory, require_pinned_remaining_native_inventory,
    require_pinned_ndk_inventory, source_declarations,
)

from scripts.fermata_text_only_source import REVISION, verify, git


def remaining_header_users(source, build, flagged):
    """Identify actual translation units, not speculative include paths."""
    source, build = source.resolve(), build.resolve()
    users = {path: [] for path in flagged}
    wanted = {str((source / path).resolve()): path for path in flagged}
    if not wanted:
        return users
    for dep in sorted(build.rglob("*.o.d")):
        body = dep.read_text(encoding="utf-8").replace("\\\n", " ")
        if ":" not in body:
            raise ValueError("Invalid native dependency file")
        entries = shlex.split(body.split(":", 1)[1], comments=False, posix=True)
        # All NDK CMake dependency paths for upstream files are absolute.
        found = {wanted[str(Path(entry).resolve())] for entry in entries
                 if Path(entry).is_absolute() and str(Path(entry).resolve()) in wanted}
        for path in sorted(found):
            users[path].append(dep.relative_to(build).as_posix())
    if any(not rows for rows in users.values()):
        raise ValueError("Cannot identify actual users of known BSD inputs")
    return users


def report(source, build, library):
    actual = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    if actual != REVISION:
        raise ValueError("Wrong MNN candidate revision")
    changes = verify(source)
    inputs = compiled_inputs(source, build)
    linked = link_evidence(library.parent)
    flagged = sorted(set(inputs) & MNN_BSD_REVIEW_PATHS)
    names = ("Matrix_CV.cpp.o", "CPUImageProcess.cpp.o",
             "ImageProcessUtils.cpp.o", "ImageProcess.cpp.o", "ImageProcessFunction.cpp.o")
    contributing = [name for name in linked["contributingArchiveMembers"]
                    if any(x in name for x in names)]
    extracted = [name for name in linked["extractedArchiveMembers"]
                 if any(x in name for x in names)]
    return {
        "scope": "isolated-text-only-arm64-candidate",
        "sourceRevision": actual,
        "candidateSourceChanges": changes,
        "librarySha256": digest(library),
        "libraryBytes": library.stat().st_size,
        "compiledInputCount": len(inputs),
        "remainingBsdCompilerInputs": flagged,
        "remainingBsdTranslationUnits": remaining_header_users(source, build, flagged),
        "cvContributingMembers": contributing,
        "cvExtractedMembers": extracted,
        "linkEvidence": linked["files"],
        "cvArchiveExclusionObserved": not contributing and not extracted,
        "knownBsdCompilerInputsAbsent": not flagged,
        "productionApproved": False,
        "licenseApproved": False,
        "realInferenceVerified": False,
    }


def review_inventory(source, build, library, ndk, result):
    """Distinct unapproved candidate inventory, never a production receipt.

    Reuse exact pinned third-party/NDK gates. Record all actual upstream
    bytes and generated registration source; a modified checkout cannot
    masquerade as the existing ordinary native evidence format.
    """
    if not result["cvArchiveExclusionObserved"] or not result["knownBsdCompilerInputsAbsent"]:
        raise ValueError("Candidate exclusion must pass before distribution review")
    changes = verify(source)
    if changes != result["candidateSourceChanges"] or digest(library) != result["librarySha256"]:
        raise ValueError("Candidate changed after exclusion evidence")
    paths = compiled_inputs(source, build)
    inventory = [{"path": path, "sha256": digest(source / path)} for path in paths]
    if len(inventory) != result["compiledInputCount"] or set(paths) & MNN_BSD_REVIEW_PATHS:
        raise ValueError("Candidate compiler inventory changed")
    require_pinned_rapidjson_inventory("mnn", REVISION, inventory)
    require_pinned_remaining_native_inventory("mnn", REVISION, inventory)
    flagged = additional_review_paths("mnn", paths)
    if flagged:
        raise ValueError("Additional unreviewed compiler inputs: " + ", ".join(flagged))
    generated = build / "CPUOPRegister-text-only.cpp"
    original_path = "source/backend/cpu/CPUOPRegister.cpp"
    original = git(source, "show", "HEAD:" + original_path)
    if not generated.is_file() or generated.is_symlink():
        raise ValueError("Missing derived registration source")
    # Match the exact two removed declarations/calls, preserving all
    # remaining bytes and upstream attribution.
    import re
    import hashlib
    pattern = rb"(?m)^[ \t]*(?:extern void )?___CPUImageProcessCreator__OpType_ImageProcess__\(\);\n"
    expected, count = re.subn(pattern, b"", original)
    if count != 2 or generated.read_bytes() != expected:
        raise ValueError("Unexpected derived registration source")
    # Confirm that CMake actually compiled the derived file rather than
    # merely writing it beside an unrelated build.
    deps = list(build.rglob("CPUOPRegister-text-only.cpp.o.d"))
    if len(deps) != 1:
        raise ValueError("Missing derived registration compilation")
    dependency_text = deps[0].read_text(encoding="utf-8")
    if str(generated.resolve()) not in dependency_text:
        raise ValueError("Derived registration dependency mismatch")
    linked = link_evidence(library.parent)
    if linked["files"] != result["linkEvidence"]:
        raise ValueError("Candidate linker evidence changed")
    toolchain = ndk_evidence(ndk, linked)
    required = {**REQUIRED["mnn"], **NDK_REQUIRED}
    if (source / "NOTICE").is_file():
        required["MNN_NOTICE"] = "NOTICE"
    notices = {}
    for name, relative in sorted(required.items()):
        path = (ndk if name in NDK_REQUIRED else source) / relative
        limit = 16 * 1024 * 1024 if name in NDK_REQUIRED else 500000
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
            raise ValueError("Missing original license material: " + relative)
        notices[name] = {"sourcePath": relative, "sha256": digest(path), "sizeBytes": path.stat().st_size}
    require_pinned_ndk_inventory("mnn", REVISION, toolchain, notices)
    return {
        "schemaVersion": 1,
        "scope": "modified-text-only-candidate-review-not-production-receipt",
        "reviewStatus": "UNAPPROVED",
        "sourceRevision": REVISION,
        "librarySha256": result["librarySha256"],
        "candidateSourceChanges": changes,
        "derivedRegistration": {
            "originalPath": original_path,
            "originalSha256": hashlib.sha256(original).hexdigest(),
            "candidateSha256": digest(generated),
            "removedImageRegistrationLines": count,
        },
        "compiledInputs": inventory,
        "sourceDeclarations": source_declarations(source, inventory),
        "notices": notices,
        "ndkEvidence": toolchain,
        "linkEvidence": linked,
        "additionalLicenseReviewPaths": flagged,
        "knownBsdCompilerInputsAbsent": True,
        "productionApproved": False,
        "licenseApproved": False,
        "realInferenceVerified": False,
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--source", type=Path, required=True)
    p.add_argument("--build", type=Path, required=True)
    p.add_argument("--library", type=Path, required=True)
    p.add_argument("--ndk", type=Path)
    p.add_argument("--review-output", type=Path)
    for name in ("conversion", "synth", "bank", "synth-evidence", "combined-output", "review-inputs"):
        p.add_argument("--" + name, type=Path)
    args = p.parse_args()
    if bool(args.ndk) != bool(args.review_output):
        p.error("--ndk and --review-output must be supplied together")
    combined = (args.conversion, args.synth, args.bank, args.synth_evidence, args.combined_output)
    if any(combined) and (not all(combined) or not args.review_output):
        p.error("Combined review requires all five inputs and --review-output")
    if args.review_inputs and not all(combined):
        p.error("Review input export requires complete combined inventory")
    if args.combined_output and (args.combined_output.name == "manifest.json"
            or "offline-music" in args.combined_output.parts):
        p.error("Unapproved combined review is not a runtime manifest")
    result = report(args.source, args.build, args.library)
    print(json.dumps(result, indent=2, sort_keys=True))
    if not result["cvArchiveExclusionObserved"]:
        raise SystemExit("CV archive inclusion remains; candidate not accepted")
    if not result["knownBsdCompilerInputsAbsent"]:
        raise SystemExit("Known BSD compiler inputs remain; candidate not accepted")
    if args.review_output:
        inventory = review_inventory(args.source, args.build, args.library, args.ndk, result)
        with args.review_output.open("x", encoding="utf-8") as stream:
            json.dump(inventory, stream, indent=2, sort_keys=True)
            stream.write("\n")
        print("UNAPPROVED candidate review inventory SHA256:", digest(args.review_output))
        if args.combined_output:
            from scripts.create_text_only_music_review import build_text_only_review, export_text_only_review_inputs
            combined_review = build_text_only_review(
                args.conversion, args.library, args.synth, args.bank,
                args.synth_evidence, args.review_output)
            with args.combined_output.open("x", encoding="utf-8") as stream:
                json.dump(combined_review, stream, indent=2, sort_keys=True)
                stream.write("\n")
            print("UNAPPROVED combined review inventory SHA256:", digest(args.combined_output))
            if args.review_inputs:
                index=export_text_only_review_inputs(combined_review,args.conversion,args.source,args.ndk,
                    args.library.parent,args.review_output,args.synth_evidence,args.review_inputs)
                print("UNAPPROVED exact review input index:", json.dumps(index,sort_keys=True))


if __name__ == "__main__":
    main()
