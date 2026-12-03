"""Execute the real publisher against a fake GitHub CLI, never a real upload."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

PUBLISHER = Path(__file__).resolve().parent / "publish_apk_release.sh"
FAKE_GH = '''#!/usr/bin/env python3
import hashlib, json, os, sys
from pathlib import Path
args = sys.argv[1:]
with Path("calls.jsonl").open("a") as log:
    log.write(json.dumps(args) + "\\n")
mode = os.environ.get("TEST_FAILURE", "")
if args[:2] == ["release", "create"]:
    if mode == "quota":
        print("HTTP 403: Resource not accessible by integration", file=sys.stderr)
        sys.exit(1)
    if mode == "existing":
        print("HTTP 422: Release already exists", file=sys.stderr)
        sys.exit(1)
    Path("created").touch()
elif args[:2] == ["release", "edit"]:
    if mode == "edit":
        print("HTTP 500: publication failed", file=sys.stderr)
        sys.exit(1)
    Path("published").touch()
elif args[:2] == ["release", "delete"]:
    Path("deleted").touch()
elif args[0] == "api":
    if mode == "transient_api":
        marker = Path("first-api-" + ("tag" if "/git/ref/tags/" in args[1] else "assets"))
        if not marker.exists():
            marker.touch()
            print("HTTP 503: temporary verification failure", file=sys.stderr)
            sys.exit(1)
    if mode == "api":
        print("HTTP 500: verification request failed", file=sys.stderr)
        sys.exit(1)
    tag = args[1].split("/")[-1]
    if "/git/ref/tags/" in args[1]:
        print(json.dumps({"ref": "refs/tags/" + tag, "object": {
            "type": "tag" if mode == "annotated" else "commit",
            "sha": "b"*40 if mode == "wrong_commit" else os.environ["GITHUB_SHA"]}}))
        sys.exit(0)
    assets = []
    for name in ("soundworld-ar-debug.apk", "soundworld-ar-debug.apk.sha256"):
        asset = {"name": name, "state": "uploaded", "size": (Path("output") / name).stat().st_size,
                 "digest": "sha256:" + hashlib.sha256((Path("output") / name).read_bytes()).hexdigest(),
                 "browser_download_url": f"https://github.com/BauRP/test/releases/download/{tag}/{name}"}
        if mode == "digest" and name.endswith(".apk"):
            asset["digest"] = "sha256:" + "0"*64
        if mode == "checksum_digest" and name.endswith(".sha256"):
            asset["digest"] = None
        if mode == "checksum_url" and name.endswith(".sha256"):
            asset["browser_download_url"] = "https://github.com/BauRP/test/actions/runs/100"
        if mode == "size" and name.endswith(".apk"):
            asset["size"] -= 1
        if mode == "url" and name.endswith(".apk"):
            asset["browser_download_url"] = "https://github.com/BauRP/test/actions/runs/100"
        if mode != "missing" or not name.endswith(".apk"):
            assets.append(asset)
    if mode == "duplicate": assets.append(dict(assets[0]))
    print(json.dumps({"tag_name": tag, "draft": False, "prerelease": mode != "not_prerelease", "assets": assets}))
else:
    sys.exit(2)
'''


class ApkReleasePublishingTests(unittest.TestCase):
    def run_publisher(self, *, failure="", run="100", attempt="2", corrupt=False, music_entry=None, checksum_target=None):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            (folder / "bin").mkdir()
            gh = folder / "bin/gh"
            gh.write_text(FAKE_GH)
            gh.chmod(0o755)
            (folder / "output").mkdir()
            apk = folder / "output/soundworld-ar-debug.apk"
            with zipfile.ZipFile(apk,"w") as archive:
                archive.writestr("AndroidManifest.xml",b"test fixture, not an APK")
                if music_entry:archive.writestr(music_entry,b"test fixture")
            digest = "0" * 64 if corrupt else hashlib.sha256(apk.read_bytes()).hexdigest()
            target = apk.name if checksum_target is None else checksum_target
            if checksum_target is not None:
                (folder / "output" / checksum_target).write_bytes(apk.read_bytes())
            (folder / "output/soundworld-ar-debug.apk.sha256").write_text(f"{digest}  {target}\n")
            env = {**os.environ, "PATH": f"{folder / 'bin'}:{os.environ['PATH']}",
                   "GH_TOKEN": "unused-test-token", "GITHUB_REPOSITORY": "BauRP/test",
                   "GITHUB_RUN_ID": run, "GITHUB_RUN_ATTEMPT": attempt, "GITHUB_SHA": "a" * 40,
                   "GITHUB_STEP_SUMMARY": str(folder / "summary"), "GITHUB_OUTPUT": str(folder / "outputs"),
                   "TEST_FAILURE": failure}
            result = subprocess.run(["bash", str(PUBLISHER)], cwd=folder, env=env, text=True, capture_output=True)
            calls = [json.loads(line) for line in (folder / "calls.jsonl").read_text().splitlines()] if (folder / "calls.jsonl").exists() else []
            summary = (folder / "summary").read_text() if (folder / "summary").exists() else ""
            outputs = (folder / "outputs").read_text() if (folder / "outputs").exists() else ""
            return result, calls, summary, outputs

    def test_success_returns_githubs_direct_apk_url_after_publication(self):
        result, calls, summary, outputs = self.run_publisher()
        self.assertEqual(result.returncode, 0, result.stderr)
        url = "https://github.com/BauRP/test/releases/download/soundworld-ar-build-100-2/soundworld-ar-debug.apk"
        self.assertIn(f"[Download APK]({url})", summary)
        self.assertEqual(outputs, f"download_url={url}\n")
        self.assertEqual([c[:2] for c in calls], [["release", "create"], ["api", "repos/BauRP/test/releases/tags/soundworld-ar-build-100-2"], ["api", "repos/BauRP/test/git/ref/tags/soundworld-ar-build-100-2"]])
        self.assertNotIn("--draft", calls[0])
        self.assertIn("output/soundworld-ar-debug.apk", calls[0])

    def test_each_build_and_retry_gets_its_own_release(self):
        tags = [self.run_publisher(run=run, attempt=attempt)[1][0][2] for run, attempt in [("100", "1"), ("100", "2"), ("101", "1")]]
        self.assertEqual(tags, ["soundworld-ar-build-100-1", "soundworld-ar-build-100-2", "soundworld-ar-build-101-1"])

    def test_upload_failure_never_reports_success(self):
        result, calls, summary, outputs = self.run_publisher(failure="quota")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("HTTP 403", result.stderr)
        self.assertEqual([c[:2] for c in calls], [["release", "create"]])
        self.assertEqual((summary, outputs), ("", ""))

    def test_failed_create_does_not_delete_existing_release(self):
        result, calls, summary, outputs = self.run_publisher(failure="existing")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Release already exists", result.stderr)
        self.assertEqual([c[:2] for c in calls], [["release", "create"]])
        self.assertEqual((summary, outputs), ("", ""))

    def test_incomplete_asset_never_publishes(self):
        for failure in ("missing", "size", "digest", "checksum_digest", "checksum_url", "duplicate"):
            with self.subTest(failure=failure):
                result, calls, summary, outputs = self.run_publisher(failure=failure)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(["release", "delete"], [c[:2] for c in calls])
                self.assertEqual((summary, outputs), ("", ""))

    def test_release_must_be_diagnostic_and_point_at_exact_build_commit(self):
        for failure in ("wrong_commit", "annotated", "not_prerelease"):
            with self.subTest(failure=failure):
                result,calls,summary,outputs=self.run_publisher(failure=failure)
                self.assertNotEqual(result.returncode,0)
                self.assertIn(["release","delete"],[c[:2] for c in calls])
                self.assertEqual((summary,outputs),("",""))

    def test_non_apk_link_is_rejected(self):
        result, _, summary, outputs = self.run_publisher(failure="url")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((summary, outputs), ("", ""))

    def test_transient_verification_failure_retries_reads_not_release_creation(self):
        result,calls,summary,outputs=self.run_publisher(failure="transient_api")
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(sum(c[:2]==["release","create"] for c in calls),1)
        self.assertEqual(sum(c[0]=="api" for c in calls),4)
        self.assertIn("Download APK",summary)
        self.assertIn("download_url=",outputs)

    def test_release_verification_http_failure_never_reports_success(self):
        result, _, summary, outputs = self.run_publisher(failure="api")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((summary, outputs), ("", ""))

    def test_failed_release_verification_cleans_up_assets(self):
        result, calls, summary, outputs = self.run_publisher(failure="size")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(["release", "delete"], [c[:2] for c in calls])
        self.assertEqual((summary, outputs), ("", ""))

    def test_music_assets_cannot_use_public_diagnostic_channel(self):
        for entry in ("assets/offline-music/manifest.json",
                      "lib/arm64-v8a/libsoundworld_fermata_mnn.so",
                      "lib/arm64-v8a/libsoundworld_sonivox.so"):
            with self.subTest(entry=entry):
                result,calls,summary,outputs=self.run_publisher(music_entry=entry)
                self.assertNotEqual(result.returncode,0)
                self.assertIn("Refusing to publish a music runtime",result.stderr)
                self.assertEqual(calls,[])
                self.assertEqual((summary,outputs),("",""))

    def test_valid_checksum_for_wrong_filename_never_uploads(self):
        result,calls,summary,outputs=self.run_publisher(checksum_target="other.apk")
        self.assertNotEqual(result.returncode,0)
        self.assertIn("Invalid diagnostic APK checksum file",result.stderr)
        self.assertEqual(calls,[])
        self.assertEqual((summary,outputs),("",""))

    def test_checksum_mismatch_never_uploads(self):
        result, calls, summary, outputs = self.run_publisher(corrupt=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])
        self.assertEqual((summary, outputs), ("", ""))


if __name__ == "__main__":
    unittest.main()