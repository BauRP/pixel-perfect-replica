#!/usr/bin/env python3
"""Build one private full music APK from exact independently reviewed inputs.

Linux build host, fresh checkout, explicitly supplied original conversion and
native compiler evidence. Reuses the existing gates; never generates approvals,
downloads model weights, publishes the result or installs an APK on a device.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from scripts.assemble_reviewed_music_bundle import TEXT_ONLY_VARIANT, PRIVATE_TEST_MANIFEST
from scripts.configure_android_release_version import validate_version
from scripts.prepare_local_reviewed_aab import ROOT, prepare, require_review


def run(args, root, *, capture=False):
    return subprocess.run(args,cwd=root,check=True,text=True,
                          capture_output=capture)


def clean_source(root):
    # The review and large native inputs can be private untracked files. Do
    # not allow edited tracked program code to inherit a committed identity.
    actual=run(["git","rev-parse","--show-toplevel"],root,capture=True).stdout.strip()
    if Path(actual).resolve()!=root:
        raise ValueError("Expected a dedicated source checkout root")
    run(["git","diff","--quiet","HEAD","--"],root)
    source=run(["git","rev-parse","HEAD"],root,capture=True).stdout.strip()
    if not re.fullmatch(r"[0-9a-f]{40}",source):
        raise ValueError("Missing exact checked-out source commit")
    return source


def original_path(path, *, directory=False):
    if path is None or path.is_symlink() or not (path.is_dir() if directory else path.is_file()):
        raise ValueError("Missing exact original build evidence: "+str(path))
    return path.resolve()


def build(args, *, root=ROOT):
    root=root.resolve()
    if sys.platform!="linux":
        raise ValueError("Use the existing Linux reviewed Android build host")
    if not __debug__:
        raise ValueError("Python assertions must remain enabled")
    validate_version(args.version_code,args.version_name)
    output=args.output_dir
    if output.exists() or output.is_symlink() or not output.parent.is_dir():
        raise ValueError("Output must be a new private directory")
    output=output.resolve()
    if output.is_relative_to(root):
        raise ValueError("Private APK output must be outside checkout")
    for name in ("offline-music","android","dist-android"):
        existing=root/name
        if existing.exists() or existing.is_symlink():
            raise ValueError("Use a fresh checkout, existing generated path: "+name)
    tools=original_path(args.build_tools,directory=True)
    if tools.name!="36.0.0" or any(not (tools/name).is_file() for name in ("apksigner","zipalign")):
        raise ValueError("Pinned Android build-tools 36.0.0 required")
    private_test=getattr(args,"private_test",False)
    if private_test:
        if not args.text_only_receipt or not args.text_only_review_inputs:
            raise ValueError("Private test requires actual text-only native and notice evidence")
        review_dir=root/"offline-music-review"
        if review_dir.exists() or review_dir.is_symlink():
            raise ValueError("Use a fresh checkout without an existing review directory")
        raw=PRIVATE_TEST_MANIFEST.read_bytes()
        if hashlib.sha256(raw).hexdigest()!=args.review_sha256:
            raise ValueError("Private test manifest differs from selected bytes")
        if clean_source(root)!=args.source_commit:
            raise ValueError("Checkout does not match selected source commit")
        review_dir.mkdir(mode=0o700)
        (review_dir/"manifest.json").write_bytes(raw)
    # Explicit private test is separate from the default public-review gate.
    review=require_review(root,private_test=True) if private_test else require_review(root)
    review_hash=hashlib.sha256(review).hexdigest()
    if args.review_sha256!=review_hash:
        raise ValueError("Independent review is not the explicitly selected manifest")
    variant=json.loads(review).get("candidateVariant")
    if variant not in (None,TEXT_ONLY_VARIANT):
        raise ValueError("Unknown reviewed MNN variant")
    if bool(args.mnn_evidence)==bool(args.text_only_receipt):
        raise ValueError("Exactly one native evidence variant required")
    if (variant==TEXT_ONLY_VARIANT)!=bool(args.text_only_receipt):
        raise ValueError("Native inputs differ from reviewed MNN variant")
    if args.text_only_review_inputs is not None and not args.text_only_receipt:
        raise ValueError("Text-only notice inputs require text-only evidence")
    argv=[sys.executable,"-m","scripts.assemble_reviewed_music_bundle",
          "--review",str(root/"offline-music-review/manifest.json")]
    if private_test:
        argv.append("--private-test")
    for name,directory in (("conversion",True),("mnn",False),("synth",False),
                           ("bank_evidence",False),("synth_evidence",True),
                           ("mnn_evidence",True),("text_only_receipt",False),
                           ("text_only_review_inputs",True)):
        value=getattr(args,name)
        if value is not None:
            argv.extend(("--"+name.replace("_","-"),str(original_path(value,directory=directory))))
        elif name in ("conversion","mnn","synth","bank_evidence","synth_evidence"):
            raise ValueError("Missing required original evidence: "+name)
    source=clean_source(root)
    if source!=args.source_commit:
        raise ValueError("Checkout does not match selected source commit")

    def unchanged(*, assembled=False):
        if (require_review(root,private_test=True) if private_test else require_review(root))!=review:
            raise ValueError("Selected independent review changed during build")
        if clean_source(root)!=source:
            raise ValueError("Checked-out source changed during build")
        if assembled:
            manifest=root/"offline-music/manifest.json"
            if manifest.is_symlink() or not manifest.is_file() or manifest.read_bytes()!=review:
                raise ValueError("Assembled bundle differs from exact selected review")

    # The existing assembler validates the real build fingerprint, binary
    # hashes, license notices and final copied bytes. No fallback variant.
    run(argv,root)
    unchanged(assembled=True)
    if private_test:
        run(["env","SOUNDWORLD_PRIVATE_MUSIC_TEST=1","bash","scripts/prepare_local_reviewed_host.sh"],root)
    else:
        run(["bash","scripts/prepare_local_reviewed_host.sh"],root)
    unchanged(assembled=True)
    extra={"private_test":True} if private_test else {}
    result=prepare(root,output,tools,args.version_code,args.version_name,
                   apk_only=True,expected_review_sha256=review_hash,source_commit=source,**extra)
    return result


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for flag in ("conversion","mnn","synth","bank-evidence","synth-evidence","output-dir","build-tools"):
        p.add_argument("--"+flag,type=Path,required=True)
    group=p.add_mutually_exclusive_group(required=True)
    group.add_argument("--mnn-evidence",type=Path)
    group.add_argument("--text-only-receipt",type=Path)
    p.add_argument("--text-only-review-inputs",type=Path)
    p.add_argument("--private-test",action="store_true",help="Owner-authorized exact private APK; no public distribution")
    for flag in ("source-commit","review-sha256","version-code","version-name"):
        p.add_argument("--"+flag,required=True)
    args=p.parse_args()
    print(json.dumps(build(args),indent=2))


if __name__=="__main__":
    main()
