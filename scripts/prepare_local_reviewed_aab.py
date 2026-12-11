#!/usr/bin/env python3
"""Build and retain an unsigned reviewed AAB or a private reviewed debug APK.

Run as a module from the checkout. No download, signing, publication or approval.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from scripts.gradle_central_fallback import run_gradle

from scripts.assemble_reviewed_music_bundle import (
    digest, preflight, require_music_license_clearance, PRIVATE_TEST_MANIFEST,
    require_candidate_variant_clearance, require_reviewed_velocity_calibration,
)
from scripts.configure_android_release_version import configure, validate_version
from scripts.verify_android_apk import verify as verify_apk_inventory
from scripts.verify_compiled_android_manifest import verify_apk as verify_apk_manifest
from scripts.verify_diagnostic_aab import verify as verify_bundle, verify_matching_offline_assets
from scripts.aab_manifest import verify_aab_version

ROOT = Path(__file__).resolve().parent.parent


def require_review(root, *, private_test=False):
    review = root / "offline-music-review/manifest.json"
    if review.is_symlink() or not review.is_file():
        raise ValueError("Independent reviewed music manifest is required")
    raw = review.read_bytes()
    data = json.loads(raw.decode("utf-8"))
    preflight(data,private_test=private_test)
    if not private_test:
        policy = require_music_license_clearance()
        require_candidate_variant_clearance(data, policy)
    require_reviewed_velocity_calibration(data)
    return raw


def require_packaged_review(path, name, expected):
    with zipfile.ZipFile(path) as archive:
        entries = [entry for entry in archive.infolist() if entry.filename == name]
        if (len(entries) != 1 or entries[0].file_size != len(expected)
                or archive.read(entries[0]) != expected):
            raise ValueError('Packaged music manifest differs from selected independent review')


def require_selected_apk_review(apk, root, expected_sha256, *, private_test=False):
    """Bind the APK to its exact admission scope; public review remains the default."""
    if private_test:
        raw = PRIVATE_TEST_MANIFEST.read_bytes()
        data = json.loads(raw.decode("utf-8"))
        preflight(data, private_test=True)
        require_reviewed_velocity_calibration(data)
    else:
        raw = require_review(root)
    if hashlib.sha256(raw).hexdigest() != expected_sha256:
        raise ValueError("Selected independent review changed after preflight")
    require_packaged_review(apk, "assets/offline-music/manifest.json", raw)
    return {"reviewManifestSha256": expected_sha256, "apkSha256": digest(apk),
            "apkBytes": apk.stat().st_size}


def prepare(root, output, build_tools, version_code, version_name, *, apk_only=False,
            expected_review_sha256=None, source_commit=None, private_test=False):
    if not __debug__:
        raise ValueError("Do not disable Python assertions during release verification")
    expected = validate_version(version_code, version_name)
    root = root.resolve()
    if output.is_symlink() or output.exists():
        raise ValueError("Output must be a new private directory")
    output = output.resolve()
    if output.is_relative_to(root) or not output.parent.is_dir():
        raise ValueError("Output must be outside the checkout in an existing local directory")
    if private_test and not apk_only:
        raise ValueError("Private music test cannot build an AAB")
    review_bytes = require_review(root,private_test=True) if private_test else require_review(root)
    review_sha256 = hashlib.sha256(review_bytes).hexdigest()
    if expected_review_sha256 is not None and review_sha256 != expected_review_sha256:
        raise ValueError("Selected independent review changed before local build")
    if source_commit is not None:
        import re
        if not isinstance(source_commit, str) or not re.fullmatch(r"[0-9a-f]{40}", source_commit):
            raise ValueError("Invalid exact source commit")
    android = root / "android"
    wrapper = android / ("gradlew.bat" if os.name == "nt" else "gradlew")
    if not wrapper.is_file() or not (android / "app/build.gradle").is_file():
        raise ValueError("Prepare the reviewed Android host before building")
    apksigner = build_tools / ("apksigner.bat" if os.name == "nt" else "apksigner")
    zipalign = build_tools / ("zipalign.exe" if os.name == "nt" else "zipalign")
    if not apksigner.is_file() or not zipalign.is_file():
        raise ValueError("Android SDK build-tools 36.0.0 are required")
    if build_tools.name != "36.0.0":
        raise ValueError("Use the pinned Android SDK build-tools 36.0.0")
    configure(android / "app/build.gradle", version_code, version_name)
    command = (["cmd.exe", "/d", "/c", "gradlew.bat"] if os.name == "nt"
               else ["bash", "./gradlew"])
    tasks = ["clean", "assembleDebug"]
    if not apk_only:
        tasks.append("bundleRelease")
    run_gradle(command + tasks + ["--no-daemon", "--no-parallel"], cwd=android)
    apk = android / "app/build/outputs/apk/debug/app-debug.apk"
    aab = android / "app/build/outputs/bundle/release/app-release.aab"
    # Use the exact private copies throughout verification and local delivery.
    with tempfile.TemporaryDirectory(prefix="soundworld-reviewed-", dir=output.parent) as temp:
        staged_apk = Path(temp) / ("soundworld-private-music-test.apk" if private_test else ("soundworld-reviewed-debug.apk" if apk_only else "matching.apk"))
        staged_aab = Path(temp) / "soundworld-unsigned.aab"
        shutil.copyfile(apk, staged_apk)
        if not apk_only:
            shutil.copyfile(aab, staged_aab)
        require_packaged_review(staged_apk, "assets/offline-music/manifest.json", review_bytes)
        if not apk_only:
            require_packaged_review(staged_aab, "base/assets/offline-music/manifest.json", review_bytes)
        if private_test:
            verify_apk_inventory(staged_apk,require_music=True,private_test=True)
        else:
            verify_apk_inventory(staged_apk,require_music=True)
        verify_apk_manifest(staged_apk, expected)
        subprocess.run([str(apksigner.resolve()), "verify", "--min-sdk-version", "31", "--verbose", str(staged_apk)], check=True)
        subprocess.run([str(zipalign.resolve()), "-c", "-P", "16", "-v", "4", str(staged_apk)], check=True)
        if apk_only:
            # Debug installation package; this is not a playback receipt.
            deliverable = staged_apk
            receipt = {
                "schemaVersion": 1, "package": "kz.soundworld.ar",
                "versionCode": expected[0], "versionName": expected[1],
                "reviewManifestSha256": hashlib.sha256(review_bytes).hexdigest(),
                "apkSha256": digest(staged_apk),
                "apkBytes": staged_apk.stat().st_size,
                "apkSignatureVerified": True,
                "productionSigned": False, "playbackVerified": False,
                "published": False,
            }
        else:
            deliverable = staged_aab
            verify_bundle(staged_aab, require_music=True)
            verify_aab_version(staged_aab, expected)
            verify_matching_offline_assets(staged_apk, staged_aab)
            receipt = {
                "schemaVersion": 1, "package": "kz.soundworld.ar",
                "versionCode": expected[0], "versionName": expected[1],
                "reviewManifestSha256": hashlib.sha256(review_bytes).hexdigest(),
                "aabSha256": digest(staged_aab), "matchingApkSha256": digest(staged_apk),
                "aabBytes": staged_aab.stat().st_size,
                "signed": False, "published": False,
            }
        if private_test:
            receipt.update(reviewScope="owner-authorized-private-test",independentReviewVerified=False,publicDistributionApproved=False)
        if expected_review_sha256 is not None and (require_review(root,private_test=True) if private_test else require_review(root)) != review_bytes:
            raise ValueError("Selected independent review changed before private handoff")
        if source_commit is not None:
            receipt["sourceCommit"] = source_commit
        # Exclusive creation: do not overwrite any user's existing directory.
        output.mkdir(mode=0o700)
        try:
            os.replace(deliverable, output / deliverable.name)
            with (output / "verification.json").open("x", encoding="utf-8") as stream:
                json.dump(receipt, stream, indent=2)
                stream.write("\n")
        except BaseException:
            (output / deliverable.name).unlink(missing_ok=True)
            (output / "verification.json").unlink(missing_ok=True)
            output.rmdir()
            raise
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--build-tools", required=True, type=Path)
    parser.add_argument("--version-code", required=True)
    parser.add_argument("--version-name", required=True)
    parser.add_argument("--apk-only", action="store_true",
                        help="Retain a verified reviewed debug APK privately; no AAB or publication")
    args = parser.parse_args()
    receipt = prepare(ROOT, args.output_dir, args.build_tools, args.version_code, args.version_name,
                      apk_only=args.apk_only)
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
