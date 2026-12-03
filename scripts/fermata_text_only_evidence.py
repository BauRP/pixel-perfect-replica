"""Non-release evidence for the isolated text-only ARM64 candidate.
Never grants a license or writes an accepted music-bundle manifest.
"""
import argparse
import json
import subprocess
from pathlib import Path

from scripts.collect_native_music_evidence import (
    compiled_inputs, digest, link_evidence, MNN_BSD_REVIEW_PATHS,
)

REVISION = "d407447ed56c4121a11ccbd266dc184ca1ead0c2"


def report(source, build, library):
    actual = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    if actual != REVISION:
        raise ValueError("Wrong MNN candidate revision")
    if subprocess.check_output(
            ["git", "-C", str(source), "status", "--porcelain",
             "--untracked-files=no"], text=True).strip():
        raise ValueError("Upstream source modified")
    inputs = compiled_inputs(source, build)
    linked = link_evidence(library.parent)
    flagged = sorted(set(inputs) & MNN_BSD_REVIEW_PATHS)
    names = ("Matrix_CV.cpp.o", "CPUImageProcess.cpp.o",
             "ImageProcessUtils.cpp.o", "ImageProcess.cpp.o")
    contributing = [name for name in linked["contributingArchiveMembers"]
                    if any(x in name for x in names)]
    extracted = [name for name in linked["extractedArchiveMembers"]
                 if any(x in name for x in names)]
    return {
        "scope": "isolated-text-only-arm64-candidate",
        "sourceRevision": actual,
        "librarySha256": digest(library),
        "libraryBytes": library.stat().st_size,
        "compiledInputCount": len(inputs),
        "remainingBsdCompilerInputs": flagged,
        "cvContributingMembers": contributing,
        "cvExtractedMembers": extracted,
        "linkEvidence": linked["files"],
        "cvArchiveExclusionObserved": not contributing and not extracted,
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


if __name__ == "__main__":
    main()
