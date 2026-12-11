#!/usr/bin/env python3
"""Retain a verified owner test APK as an unpublished draft in the existing project.

No public release, production approval, Actions artifact, or token persistence.
No other repository or additional credential is needed.
"""
import argparse
import json
from pathlib import Path
import shutil
import tempfile
import re
import subprocess
import time

from scripts.publish_reviewed_music_apk import checked_command, gh_json, hex_digest, read_small_json
from scripts.prepare_local_reviewed_aab import require_selected_apk_review
from scripts.collect_reviewed_android_playback import require_private_build_receipt
from scripts.configure_android_release_version import validate_version
from scripts.verify_android_apk import verify as verify_apk_inventory
from scripts.verify_compiled_android_manifest import verify_apk as verify_apk_manifest
from scripts.assemble_reviewed_music_bundle import digest

OWNER = "BauRP"
DEST = "BauRP/pixel-perfect-replica"
API = "repos/" + DEST
APK_NAME = "soundworld-private-music-test.apk"
ROOT = Path(__file__).resolve().parent.parent


def github_error(error):
    # gh captures stderr in gh_json. Keep the real HTTP classification without
    # exposing tokens, signed asset URLs or arbitrary server response bodies.
    raw = error.stderr or ""
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    match = re.search(r"\bHTTP\s+(\d{3})\b", raw, re.IGNORECASE)
    status = int(match.group(1)) if match else None
    messages = {401: "authentication refused", 403: "access denied",
                404: "resource not found", 422: "request rejected",
                429: "rate limited", 500: "server error", 502: "bad gateway",
                503: "service unavailable", 504: "gateway timeout"}
    # Some installations return the denial text without an HTTP prefix.
    if status is None and "resource not accessible by integration" in raw.lower():
        status = 403
    return status, ("HTTP "+str(status)+" ("+messages.get(status,"request failed")+")"
                    if status is not None else "GitHub CLI failed without a reported HTTP status")


def read_with_retry(action, label):
    # Only read/download operations are safe to repeat. Never retry a write
    # after an access refusal or ambiguous create; no credentials fallback.
    for attempt in range(3):
        try:
            return action()
        except subprocess.CalledProcessError as error:
            status, detail = github_error(error)
            if status not in (429, 500, 502, 503, 504) or attempt == 2:
                raise RuntimeError(label+": "+detail) from None
        except subprocess.TimeoutExpired:
            if attempt == 2:
                raise RuntimeError(label+": timed out") from None
        time.sleep(2 ** attempt)


def create_draft(*args):
    try:
        return gh_json(*args)
    except subprocess.CalledProcessError as error:
        _, detail = github_error(error)
        raise RuntimeError("GitHub draft creation failed: "+detail+
                           "; APK build succeeded but no release ID was confirmed") from None
    except subprocess.TimeoutExpired:
        raise RuntimeError("GitHub draft creation timed out; no release ID confirmed") from None


def require_existing_destination(source):
    # Explicit fixed repository and actual source commit; visibility is unchanged.
    repo = read_with_retry(lambda: gh_json(API), "Read project repository")
    if (repo.get("full_name") != DEST or repo.get("owner", {}).get("login") != OWNER
        or repo.get("fork") is not False or repo.get("archived") is not False
        or repo.get("default_branch") != "main"):
        raise ValueError("Existing SoundWorld AR repository required")
    if not hex_digest(source, 40) or read_with_retry(
        lambda: gh_json(API + "/commits/" + source), "Read source commit"
    ).get("sha") != source:
        raise ValueError("GitHub did not confirm exact source commit")
    return source


def verify_private_draft(release, release_id, tag, target, files):
    if (release.get("id") != release_id or release.get("tag_name") != tag
        or release.get("target_commitish") != target or release.get("draft") is not True
        or release.get("prerelease") is not True or release.get("published_at") is not None):
        raise ValueError("Private release must remain an unpublished draft")
    assets = release.get("assets")
    if not isinstance(assets, list) or len(assets) != len(files):
        raise ValueError("Incomplete private release assets")
    indexed = {asset.get("name"): asset for asset in assets}
    if set(indexed) != {p.name for p in files}:
        raise ValueError("Unexpected private release assets")
    for path in files:
        asset = indexed[path.name]
        if (asset.get("state") != "uploaded" or asset.get("size") != path.stat().st_size
            or asset.get("digest") != "sha256:" + digest(path)
            or type(asset.get("id")) is not int or asset["id"] <= 0
            or asset.get("url") != "https://api.github.com/" + API + "/releases/assets/" + str(asset["id"])):
            raise ValueError("Private asset bytes not confirmed: " + path.name)
    url = release.get("html_url")
    prefix = "https://github.com/" + DEST + "/releases/"
    if not isinstance(url, str) or not url.startswith(prefix) or not url[len(prefix):]:
        raise ValueError("Missing private release page")
    return url, indexed[APK_NAME]["id"]


