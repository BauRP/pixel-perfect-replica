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
)

from scripts.fermata_text_only_source import REVISION, verify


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


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--source", type=Path, required=True)
    p.add_argument("--build", type=Path, required=True)
    p.add_argument("--library", type=Path, required=True)
    args = p.parse_args()
    result = report(args.source, args.build, args.library)
    print(json.dumps(result, indent=2, sort_keys=True))
    if not result["cvArchiveExclusionObserved"]:
        raise SystemExit("CV archive inclusion remains; candidate not accepted")
    if not result["knownBsdCompilerInputsAbsent"]:
        raise SystemExit("Known BSD compiler inputs remain; candidate not accepted")


if __name__ == "__main__":
    main()
