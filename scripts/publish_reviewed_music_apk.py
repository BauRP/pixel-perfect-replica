#!/usr/bin/env python3
"""Explicit local release of one independently cleared, tested music debug APK.

Never called by diagnostic CI. No review, permission or playback proof is
generated here. The independently supplied release authorization must bind the
actual external Android test evidence and exact bytes. JSON checks establish
binding, not authenticity of a person's authorization or actual device tests.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from scripts.prepare_local_reviewed_aab import require_selected_apk_review
from scripts.configure_android_release_version import validate_version
from scripts.verify_android_apk import verify as verify_apk_inventory
from scripts.verify_compiled_android_manifest import verify_apk as verify_apk_manifest
from scripts.assemble_reviewed_music_bundle import digest

ROOT = Path(__file__).resolve().parent.parent
REPO = "BauRP/pixel-perfect-replica"
APK_NAME = "soundworld-reviewed-debug.apk"


def read_small_json(path):
    if path.is_symlink() or not path.is_file() or not 1 <= path.stat().st_size <= 65536:
        raise ValueError("Missing or invalid independent release evidence")
    raw = path.read_bytes()
    if not 1 <= len(raw) <= 65536:
        raise ValueError("Invalid independent evidence size")
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise ValueError("Expected independent evidence object")
    return value, hashlib.sha256(raw).hexdigest()


def hex_digest(value, size=64):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{" + str(size) + "}", value) is not None


def require_release_authorization(authorization, playback, playback_hash, package, source):
    for key in ("apkSha256", "reviewManifestSha256"):
        if not hex_digest(package.get(key)):
            raise ValueError("Invalid verified APK digest")
    if not hex_digest(source, 40) or not hex_digest(playback_hash):
        raise ValueError("Invalid source or playback evidence digest")
    binding = {key: package[key] for key in ("apkSha256", "apkBytes", "reviewManifestSha256")}
    binding["sourceCommit"] = source
    if (type(binding["apkBytes"]) is not int or binding["apkBytes"] <= 0
        or any(authorization.get(k) != v or type(authorization.get(k)) is not type(v)
               for k, v in binding.items())
        or authorization.get("schemaVersion") != 1
        or authorization.get("allowPublicRelease") is not True
        or authorization.get("androidPlaybackEvidenceSha256") != playback_hash
        or not isinstance(authorization.get("authorizedBy"), str)
        or not authorization["authorizedBy"].strip()):
        raise ValueError("Independent explicit release authorization must match exact APK and playback evidence")
    seconds = playback.get("durationSeconds")
    if (any(playback.get(k) != v or type(playback.get(k)) is not type(v) for k,v in binding.items())
        or playback.get("schemaVersion") != 1
        or playback.get("androidInferenceVerified") is not True
        or playback.get("freshGenerationVerified") is not True
        or playback.get("playbackVerified") is not True
        or playback.get("deviceAbi") != "arm64-v8a"
        or type(seconds) not in (int,float) or not 60 <= seconds <= 3600
        or not hex_digest(playback.get("pcmSha256"))):
        raise ValueError("Independent fresh Android playback evidence required; host PCM is insufficient")


def checked_command(args, **kwargs):
    return subprocess.run(args, check=True, timeout=kwargs.pop("timeout", 180), **kwargs)


def gh_json(*args):
    result = checked_command(["gh", "api", *args], capture_output=True, text=True)
    return json.loads(result.stdout)


def verify_release(release, release_id, tag, source, files, *, draft):
    if (release.get("id") != release_id or release.get("tag_name") != tag
        or release.get("target_commitish") != source or release.get("draft") is not draft
        or release.get("prerelease") is not True):
        raise ValueError("GitHub did not confirm the expected reviewed release state")
    assets = release.get("assets")
    if not isinstance(assets, list) or len(assets) != len(files):
        raise ValueError("Incomplete reviewed release assets")
    by_name = {item.get("name"): item for item in assets}
    if set(by_name) != {path.name for path in files}:
        raise ValueError("Unexpected or duplicate reviewed assets")
    for path in files:
        asset = by_name[path.name]
        url = f"https://github.com/{REPO}/releases/download/{tag}/{path.name}"
        if (asset.get("state") != "uploaded" or asset.get("size") != path.stat().st_size
            or asset.get("digest") != "sha256:" + digest(path)
            or asset.get("browser_download_url") != url):
            raise ValueError("GitHub did not confirm exact uploaded bytes: " + path.name)
    return by_name[APK_NAME]["browser_download_url"]


def publish(apk, build_tools, authorization_path, playback_path, source, version_code, version_name,
            *, root=ROOT):
    expected_version = validate_version(version_code, version_name)
    if not hex_digest(source, 40):
        raise ValueError("Exact source commit SHA required")
    if apk.is_symlink() or not apk.is_file() or not 1 <= apk.stat().st_size <= 1_200_000_000:
        raise ValueError("Expected actual reviewed installation APK")
    if build_tools.name != "36.0.0":
        raise ValueError("Use pinned Android build-tools 36.0.0")
    signer = build_tools / "apksigner"
    align = build_tools / "zipalign"
    if not signer.is_file() or not align.is_file():
        raise ValueError("Missing Android signature/alignment tools (Linux host required)")
    authorization, _ = read_small_json(authorization_path)
    playback, playback_hash = read_small_json(playback_path)
    manifest_hash = authorization.get("reviewManifestSha256")
    if not hex_digest(manifest_hash):
        raise ValueError("Independent reviewed manifest digest required")
    # Local release uses a private copy to prevent changes to the original
    # path between checks and upload. No release action occurs before all gates.
    with tempfile.TemporaryDirectory(prefix="soundworld-reviewed-publish-") as temp:
        staged = Path(temp) / APK_NAME
        shutil.copyfile(apk, staged)
        package = require_selected_apk_review(staged, root, manifest_hash)
        require_release_authorization(authorization, playback, playback_hash, package, source)
        verify_apk_inventory(staged, require_music=True)
        verify_apk_manifest(staged, expected_version)
        checked_command([str(signer.resolve()), "verify", "--min-sdk-version", "31", "--verbose", str(staged)])
        checked_command([str(align.resolve()), "-c", "-P", "16", "-v", "4", str(staged)])
        if digest(staged) != package["apkSha256"]:
            raise ValueError("Verified APK changed before release")
        checksum = staged.with_suffix(".apk.sha256")
        checksum.write_text(f'{package["apkSha256"]}  {APK_NAME}\n', encoding="ascii")
        files = (staged, checksum)
        if gh_json(f"repos/{REPO}/commits/{source}").get("sha") != source:
            raise ValueError("GitHub did not confirm the exact source commit")
        tag = f"soundworld-reviewed-music-{expected_version[0]}-{source[:12]}-{package['apkSha256'][:12]}"
        api = f"repos/{REPO}/releases"
        created = gh_json("--method", "POST", api, "-f", "tag_name=" + tag,
                          "-f", "target_commitish=" + source, "-f",
                          "name=SoundWorld AR reviewed music debug APK",
                          "-f", "body=Independently authorized exact reviewed music debug APK; not a production signing claim.",
                          "-F", "draft=true", "-F", "prerelease=true")
        release_id = created.get("id")
        if type(release_id) is not int or release_id <= 0:
            raise ValueError("GitHub did not return an owned draft release ID")
        endpoint = f"{api}/{release_id}"
        try:
            if (created.get("tag_name") != tag or created.get("draft") is not True
                or created.get("target_commitish") != source or created.get("prerelease") is not True):
                raise ValueError("GitHub returned an unexpected draft")
            checked_command(["gh", "release", "upload", tag, *(str(p) for p in files),
                             "--repo", REPO], timeout=900)
            verify_release(gh_json(endpoint), release_id, tag, source, files, draft=True)
            if digest(staged) != package["apkSha256"]:
                raise ValueError("APK changed during draft upload")
            # Recheck independent policy immediately before making it public.
            if require_selected_apk_review(staged, root, manifest_hash) != package:
                raise ValueError("Selected independent review changed")
            gh_json("--method", "PATCH", endpoint, "-F", "draft=false", "-f", "make_latest=false")
            url = verify_release(gh_json(endpoint), release_id, tag, source, files, draft=False)
            ref = gh_json(f"repos/{REPO}/git/ref/tags/{tag}")
            obj = ref.get("object", {})
            if ref.get("ref") != "refs/tags/" + tag or obj.get("type") != "commit" or obj.get("sha") != source:
                raise ValueError("GitHub release tag does not match the exact source commit")
        except BaseException:
            # Clean only the exact draft/release created by this invocation.
            # Never delete a pre-existing release after a create failure.
            try:
                checked_command(["gh", "api", "--method", "DELETE", endpoint])
            except Exception as cleanup_error:
                raise RuntimeError("Review publication failed and owned release cleanup failed; inspect " + endpoint) from cleanup_error
            raise
        return {"downloadUrl": url, **package, "sourceCommit": source, "releaseId": release_id,
                "androidPlaybackEvidenceSha256": playback_hash, "published": True}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("apk", "build-tools", "authorization", "playback-evidence"):
        p.add_argument("--" + name, required=True, type=Path)
    p.add_argument("--source-commit", required=True)
    p.add_argument("--version-code", required=True)
    p.add_argument("--version-name", required=True)
    p.add_argument("--publish", action="store_true", help="Explicitly permit actual public release of these approved bytes")
    args = p.parse_args()
    if not args.publish:
        p.error("No upload without explicit --publish; independent authorization is also required")
    print(json.dumps(publish(args.apk, args.build_tools, args.authorization, args.playback_evidence,
                             args.source_commit, args.version_code, args.version_name), indent=2))


if __name__ == "__main__":
    main()
