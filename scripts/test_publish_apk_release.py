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



class ReviewedMusicDeliveryTests(unittest.TestCase):
    """No real upload, approval or playback: controlled test fixtures only."""
    def setUp(self):
        from scripts import publish_reviewed_music_apk as reviewed
        from unittest.mock import patch
        self.reviewed=reviewed
        self.patch=patch
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.apk=self.root/"input.apk"
        self.apk.write_bytes(b"fixture only")
        self.tools=self.root/"36.0.0"
        self.tools.mkdir()
        for name in ("apksigner","zipalign"):
            (self.tools/name).touch()
        self.source="a"*40
        self.package={"apkSha256":hashlib.sha256(self.apk.read_bytes()).hexdigest(),
                      "apkBytes":self.apk.stat().st_size,"reviewManifestSha256":"b"*64}
        self.playback={**self.package,"schemaVersion":1,"sourceCommit":self.source,
                       "androidInferenceVerified":True,"freshGenerationVerified":True,
                       "playbackVerified":True,"deviceAbi":"arm64-v8a",
                       "durationSeconds":64,"pcmSha256":"c"*64}
        self.evidence=self.root/"playback.json"
        self.auth=self.root/"authorization.json"
        self.write_evidence()

    def write_evidence(self):
        self.evidence.write_text(json.dumps(self.playback))
        self.authorization={**self.package,"schemaVersion":1,"sourceCommit":self.source,
                            "allowPublicRelease":True,"authorizedBy":"test fixture only",
                            "androidPlaybackEvidenceSha256":hashlib.sha256(self.evidence.read_bytes()).hexdigest()}
        self.auth.write_text(json.dumps(self.authorization))

    def check_auth(self):
        self.reviewed.require_release_authorization(self.authorization,self.playback,
            hashlib.sha256(self.evidence.read_bytes()).hexdigest(),self.package,self.source)

    def test_exact_authorization(self):
        self.check_auth()
        for key,value in (("allowPublicRelease",False),("apkSha256","e"*64),
                          ("reviewManifestSha256","e"*64),("sourceCommit","e"*40),
                          ("androidPlaybackEvidenceSha256","e"*64)):
            with self.subTest(key=key):
                old=self.authorization[key]
                self.authorization[key]=value
                with self.assertRaises(ValueError):
                    self.check_auth()
                self.authorization[key]=old

    def test_host_pcm_or_short_generation_cannot_authorize_release(self):
        for key,value in (("androidInferenceVerified",False),("freshGenerationVerified",False),
                          ("playbackVerified",False),("durationSeconds",59),("deviceAbi","x86_64")):
            with self.subTest(key=key):
                old=self.playback[key]
                self.playback[key]=value
                self.write_evidence()
                with self.assertRaisesRegex(ValueError,"fresh Android playback"):
                    self.check_auth()
                self.playback[key]=old

    def run_delivery(self, failure=None):
        r=self.reviewed
        calls=[]
        assets=[]
        tag=f"soundworld-reviewed-music-42-{self.source[:12]}-{self.package['apkSha256'][:12]}"
        draft=True
        def api(*args):
            nonlocal draft
            calls.append(args)
            if args[0].endswith("/commits/"+self.source):
                return {"sha":self.source}
            if args[:2]==("--method","POST"):
                return {"id":123,"tag_name":tag,"draft":True,
                        "target_commitish":self.source,"prerelease":True}
            if args[:2]==("--method","PATCH"):
                draft=False
                return {}
            if "/git/ref/tags/" in args[0]:
                return {"ref":"refs/tags/"+tag,"object":{"type":"commit","sha":self.source}}
            return {"id":123,"tag_name":tag,"target_commitish":self.source,
                    "draft":draft,"prerelease":True,"assets":assets}
        def command(args,**kwargs):
            calls.append(tuple(args))
            if args[:3]==["gh","release","upload"]:
                for name in args[4:-2]:
                    path=Path(name)
                    assets.append({"name":path.name,"state":"uploaded","size":path.stat().st_size,
                        "digest":"sha256:"+hashlib.sha256(path.read_bytes()).hexdigest(),
                        "browser_download_url":f"https://github.com/{r.REPO}/releases/download/{tag}/{path.name}"})
                if failure=="digest":
                    assets[0]["digest"]="sha256:"+"0"*64
        def gate(*args):
            if failure=="blocked":
                raise ValueError("review blocked")
            return self.package
        with self.patch.object(r,"require_selected_apk_review",side_effect=gate), \
             self.patch.object(r,"verify_apk_inventory"),self.patch.object(r,"verify_apk_manifest"), \
             self.patch.object(r,"gh_json",side_effect=api),self.patch.object(r,"checked_command",side_effect=command):
            if failure:
                with self.assertRaises(ValueError):
                    r.publish(self.apk,self.tools,self.auth,self.evidence,self.source,"42","1.2.3",root=self.root)
                return calls,None
            result=r.publish(self.apk,self.tools,self.auth,self.evidence,self.source,"42","1.2.3",root=self.root)
            return calls,result

    def test_blocked_review_never_calls_github(self):
        calls,_=self.run_delivery("blocked")
        self.assertEqual(calls,[])

    def test_exact_reviewed_release_is_draft_until_assets_verified(self):
        calls,result=self.run_delivery()
        self.assertTrue(result["published"])
        self.assertEqual(result["apkSha256"],self.package["apkSha256"])
        post=next(i for i,x in enumerate(calls) if x[:2]==("--method","POST"))
        upload=next(i for i,x in enumerate(calls) if x[:3]==("gh","release","upload"))
        patch=next(i for i,x in enumerate(calls) if x[:2]==("--method","PATCH"))
        self.assertLess(post,upload)
        self.assertLess(upload,patch)
        self.assertIn("draft=true",calls[post])
        self.assertTrue(result["downloadUrl"].endswith("/soundworld-reviewed-debug.apk"))

    def test_wrong_uploaded_digest_never_makes_draft_public(self):
        calls,_=self.run_delivery("digest")
        self.assertFalse(any(x[:2]==("--method","PATCH") for x in calls))
        self.assertTrue(any(x[:4]==("gh","api","--method","DELETE") for x in calls))