def deliver(apk, receipt_path, tools, source, *, root=ROOT):
    if not hex_digest(source, 40) or apk.is_symlink() or not apk.is_file():
        raise ValueError("Exact private APK and source commit required")
    if not 1 <= apk.stat().st_size <= 1_200_000_000 or tools.name != "36.0.0":
        raise ValueError("Invalid APK size or Android build-tools")
    receipt, receipt_hash = read_small_json(receipt_path)
    review_hash = receipt.get("reviewManifestSha256")
    if not hex_digest(review_hash) or type(receipt.get("versionCode")) is not int:
        raise ValueError("Invalid private build receipt")
    version = validate_version(str(receipt["versionCode"]), receipt.get("versionName"))
    if receipt.get("package") != "kz.soundworld.ar" or receipt.get("playbackVerified") is not False:
        raise ValueError("Expected private build-only receipt")
    with tempfile.TemporaryDirectory(prefix="sw-owner-private-") as directory:
        temp = Path(directory)
        staged = temp / APK_NAME
        shutil.copyfile(apk, staged)
        package = require_selected_apk_review(staged, root, review_hash, private_test=True)
        require_private_build_receipt(receipt, package, source)
        verify_apk_inventory(staged, require_music=True, private_test=True)
        verify_apk_manifest(staged, version)
        checked_command([str((tools/"apksigner").resolve()), "verify", "--min-sdk-version", "31", str(staged)])
        checked_command([str((tools/"zipalign").resolve()), "-c", "-P", "16", "4", str(staged)])
        copied_receipt = temp / "verification.json"
        shutil.copyfile(receipt_path, copied_receipt)
        if digest(copied_receipt) != receipt_hash or digest(staged) != package["apkSha256"]:
            raise ValueError("Private build bytes changed before transfer")
        checksum = temp / (APK_NAME + ".sha256")
        checksum.write_text(package["apkSha256"] + "  " + APK_NAME + "\n", encoding="ascii")
        files = (staged, copied_receipt, checksum)
        target = require_existing_destination(source)
        tag = "owner-private-" + source[:12] + "-" + package["apkSha256"][:12]
        releases = API + "/releases"
        created = create_draft("--method", "POST", releases, "-f", "tag_name=" + tag,
                          "-f", "target_commitish=" + target,
                          "-f", "name=SoundWorld AR music test APK - unpublished draft",
                          "-f", "body=Full music technical test APK. Draft only; not cleared for public distribution.",
                          "-F", "draft=true", "-F", "prerelease=true")
        release_id = created.get("id")
        if type(release_id) is not int or release_id <= 0:
            raise ValueError("No owned draft ID returned")
        endpoint = releases + "/" + str(release_id)
        try:
            if (created.get("tag_name") != tag or created.get("target_commitish") != target
                or created.get("draft") is not True or created.get("prerelease") is not True):
                raise ValueError("Unexpected private draft")
            if require_existing_destination(source) != target:
                raise ValueError("Private destination changed before transfer")
            try:
                checked_command(["gh", "release", "upload", tag, *(str(p) for p in files), "--repo", DEST],
                                timeout=900, stderr=subprocess.PIPE)
            except subprocess.CalledProcessError as error:
                _, detail = github_error(error)
                raise RuntimeError("GitHub draft asset upload failed: "+detail) from None
            if require_existing_destination(source) != target:
                raise ValueError("Private destination changed during transfer")
            def read_draft():
                return read_with_retry(lambda: gh_json(endpoint), "Read uploaded draft")
            url, asset_id = verify_private_draft(read_draft(), release_id, tag, target, files)
            # Download the actual draft asset using the authenticated API, and
            # compare its bytes before declaring a usable owner handoff.
            downloaded = temp / "downloaded.apk"
            def download():
                # Truncate on every attempt so partial previous bytes cannot
                # become an apparently valid combined download.
                with downloaded.open("wb") as output:
                    checked_command(["gh", "api", "-H", "Accept: application/octet-stream",
                                     API + "/releases/assets/" + str(asset_id)],
                                    stdout=output, stderr=subprocess.PIPE, timeout=900)
            read_with_retry(download, "Download verified draft APK")
            if downloaded.stat().st_size != package["apkBytes"] or digest(downloaded) != package["apkSha256"]:
                raise ValueError("Authenticated draft download differs from verified APK")
            if verify_private_draft(read_draft(), release_id, tag, target, files) != (url, asset_id):
                raise ValueError("Draft changed during download verification")
            if digest(staged) != package["apkSha256"] or digest(copied_receipt) != receipt_hash:
                raise ValueError("Private build changed during transfer")
        except BaseException:
            try:
                checked_command(["gh", "api", "--method", "DELETE", endpoint])
            except Exception as error:
                raise RuntimeError("Private transfer failed and draft cleanup failed; inspect " + endpoint) from error
            raise
        return {**package, "sourceCommit": source, "releaseId": release_id,
                "privateReleasePage": url, "assetId": asset_id, "downloadVerified": True,
                "draft": True, "publicDistributionApproved": False,
                "published": False, "playbackVerified": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--deliver-private", action="store_true")
    for key in ("apk", "receipt", "build-tools"):
        parser.add_argument("--" + key, type=Path)
    parser.add_argument("--source-commit")
    parser.add_argument("--result-json", type=Path, help="New machine-readable delivery receipt; separate from diagnostic stdout")
    args = parser.parse_args()
    if not args.deliver_private:
        parser.error("Explicit --deliver-private required; draft only")
    if any(value is None for value in (args.apk, args.receipt, args.build_tools, args.source_commit)):
        parser.error("Exact verified private build inputs required")
    if args.result_json is not None and (
        args.result_json.exists() or args.result_json.is_symlink() or not args.result_json.parent.is_dir()
    ):
        parser.error("Delivery receipt must be a new file in an existing directory")
    result = deliver(args.apk, args.receipt, args.build_tools, args.source_commit)
    encoded = json.dumps(result, indent=2) + "\n"
    if args.result_json is not None:
        # Never parse mixed validator/gh stdout as JSON. Retain the exact
        # verified release receipt independently of human-readable logging.
        with args.result_json.open("x", encoding="utf-8") as stream:
            stream.write(encoded)
    print(encoded, end="")


if __name__ == "__main__":
    main()
