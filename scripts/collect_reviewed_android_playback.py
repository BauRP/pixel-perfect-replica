#!/usr/bin/env python3
"""Collect local reviewed APK playback evidence on an explicitly chosen clean ARM64 test device.

Never run on a personal installation; no data clearing, uninstall, network
changes, public upload or independent authorization. The operator explicitly
provides the visible Play button location in the newly installed app.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import wave

from scripts.prepare_local_reviewed_aab import require_selected_apk_review
from scripts.verify_android_apk import verify as verify_apk_inventory
from scripts.verify_compiled_android_manifest import verify_apk as verify_apk_manifest
from scripts.assemble_reviewed_music_bundle import digest

ROOT=Path(__file__).resolve().parent.parent
PACKAGE="kz.soundworld.ar"
CLIP=re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav")


def command(args, *, timeout=30, check=True, binary=False):
    return subprocess.run(args,check=check,timeout=timeout,capture_output=True,text=not binary)


class Device:
    def __init__(self, serial):
        if not isinstance(serial,str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}",serial):
            raise ValueError("An exact dedicated ADB device serial is required")
        self.prefix=["adb","-s",serial]

    def run(self,*args,**kwargs):
        return command(self.prefix+list(args),**kwargs)

    def shell(self,*args):
        return self.run("shell",*args).stdout.strip()

    def require_offline(self):
        if (self.shell("settings","get","global","airplane_mode_on")!="1"
            or self.shell("settings","get","global","wifi_on")!="0"
            or self.shell("settings","get","global","mobile_data")!="0"):
            raise ValueError("Dedicated test device must already have airplane mode on and Wi-Fi/mobile data off")
        # Do not infer from airplane mode alone that a wired or VPN path is absent.
        routes=self.shell("ip","route","show","table","all")
        if re.search(r"(?m)^\s*default\b",routes):
            raise ValueError("IPv4 default route present during offline test")
        routes=self.shell("ip","-6","route","show","table","all")
        if re.search(r"(?m)^\s*default\b",routes):
            raise ValueError("IPv6 default route present during offline test")

    def installed_base(self):
        r=self.run("shell","pm","path",PACKAGE,check=False)
        rows=r.stdout.strip().splitlines()
        if not rows:
            return None
        if len(rows)!=1 or not re.fullmatch(r"package:/[A-Za-z0-9_./=+~\-]+/base\.apk",rows[0]):
            raise ValueError("Unexpected split or ambiguous installed package")
        return rows[0].removeprefix("package:")

    def clips(self):
        result=self.run("shell","run-as",PACKAGE,"ls","-1","files/generated_music",check=False)
        if result.returncode:
            if "No such file or directory" in result.stderr:
                return set()
            raise ValueError("Cannot inspect dedicated debug app's generated files")
        return {name for name in result.stdout.splitlines() if CLIP.fullmatch(name)}


def playing_media_session(raw):
    # Android dumpsys shows one block per session, headed by a tag and a
    # '(userId=...)' line. Match the exact app and tag, not another player.
    blocks=re.split(r"(?m)(?=^\s*\S[^\n]*\(userId=\d+\)[^\n]*$)",raw)
    for block in blocks:
        if (re.search(r"(?m)^\s*SoundWorld AR\s+[^\n]*\(userId=\d+\)",block)
            and re.search(r"(?m)^\s*package="+re.escape(PACKAGE)+r"\s*$",block)
            and re.search(r"(?m)^\s*state=PlaybackState\s*\{state=3(?:,|\s|\})",block)):
            return True
    return False


def inspect_wav(path):
    # The app's real committed output is fixed stereo 48 kHz signed PCM.
    pcm_hash=hashlib.sha256()
    nonzero=0
    with wave.open(str(path),"rb") as wav:
        frames=wav.getnframes()
        if (wav.getnchannels(),wav.getsampwidth(),wav.getframerate(),wav.getcomptype())!=(2,2,48000,"NONE"):
            raise ValueError("Unexpected generated WAV format")
        if not 60*48000<=frames<=120*48000:
            raise ValueError("Generated clip outside 60–120 seconds")
        count=0
        while True:
            chunk=wav.readframes(16384)
            if not chunk:
                break
            if len(chunk)%4:
                raise ValueError("Incomplete stereo PCM frame")
            count+=len(chunk)
            pcm_hash.update(chunk)
            nonzero+=sum(1 for offset in range(0,len(chunk),2)
                         if chunk[offset] or chunk[offset+1])
        if count!=frames*4 or nonzero<48000 or path.stat().st_size!=44+count:
            raise ValueError("Truncated, silent or unexpected generated WAV")
    return {"pcmSha256":pcm_hash.hexdigest(),"durationSeconds":frames/48000,
            "wavSha256":digest(path),"frames":frames,"nonzeroSamples":nonzero}


def require_private_build_receipt(receipt, package, source):
    """Bind local private observation to the actual built APK, never an approval."""
    expected = {**package, "schemaVersion": 1, "sourceCommit": source,
                "reviewScope": "owner-authorized-private-test",
                "independentReviewVerified": False, "publicDistributionApproved": False,
                "productionSigned": False, "published": False, "apkSignatureVerified": True}
    if not isinstance(receipt, dict) or any(
        type(receipt.get(key)) is not type(value) or receipt.get(key) != value
        for key, value in expected.items()
    ):
        raise ValueError("Private build receipt does not match the exact APK and source")


def collect(apk, build_tools, serial, source, review_hash, output, tap_x, tap_y, *,
            timeout=600, root=ROOT, private_test=False, build_receipt=None):
    if not re.fullmatch(r"[0-9a-f]{40}",source) or not re.fullmatch(r"[0-9a-f]{64}",review_hash):
        raise ValueError("Exact source commit and independent review digest required")
    if apk.is_symlink() or not apk.is_file():
        raise ValueError("Actual reviewed debug APK required")
    if output.exists() or output.is_symlink() or not output.parent.is_dir():
        raise ValueError("Evidence must be a new local file")
    if not 120<=timeout<=1800 or not 0<=tap_x<=10000 or not 0<=tap_y<=10000:
        raise ValueError("Invalid bounded test parameters")
    if build_tools.name!="36.0.0":
        raise ValueError("Pinned build-tools 36.0.0 required")
    # Owner-private admission is explicit and never doubles as public review.
    if private_test != (build_receipt is not None):
        raise ValueError("Private observation requires its exact local build receipt")
    if private_test and (build_receipt.is_symlink() or not build_receipt.is_file()):
        raise ValueError("Missing private build receipt")
    # Exact package admission is mandatory before installation.
    with tempfile.TemporaryDirectory(prefix="soundworld-device-test-") as directory:
        temp=Path(directory)
        staged=temp/"exact-reviewed.apk"
        import shutil
        shutil.copyfile(apk,staged)
        if private_test:
            package=require_selected_apk_review(staged,root,review_hash,private_test=True)
            require_private_build_receipt(json.loads(build_receipt.read_text(encoding="utf-8")),package,source)
            verify_apk_inventory(staged,require_music=True,private_test=True)
        else:
            package=require_selected_apk_review(staged,root,review_hash)
            verify_apk_inventory(staged,require_music=True)
        verify_apk_manifest(staged)
        command([str((build_tools/"apksigner").resolve()),"verify","--min-sdk-version","31",str(staged)])
        command([str((build_tools/"zipalign").resolve()),"-c","-P","16","4",str(staged)])
        dev=Device(serial)
        if dev.shell("getprop","ro.product.cpu.abi")!="arm64-v8a":
            raise ValueError("Actual ARM64 device required; x86 emulation is not accepted")
        dev.require_offline()
        if dev.installed_base() is not None:
            raise ValueError("Use a clean dedicated test device; existing application was not modified")
        dev.run("install",str(staged),timeout=180)
        base=dev.installed_base()
        if base is None:
            raise ValueError("Android did not confirm installation")
        # Pull the exact installed package, not the source file alone.
        installed=temp/"installed.apk"
        dev.run("pull",base,str(installed),timeout=180)
        if digest(installed)!=package["apkSha256"] or digest(staged)!=package["apkSha256"]:
            raise ValueError("Installed APK differs from independently reviewed bytes")
        if dev.clips():
            raise ValueError("Fresh installation already contains generated recordings")
        dev.shell("am","start","-W","-n",PACKAGE+"/.MainActivity")
        # User supplies the visible Play location for this test layout; no
        # guessing credentials, other apps or arbitrary permission prompts.
        time.sleep(4)
        dev.require_offline()
        foreground=dev.shell("dumpsys","activity","activities")
        if not re.search(r"(?m)^\s*(?:mResumedActivity|topResumedActivity)\s*[:=][^\n]*\b"+re.escape(PACKAGE)+r"/",foreground):
            raise ValueError("SoundWorld AR is not the foreground activity")
        if playing_media_session(dev.shell("dumpsys","media_session")):
            raise ValueError("Unexpected pre-existing active audio session")
        dev.shell("input","tap",str(tap_x),str(tap_y))
        deadline=time.monotonic()+timeout
        last=None
        observed=0.0
        while time.monotonic()<deadline:
            dev.require_offline()
            now=time.monotonic()
            playing=playing_media_session(dev.shell("dumpsys","media_session"))
            if playing:
                if last is not None and 0<now-last<=8:
                    observed+=now-last
                last=now
            else:
                last=None
            clips=dev.clips()
            if observed>=60 and clips:
                # The test installation contains only newly generated clips.
                name=sorted(clips)[0]
                wav_path=temp/"generated.wav"
                with wav_path.open("wb") as stream:
                    result=subprocess.run(dev.prefix+["exec-out","run-as",PACKAGE,"cat","files/generated_music/"+name],
                                          stdout=stream,stderr=subprocess.PIPE,timeout=60,check=True)
                audio=inspect_wav(wav_path)
                dev.require_offline()
                evidence={**package,**audio,"schemaVersion":1,"sourceCommit":source,
                          "scope":"local-arm64-fresh-install-playback-observation",
                          "deviceAbi":"arm64-v8a","observedPlayingSeconds":round(observed,2),
                          "offlineSettingsAndRoutesObserved":True,"installedApkSha256":digest(installed),
                          "freshInstall":True,"freshGenerationObserved":True,
                          "androidPlaybackObserved":True,"independentApproval":False,
                          "productionApproved":False}
                if private_test:
                    evidence.update(scope="owner-private-arm64-playback-observation",
                                    reviewScope="owner-authorized-private-test",
                                    independentReviewVerified=False,publicDistributionApproved=False)
                # This observation is deliberately NOT the external review's
                # release authorization or its independently verified flags.
                with output.open("x",encoding="utf-8") as stream:
                    json.dump(evidence,stream,indent=2)
                    stream.write("\n")
                return evidence
            time.sleep(2)
        raise TimeoutError("No completed fresh WAV with >=60 seconds of observed Android playback; no evidence issued")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("apk","build-tools","output"):
        p.add_argument("--"+key,type=Path,required=True)
    for key in ("serial","source-commit","review-sha256"):
        p.add_argument("--"+key,required=True)
    p.add_argument("--play-x",type=int,required=True)
    p.add_argument("--play-y",type=int,required=True)
    p.add_argument("--timeout",type=int,default=600)
    p.add_argument("--install-on-clean-test-device",action="store_true")
    p.add_argument("--private-test",action="store_true")
    p.add_argument("--build-receipt",type=Path)
    args=p.parse_args()
    if not args.install_on_clean_test_device:
        p.error("Explicit permission for a clean dedicated device installation is required")
    print(json.dumps(collect(args.apk,args.build_tools,args.serial,args.source_commit,args.review_sha256,
                             args.output,args.play_x,args.play_y,timeout=args.timeout,
                             private_test=args.private_test,build_receipt=args.build_receipt),indent=2))


if __name__=="__main__":
    main()