class OwnerPrivateMusicDeliveryTests(unittest.TestCase):


    def test_machine_receipt_is_pure_json_despite_noisy_verification_stdout(self):
        from unittest.mock import patch
        from contextlib import redirect_stdout
        from io import StringIO
        from scripts import publish_private_music_apk as private
        import sys
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            output=root/"result.json"
            expected={"downloadVerified":True,"draft":True,"published":False,
                      "privateReleasePage":"https://github.com/"+private.DEST+"/releases/tag/test"}
            def noisy(*args):
                print("VERIFIED: actual staged music files preserved")
                return expected
            argv=["publish_private_music_apk","--deliver-private","--apk",str(root/"a.apk"),
                  "--receipt",str(root/"receipt.json"),"--build-tools",str(root/"36.0.0"),
                  "--source-commit","a"*40,"--result-json",str(output)]
            with patch.object(sys,"argv",argv),patch.object(private,"deliver",side_effect=noisy) as delivery:
                with redirect_stdout(StringIO()) as logs:
                    private.main()
                self.assertIn("VERIFIED:",logs.getvalue())
                self.assertEqual(json.loads(output.read_text()),expected)
                delivery.assert_called_once()
                with redirect_stdout(StringIO()),self.assertRaises(SystemExit):
                    private.main()
                delivery.assert_called_once()
                self.assertEqual(json.loads(output.read_text()),expected)

    def test_draft_create_reports_actual_denial_and_does_not_retry_write(self):
        from unittest.mock import patch
        from scripts import publish_private_music_apk as private
        error=subprocess.CalledProcessError(1,["gh"],stderr="gh: Resource not accessible by integration (HTTP 403)")
        with patch.object(private,"gh_json",side_effect=error) as request, patch.object(private.time,"sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError,"HTTP 403.*no release ID"):
                private.create_draft("--method","POST",private.API+"/releases")
            request.assert_called_once()
            sleep.assert_not_called()

    def test_read_only_transient_recovery_and_no_permission_retry(self):
        from unittest.mock import patch, Mock
        from scripts import publish_private_music_apk as private
        temporary=subprocess.CalledProcessError(1,["gh"],stderr=b"gh: HTTP 503")
        denied=subprocess.CalledProcessError(1,["gh"],stderr="gh: HTTP 403")
        with patch.object(private.time,"sleep") as sleep:
            read=Mock(side_effect=[temporary,temporary,{"id":123}])
            self.assertEqual(private.read_with_retry(read,"read"),{"id":123})
            self.assertEqual(read.call_count,3)
            self.assertEqual(sleep.call_count,2)
            sleep.reset_mock()
            read=Mock(side_effect=denied)
            with self.assertRaisesRegex(RuntimeError,"HTTP 403"):
                private.read_with_retry(read,"read")
            read.assert_called_once()
            sleep.assert_not_called()

    def test_destination_must_be_existing_project_and_source(self):
        from unittest.mock import patch
        from scripts import publish_private_music_apk as private
        repo={"full_name":private.DEST,"private":False,"visibility":"public",
              "owner":{"login":"BauRP","type":"User"},"fork":False,"archived":False,
              "default_branch":"main"}
        def check(metadata=repo, remote="a"*40):
            with patch.object(private,"gh_json",side_effect=[metadata,{"sha":remote}]):
                return private.require_existing_destination("a"*40)
        self.assertEqual(check(),"a"*40)
        for metadata in ({**repo,"full_name":"BauRP/other"},{**repo,"fork":True},
                         {**repo,"archived":True}):
            with self.assertRaises(ValueError):
                check(metadata)
        with self.assertRaises(ValueError):
            check(remote="b"*40)

    def run_private_delivery(self, failure=None):
        from unittest.mock import patch
        from scripts import publish_private_music_apk as private
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            apk=root/"input.apk"
            apk.write_bytes(b"private test fixture")
            tools=root/"36.0.0"
            tools.mkdir()
            package={"apkSha256":hashlib.sha256(apk.read_bytes()).hexdigest(),
                     "apkBytes":apk.stat().st_size,"reviewManifestSha256":"b"*64}
            source="a"*40
            target=source
            receipt={**package,"schemaVersion":1,"sourceCommit":source,"package":"kz.soundworld.ar",
                     "versionCode":1,"versionName":"0.0.1-private-test",
                     "reviewScope":"owner-authorized-private-test","independentReviewVerified":False,
                     "publicDistributionApproved":False,"productionSigned":False,"published":False,
                     "apkSignatureVerified":True,"playbackVerified":False}
            path=root/"verification.json"
            path.write_text(json.dumps(receipt))
            tag="owner-private-"+source[:12]+"-"+package["apkSha256"][:12]
            assets=[]
            calls=[]
            draft={"id":321,"tag_name":tag,"target_commitish":target,"draft":True,
                   "prerelease":True,"published_at":None,
                   "html_url":"https://github.com/"+private.DEST+"/releases/tag/"+tag}
            def api(*args):
                calls.append(args)
                if args[:2]==("--method","POST"):
                    return draft
                return {**draft,"assets":assets,"draft":failure!="published"}
            def command(args,**kwargs):
                calls.append(tuple(args))
                if args[:3]==["gh","release","upload"]:
                    for name in args[4:-2]:
                        p=Path(name)
                        asset_id=len(assets)+1
                        assets.append({"name":p.name,"state":"uploaded","size":p.stat().st_size,
                            "id":asset_id,"url":"https://api.github.com/"+private.API+"/releases/assets/"+str(asset_id),
                            "digest":"sha256:"+hashlib.sha256(p.read_bytes()).hexdigest()})
                    if failure=="digest":
                        assets[0]["digest"]="sha256:"+"0"*64
                if args[:3]==["gh","api","-H"]:
                    kwargs["stdout"].write(b"wrong bytes" if failure=="download" else apk.read_bytes())
            def destination(selected):
                if failure=="public":
                    raise ValueError("not existing repository")
                return selected
            with patch.object(private,"require_existing_destination",side_effect=destination), \
                 patch.object(private,"require_selected_apk_review",return_value=package), \
                 patch.object(private,"verify_apk_inventory"),patch.object(private,"verify_apk_manifest"), \
                 patch.object(private,"gh_json",side_effect=api),patch.object(private,"checked_command",side_effect=command):
                if failure:
                    with self.assertRaises(ValueError):
                        private.deliver(apk,path,tools,source,root=root)
                    result=None
                else:
                    result=private.deliver(apk,path,tools,source,root=root)
            return calls,result

    def test_success_remains_private_draft_never_publishes(self):
        calls,result=self.run_private_delivery()
        self.assertFalse(result["published"])
        self.assertTrue(result["draft"])
        self.assertTrue(result["downloadVerified"])
        self.assertTrue(any(c[:2]==("--method","POST") and "draft=true" in c for c in calls))
        self.assertTrue(any(c[:3]==("gh","release","upload") for c in calls))
        self.assertFalse(any(c[:2]==("--method","PATCH") for c in calls))

    def test_wrong_destination_never_creates_or_uploads_release(self):
        calls,_=self.run_private_delivery("public")
        self.assertFalse(any(c[:2]==("--method","POST") or c[:3]==("gh","release","upload") for c in calls))

    def test_wrong_digest_or_published_state_cleans_only_created_draft(self):
        for failure in ("digest","published","download"):
            with self.subTest(failure=failure):
                calls,_=self.run_private_delivery(failure)
                self.assertTrue(any(c[:4]==("gh","api","--method","DELETE") and c[-1].endswith("/321") for c in calls))
                self.assertFalse(any(c[:2]==("--method","PATCH") for c in calls))

if __name__ == "__main__":
    unittest.main()