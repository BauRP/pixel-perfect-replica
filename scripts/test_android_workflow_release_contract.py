"""Check expensive private-repo Android workflow safety without extra packages.

This script checks the workflow itself before running Android/Gradle and helps
catch accidental shell syntax errors in inline GitHub Actions commands.
"""
from pathlib import Path
import re
import json
import os
import tempfile
import subprocess
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/soundworld-android.yml"
APK_WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/android_build.yml"


def shell_step_bodies(text: str) -> list[str]:
    lines = text.splitlines(keepends=True)
    bodies: list[str] = []
    for at, line in enumerate(lines):
        marker = re.match(r"^( *)run: \|\s*$", line)
        if not marker:
            continue
        indent = len(marker.group(1))
        body: list[str] = []
        for subsequent in lines[at + 1:]:
            if subsequent.strip() and len(subsequent) - len(subsequent.lstrip(" ")) <= indent:
                break
            if subsequent.strip():
                if not subsequent.startswith(" " * (indent + 2)):
                    raise AssertionError("Malformed workflow run block indentation")
                body.append(subsequent[indent + 2:])
            else:
                body.append("\n")
        bodies.append("".join(body))
    return bodies


class AndroidWorkflowReleaseContract(unittest.TestCase):
    def test_builds_on_code_pushes_but_not_progress_only(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        self.assertNotIn("\n  push:", source)
        self.assertIn("workflow_dispatch:", source)
        self.assertIn("cancel-in-progress: true", source)
        self.assertIn("workflow_dispatch:", source)
        self.assertIn("verify_android_emulators:", source)
        self.assertIn("default: false", source)
        self.assertGreaterEqual(source.count("inputs.verify_android_emulators"), 11)
        self.assertIn("Publish diagnostic APK to GitHub Releases", source)
        self.assertIn("if: github.event_name == 'workflow_dispatch' && inputs.verify_android_emulators && steps.publish_diagnostic_apk.outcome == 'success'", source)

    def test_all_multiline_bash_steps_have_valid_syntax(self):
        for workflow in (WORKFLOW, APK_WORKFLOW):
            source = workflow.read_text(encoding="utf-8")
            blocks = shell_step_bodies(source)
            self.assertGreaterEqual(len(blocks), 8)
            for index, body in enumerate(blocks, start=1):
                result = subprocess.run(["bash", "-n"], input=body, text=True, capture_output=True, check=False)
                self.assertEqual(result.returncode, 0, f"{workflow.name} step {index}: {result.stderr}")

    def test_release_only_delivery_in_both_workflows(self):
        for workflow in (WORKFLOW, APK_WORKFLOW):
            source = workflow.read_text(encoding="utf-8")
            with self.subTest(workflow=workflow.name):
                self.assertIn("contents: write", source)
                self.assertIn("bash scripts/publish_apk_release.sh", source)
                self.assertIn("GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}", source)
                self.assertNotIn("actions/upload-artifact", source)
                self.assertNotIn("scripts/upload_apk_external.py", source)
                self.assertNotIn("#artifacts", source)
                publishing = source.index("id: publish_diagnostic_apk")
                self.assertLess(source.index("assembleDebug"), publishing)
                self.assertLess(source.index("source_apk="), publishing)
                self.assertNotIn("continue-on-error: true", source[publishing:publishing + 250])

    def test_signed_apk_is_verified_before_publication(self):
        for workflow in (WORKFLOW, APK_WORKFLOW):
            source=workflow.read_text(encoding="utf-8")
            check='"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --min-sdk-version 31 --verbose "$apk"'
            self.assertIn(check,source)
            self.assertLess(source.index(check),source.index("id: publish_diagnostic_apk"))
            alignment='"$ANDROID_HOME/build-tools/36.0.0/zipalign" -c -P 16 -v 4 "$apk"'
            self.assertIn(alignment,source)
            self.assertLess(source.index(alignment),source.index("id: publish_diagnostic_apk"))
            receipt='sha256sum "$apk" > /tmp/soundworld-verified-apk.sha256'
            check_receipt="sha256sum --check /tmp/soundworld-verified-apk.sha256"
            self.assertLess(source.index(alignment),source.index(receipt))
            self.assertLess(source.index(receipt),source.index(check_receipt))
            self.assertLess(source.index(check_receipt),source.index('install -m 0644 "$source_apk"'))
            self.assertIn("test \"$(cut -d ' ' -f 1 /tmp/soundworld-verified-apk.sha256)\" = \"$(cut -d ' ' -f 1 output/soundworld-ar-debug.apk.sha256)\"",source)
            self.assertIn('"build-tools;36.0.0"',source)

    def test_release_format_is_opt_in_and_never_signed_or_published(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("build_release_format:",source)
        self.assertEqual(source.count("inputs.build_release_format && !inputs.require_music_bundle"),2)
        self.assertEqual(source.count("inputs.build_release_format && inputs.require_music_bundle"),2)
        self.assertIn("verify_diagnostic_aab.py android/app/build/outputs/bundle/release/app-release.aab --require-music",source)
        self.assertLess(source.index("name: Verify offline model and supported Android floor"),source.index("name: Compile unsigned reviewed-music Android App Bundle"))
        self.assertLess(source.index("name: Check reviewed-music AAB without distributing it"),source.index("id: publish_diagnostic_apk"))
        self.assertEqual(source.count("contains(github.event.head_commit.message, '[diagnostic-aab]')"),2)
        self.assertIn("github.event_name == 'push' && contains(github.event.head_commit.message",source)
        self.assertIn("bash ./gradlew bundleRelease --no-daemon",source)
        self.assertIn("scripts/verify_diagnostic_aab.py",source)
        self.assertNotIn("gh release upload",source)
        self.assertNotIn("jarsigner",source)
        self.assertNotIn("install -m 0644 app/build/outputs/bundle",source)
        reviewed=source.split("name: Check reviewed-music AAB without distributing it",1)[1].split("      - name:",1)[0]
        self.assertIn('--version-code "$RELEASE_VERSION_CODE" --version-name "$RELEASE_VERSION_NAME"',reviewed)
        self.assertIn("scripts.test_aab_manifest",source)

    def test_reviewed_web_entry_is_compiled_only_after_reviewed_assembly(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        step=source.split("name: Compile reviewed Android music entry",1)[1].split("name: Stage optional",1)[0]
        self.assertIn("if: github.event_name == 'workflow_dispatch' && inputs.require_music_bundle",step)
        self.assertIn('SOUNDWORLD_REVIEWED_MUSIC_BUILD: "1"',step)
        self.assertLess(source.index("name: Assemble reviewed offline package"),source.index("name: Compile reviewed Android music entry"))
        self.assertLess(step.index("bun run build:android:web"),step.index("npx cap copy android"))
        self.assertIn("test -s dist-android/reviewed-music-web.json",step)
        config=(APK_WORKFLOW.parents[2]/"vite.android.config.ts").read_text()
        self.assertIn('process.env.SOUNDWORLD_REVIEWED_MUSIC_BUILD!=="1"',config)
        self.assertIn('"--require-complete"',config)
        self.assertIn('decoderStatus!=="verified-original"',config)
        main=(APK_WORKFLOW.parents[2]/"src/native/main.tsx").read_text()
        self.assertIn("if(__SW_REVIEWED_MUSIC_CALIBRATION__!==null)",main)
        self.assertLess(main.index("installNativeFermataAdapter()"),main.index("registerAdapters({engine:"))

    def test_required_music_flag_reaches_final_apk_verification(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        verify=source.split("name: Verify offline model and supported Android floor in built APK",1)[1].split("name: Compile unsigned diagnostic Android App Bundle",1)[0]
        self.assertIn("REQUIRE_MUSIC_BUNDLE:",verify)
        self.assertIn('verify_args+=(--require-music)',verify)
        self.assertIn('python3 scripts/verify_android_apk.py "${verify_args[@]}"',verify)
        self.assertLess(source.index('verify_args+=(--require-music)'),source.index("id: publish_diagnostic_apk"))

    def test_music_abi_filter_is_bound_to_staged_verified_package(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        gate='if [[ -f android/app/src/main/assets/offline-music/manifest.json ]]; then'
        native=(APK_WORKFLOW.parents[2]/"scripts/install_android_native_host.sh").read_text()
        call="run: bash scripts/install_android_native_host.sh"
        self.assertEqual(native.count("abiFilters.add('arm64-v8a')"),1)
        self.assertLess(source.index('node scripts/validate-offline-music-assets.mjs "${args[@]}"'),source.index(call))
        block=native.split(gate,1)[1].split("\nfi",1)[0]
        self.assertIn("abiFilters.clear()",block)
        self.assertIn("abiFilters.add('arm64-v8a')",block)
        self.assertLess(source.index(call),source.index("name: Build debug APK"))

    def test_private_local_host_uses_same_native_install_after_review_and_stage(self):
        root=APK_WORKFLOW.parents[2]
        local=(root/"scripts/prepare_local_reviewed_host.sh").read_text()
        native=(root/"scripts/install_android_native_host.sh").read_text()
        self.assertIn("run: bash scripts/install_android_native_host.sh",APK_WORKFLOW.read_text())
        for script in (local,native):
            result=subprocess.run(["bash","-n"],input=script,text=True,capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr)
        ordered=("if [[ -e android || -L android ]]","require_review(ROOT,private_test=os.environ.get",
                 "cmp -s offline-music-review/manifest.json offline-music/manifest.json",
                 "node scripts/validate-offline-music-assets.mjs --require-complete",
                 "bun install --frozen-lockfile","SOUNDWORLD_REVIEWED_MUSIC_BUILD=1",
                 "test -s dist-android/reviewed-music-web.json","npx cap add android",
                 "npx cap sync android","--stage android/app/src/main --require-complete",
                 "bash scripts/install_android_native_host.sh")
        indices=[local.index(item) for item in ordered]
        self.assertEqual(indices,sorted(indices))
        self.assertNotIn("publish",local)
        self.assertNotIn("jarsigner",local)

    def test_reviewed_music_build_requires_fresh_bound_evidence_and_stays_private(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        assembly=source.split("name: Assemble reviewed offline package",1)[1].split("name: Stage optional",1)[0]
        self.assertIn("if [[ -e offline-music || -L offline-music ]]; then",assembly)
        self.assertIn('--mnn-evidence "$RUNNER_TEMP/fermata-arm64/evidence"',assembly)
        self.assertIn('--synth-evidence "$RUNNER_TEMP/sonivox-arm64/evidence"',assembly)
        for identifier in ("prepare_download","publish_diagnostic_apk"):
            section=source.split("id: "+identifier,1)[0].split("      - name:")[-1]
            self.assertIn("if: github.event_name != 'workflow_dispatch' || !inputs.require_music_bundle",section)
        self.assertIn("context=SoundWorld/ReviewedMusicBuild",source)

    def test_cloud_reviewed_apk_binds_preflight_manifest_to_verified_final_archive(self):
        source = APK_WORKFLOW.read_text(encoding="utf-8")
        selection = source.split("name: Select independently cleared MNN variant", 1)[1].split("name: Setup Bun", 1)[0]
        self.assertIn('print("manifest_sha256="+hashlib.sha256(raw).hexdigest())', selection)
        web = source.split("name: Compile reviewed Android music entry", 1)[1].split("name: Stage optional", 1)[0]
        self.assertIn("steps.reviewed_music_variant.outputs.manifest_sha256", web)
        self.assertLess(web.index("cmp -s offline-music-review/manifest.json offline-music/manifest.json"), web.index("bun run build:android:web"))
        verify = source.split("name: Verify offline model and supported Android floor in built APK", 1)[1].split("name: Compile unsigned diagnostic", 1)[0]
        self.assertIn("steps.reviewed_music_variant.outputs.manifest_sha256", verify)
        self.assertLess(verify.index("zipalign"), verify.index("receipt = require_selected_apk_review"))
        self.assertIn("playbackVerified=False, published=False", verify)
        self.assertIn("sha256sum --check /tmp/soundworld-verified-apk.sha256", verify)

    def test_text_only_build_is_explicitly_reviewed_and_uses_same_isolated_builder(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        selection=source.split("name: Select independently cleared MNN variant",1)[1].split("name: Restore reviewed model conversion",1)[0]
        for gate in ("preflight(data)","require_music_license_clearance()","require_candidate_variant_clearance(data,policy)","require_reviewed_velocity_calibration(data)"):
            self.assertIn(gate,selection)
        self.assertIn("inputs.require_music_bundle",selection)
        self.assertIn("steps.reviewed_music_variant.outputs.variant == 'ordinary'",source)
        self.assertIn("steps.reviewed_music_variant.outputs.variant == 'text-only'",source)
        self.assertIn('--text-only-receipt "$RUNNER_TEMP/text-only-review.json"',source)
        diagnostic=(APK_WORKFLOW.parent/"fermata-text-only-candidate.yml").read_text(encoding="utf-8")
        script=APK_WORKFLOW.parents[2]/"scripts/build_fermata_text_only_candidate.sh"
        for workflow in (source,diagnostic):
            self.assertIn("bash scripts/build_fermata_text_only_candidate.sh",workflow)
        result=subprocess.run(["bash","-n",str(script)],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertNotIn("GITHUB_ENV",script.read_text(encoding="utf-8"))
        self.assertNotIn("GITHUB_PATH",script.read_text(encoding="utf-8"))

    def test_android_cli_archive_cache_is_exact_and_verified_on_every_run(self):
        for workflow in (WORKFLOW, APK_WORKFLOW):
            source=workflow.read_text(encoding="utf-8")
            cache=source.split("name: Restore exact Android CLI archive",1)[1].split("- name:",1)[0]
            install=source.split("name: Install verified Android command-line tools",1)[1].split("- name:",1)[0]
            with self.subTest(workflow=workflow.name):
                self.assertIn("path: /tmp/android-cli.zip",cache)
                self.assertIn("key: android-cli-linux-15859902-sha256-4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583",cache)
                self.assertNotIn("restore-keys:",cache)
                self.assertIn("if ! test -f /tmp/android-cli.zip || ! echo",install)
                self.assertIn("rm -f /tmp/android-cli.zip",install)
                self.assertLess(install.rindex("sha256sum -c -"),install.index("unzip -q"))
                self.assertIn('"platforms;android-36" "build-tools;36.0.0" "platform-tools"',install)

    def test_fermata_cached_conversion_skips_only_unused_converter_install(self):
        workflow=APK_WORKFLOW.parent/"fermata-mnn.yml"
        source=workflow.read_text(encoding="utf-8")
        convert=source.split("  convert:",1)[1].split("  android-runtime:",1)[0]
        gate="if: steps.weights.outputs.cache-hit != 'true' || github.event_name == 'workflow_dispatch'"
        for name in ("Install official developer-side MNN","Fix and verify MNN converter ELF stack metadata"):
            step=convert.split("name: "+name,1)[1].split("      - ",1)[0]
            self.assertIn(gate,step)
        self.assertLess(convert.index("Verify cheap conversion contracts"),convert.index("Install official developer-side MNN"))
        verify=convert.split("name: Verify exact conversion bytes before reuse or saving",1)[1].split("      - ",1)[0]
        self.assertNotIn("if:",verify)
        self.assertIn("verify_conversion_files(",verify)
        self.assertLess(convert.index("Verify exact conversion bytes"),convert.index("Preserve converted weights"))
        self.assertIn("Render real MIDI using the same Sonivox code as Android",convert)
        self.assertIn("needs: [original-tokenizer, convert, android-runtime, android-synth, review-inventory]",source)

    def test_fresh_music_probe_uses_real_generation_not_saved_receipts(self):
        root=APK_WORKFLOW.parents[2]
        source=(APK_WORKFLOW.parent/"fermata-mnn.yml").read_text(encoding="utf-8")
        step=source.split("name: Generate fresh Fermata composition",1)[1].split("  android-runtime:",1)[0]
        self.assertIn("[fresh-music]",step)
        self.assertIn("scripts.fermata_fresh_host_pcm",step)
        self.assertIn("sonivox-host-build/soundworld-sonivox-host",step)
        script=(root/"scripts/fermata_fresh_host_pcm.py").read_text(encoding="utf-8")
        for required in ("--collect-sequence-evidence","fermata-render-original.ts","verify_conversion_files",
                         'report.get("pcmSha256")!=sha(pcm)','"playbackVerified":False'):
            self.assertIn(required,script)
        self.assertNotIn("src/test/fixtures",script)

    def test_fermata_velocity_json_is_actual_json_not_escaped_newline(self):
        source=(APK_WORKFLOW.parent/"fermata-mnn.yml").read_text(encoding="utf-8")
        block=next(body for body in shell_step_bodies(source) if "export-long-receipt" in body)
        commands="\n".join(line for line in block.splitlines() if "fermata-host-velocity.json" in line)
        with tempfile.TemporaryDirectory() as directory:
            result=subprocess.run(["bash","-e","-c",commands],env={**os.environ,"RUNNER_TEMP":directory},
                                  capture_output=True,text=True)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(json.loads((Path(directory)/"fermata-host-velocity.json").read_text()),
                             [4+8*i for i in range(16)])

    def test_reviewed_model_cache_miss_reconstructs_only_pinned_bytes(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        restore=source.split("name: Restore reviewed model conversion",1)[1].split("name: Setup Python for missing",1)[0]
        self.assertIn("id: reviewed_model",restore)
        rebuild=source.split("name: Reconstruct pinned INT8 model",1)[1].split("name: Verify selected reviewed model",1)[0]
        self.assertIn("steps.reviewed_model.outputs.cache-hit != 'true'",rebuild)
        self.assertIn("inputs.require_music_bundle",rebuild)
        self.assertIn("d407447ed56c4121a11ccbd266dc184ca1ead0c2",rebuild)
        self.assertIn("prepare_fermata_mnn.py",rebuild)
        self.assertNotIn("actions/cache/save",rebuild)
        check=source.split("name: Verify selected reviewed model",1)[1].split("name: Restore exact ARM64 MNN runtime",1)[0]
        self.assertIn("verify_conversion_files",check)
        self.assertIn("REVIEWED_MANIFEST_SHA256",check)
        self.assertIn('actual!=item["sha256"]',check)
        self.assertNotIn("cache-hit",check)

    def test_reviewed_native_cache_loss_recovers_exact_components_in_order(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        native=source.split("name: Restore exact ARM64 MNN runtime",1)[1].split("name: Assemble reviewed offline package",1)[0]
        self.assertIn("id: reviewed_mnn",native)
        self.assertIn("id: reviewed_synth",native)
        self.assertNotIn("fail-on-cache-miss:",native)
        self.assertNotIn("actions/cache/save",native)
        ordered=("name: Reconstruct reviewed Sonivox", "name: Verify recovered or cached Sonivox",
                 "name: Reconstruct reviewed ordinary ARM64 MNN", "name: Verify recovered or cached ordinary MNN",
                 "name: Rebuild exact independently cleared text-only MNN",
                 "name: Match all native music binaries")
        self.assertEqual(sorted(native.index(name) for name in ordered),
                         [native.index(name) for name in ordered])
        synth=native.split(ordered[0],1)[1].split(ordered[1],1)[0]
        self.assertIn("steps.reviewed_synth.outputs.cache-hit != 'true'",synth)
        self.assertIn("bash scripts/build_sonivox_arm64.sh",synth)
        self.assertIn('rm -rf -- "$RUNNER_TEMP/sw-android-sdk" "$RUNNER_TEMP/android-cli" "$RUNNER_TEMP/android-cli.zip"',synth)
        ordinary=native.split(ordered[2],1)[1].split(ordered[3],1)[0]
        self.assertIn("steps.reviewed_mnn.outputs.cache-hit != 'true'",ordinary)
        self.assertIn("variant == 'ordinary'",ordinary)
        self.assertIn("bash scripts/build_ordinary_fermata_arm64.sh",ordinary)
        for start,end,command in ((ordered[1],ordered[2],"scripts.verify_cached_sonivox_arm64"),
                                  (ordered[3],ordered[4],"scripts.verify_cached_fermata_arm64")):
            verify=native.split(start,1)[1].split(end,1)[0]
            self.assertIn(command,verify)
            self.assertNotIn("cache-hit",verify)
        binding=native.split(ordered[-1],1)[1]
        self.assertIn("REVIEWED_MANIFEST_SHA256",binding)
        self.assertIn("preflight(json.loads(raw))",binding)
        self.assertIn('digest(path)!=entry["sha256"]',binding)
        self.assertIn("instruments/sonivox-embedded-bank.json",binding)

    def test_ordinary_native_cache_reuses_only_exact_recipe_and_evidence(self):
        workflow=APK_WORKFLOW.parent/"fermata-mnn.yml"
        source=workflow.read_text(encoding="utf-8")
        native=source.split("  android-runtime:",1)[1].split("  android-synth:",1)[0]
        key=next(line.strip() for line in native.splitlines() if "key: fermata-arm64" in line)
        self.assertIn("evidence-v2-",key)
        for item in ("build_ordinary_fermata_arm64.sh","verify_cached_fermata_arm64.py","ndk_music_inventory.json","remaining_native_compiled_inventory.json"):
            self.assertIn(item,key)
        self.assertEqual(source.count(key),3)
        self.assertIn(key,APK_WORKFLOW.read_text(encoding="utf-8"))
        self.assertIn("if: steps.ordinary_runtime.outputs.cache-hit != 'true' || github.event_name == 'workflow_dispatch'",native)
        self.assertIn("python3 -m scripts.verify_cached_fermata_arm64",native)
        self.assertNotIn("restore-keys:",native)
        self.assertLess(native.index("Verify native cache evidence"),native.index("actions/cache/save@v4"))
        script=APK_WORKFLOW.parents[2]/"scripts/build_ordinary_fermata_arm64.sh"
        result=subprocess.run(["bash","-n",str(script)],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn("d407447ed56c4121a11ccbd266dc184ca1ead0c2",script.read_text(encoding="utf-8"))

    def test_sonivox_cache_keeps_signal_check_and_exact_native_evidence(self):
        source=(APK_WORKFLOW.parent/"fermata-mnn.yml").read_text(encoding="utf-8")
        native=source.split("  android-synth:",1)[1].split("  review-inventory:",1)[0]
        key=next(line.strip() for line in native.splitlines() if "key: sonivox-candidate" in line)
        self.assertIn("evidence-v2-",key)
        for name in ("build_sonivox_arm64.sh","verify_cached_sonivox_arm64.py","ndk_music_inventory.json","remaining_native_compiled_inventory.json"):
            self.assertIn(name,key)
        self.assertEqual(source.count(key),3)
        self.assertIn(key,APK_WORKFLOW.read_text(encoding="utf-8"))
        self.assertIn("if: steps.synth_runtime.outputs.cache-hit != 'true' || github.event_name == 'workflow_dispatch'",native)
        self.assertLess(native.index("pcm_signal_test.cpp"),native.index("Restore exact Sonivox runtime"))
        self.assertLess(native.index("Verify exact Sonivox cache"),native.index("actions/cache/save@v4"))
        self.assertNotIn("restore-keys:",native)
        script=APK_WORKFLOW.parents[2]/"scripts/build_sonivox_arm64.sh"
        result=subprocess.run(["bash","-n",str(script)],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn("d07f6b355fbdfe79d60f0cb9192cbd8a317737e7",script.read_text(encoding="utf-8"))

    def test_apk_status_distinguishes_build_verification_and_publication(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("id: build_debug_apk",source)
        self.assertIn("id: verify_debug_apk",source)
        self.assertIn("BUILD_RESULT: ${{ steps.build_debug_apk.outcome }}",source)
        self.assertIn("VERIFY_RESULT: ${{ steps.verify_debug_apk.outcome }}",source)
        body=next(b for b in shell_step_bodies(source) if "context=SoundWorld/APK" in b)
        classify=body.split("gh api --method POST",1)[0]+'\nprintf "%s:%s" "$state" "$context"\n'
        cases=[
            ("success","success","success","success","false","success:SoundWorld/APK"),
            ("failure","success","success","failure","false","failure:SoundWorld/APK"),
            ("success","success","skipped","success","false","error:SoundWorld/APK"),
            ("cancelled","success","success","skipped","false","error:SoundWorld/APK"),
            ("success","success","success","skipped","true","success:SoundWorld/ReviewedMusicBuild"),
            ("success","success","success","success","true","error:SoundWorld/ReviewedMusicBuild"),
        ]
        for job,build,verify,publish,reviewed,expected in cases:
            result=subprocess.run(["bash","-e","-c",classify],env={**os.environ,
              "JOB_RESULT":job,"BUILD_RESULT":build,"VERIFY_RESULT":verify,
              "PUBLICATION_RESULT":publish,"REVIEWED_MUSIC_BUILD":reviewed},
              capture_output=True,text=True,check=True)
            self.assertEqual(result.stdout,expected)

    def test_gradle_cache_is_exact_and_rate_limits_get_bounded_cooldown(self):
        source=APK_WORKFLOW.read_text(encoding="utf-8")
        cache=source.split("name: Restore exact Gradle dependency cache",1)[1].split("- name:",1)[0]
        self.assertIn("~/.gradle/caches/modules-2",cache)
        self.assertNotIn("restore-keys:",cache)
        for item in ("bun.lock","package.json","android/**/*.gradle","android/gradle/wrapper/gradle-wrapper.properties","android_build.yml"):
            self.assertIn(item,cache)
        build=source.split("name: Build debug APK with selected offline assets",1)[1].split("- name:",1)[0]
        self.assertIn("for attempt in 1 2 3",build)
        self.assertIn("status code 429",build)
        self.assertIn("sleep $((attempt * 60))",build)
        self.assertNotIn("--offline",build)
        self.assertIn("Gradle failed for a non-download reason",build)

    def test_exact_candidate_review_changes_trigger_technical_then_apk(self):
        android=APK_WORKFLOW.read_text(encoding="utf-8").split("  workflow_run:",1)[0]
        fermata=(APK_WORKFLOW.parent/"fermata-mnn.yml").read_text(encoding="utf-8").split("  workflow_dispatch:",1)[0]
        for path in ("scripts/fermata_compatible_review_input.py",
                     "docs/fermata-license-review/recovered-run-9/candidate-unapproved.json"):
            self.assertIn("      - '"+path+"'\n",android)
            self.assertIn("      - '"+path+"'\n",fermata)


    def test_music_draft_can_be_rebuilt_without_cache_or_new_commit(self):
        workflow=(APK_WORKFLOW.parent/"fermata-text-only-candidate.yml").read_text(encoding="utf-8")
        self.assertIn("music_draft_handoff:",workflow)
        self.assertIn("inputs.music_draft_handoff",workflow)
        self.assertIn("Скачать музыкальную APK SoundWorld AR",workflow)
        self.assertIn("github.repository == 'BauRP/pixel-perfect-replica' && github.ref == 'refs/heads/main'",workflow)
        self.assertNotIn("fail-on-cache-miss: true",workflow)
        restore=workflow.index("name: Restore exact original INT8 conversion")
        rebuild=workflow.index("name: Reconstruct pinned INT8 model on a candidate cache miss")
        actual=workflow.index("name: Build isolated ARM64 candidate")
        delivery=workflow.index("name: Save verified music test APK")
        self.assertLess(restore,rebuild)
        self.assertLess(rebuild,actual)
        self.assertLess(actual,delivery)
        cold=workflow[rebuild:actual]
        for value in ("steps.candidate_model.outputs.cache-hit != 'true'",
                      "Unexpected partial model directory", "d407447ed56c4121a11ccbd266dc184ca1ead0c2",
                      "patch_mnn_wheel_execstack.py", "prepare_fermata_mnn.py --mnn-source"):
            self.assertIn(value,cold)
        self.assertNotIn("actions/cache/save",cold)
        self.assertIn("inputs.music_draft_handoff",workflow[delivery:])
        self.assertIn("GH_TOKEN: ${{ github.token }}",workflow[delivery:])
        self.assertIn("--deliver-private",workflow[delivery:])

    def test_stable_music_handoff_path_does_not_rewrite_workflow_or_authorize_publication(self):
        root=APK_WORKFLOW.parents[2]
        marker="scripts/music-draft-handoff.txt"
        path="      - '"+marker+"'\n"
        android=APK_WORKFLOW.read_text(encoding="utf-8").split("  workflow_run:",1)[0]
        candidate=(APK_WORKFLOW.parent/"fermata-text-only-candidate.yml").read_text(encoding="utf-8")
        self.assertIn(path,android)
        self.assertIn(path,candidate.split("  workflow_dispatch:",1)[0])
        for other in ("fermata-mnn.yml","fermata-host-compare.yml"):
            self.assertNotIn(path,(APK_WORKFLOW.parent/other).read_text(encoding="utf-8"))
        self.assertRegex((root/marker).read_text(encoding="utf-8"),r"(?m)^source-code-commit: [a-f0-9]{40}$")
        delivery=candidate.split("name: Save verified music test APK",1)[1]
        self.assertIn("contains(github.event.head_commit.message, '[music-draft-handoff]')",delivery)
        self.assertIn("inputs.music_draft_handoff",delivery)
        self.assertIn("--source-commit \"$GITHUB_SHA\"",delivery)
        self.assertIn("--deliver-private",delivery)
        self.assertIn('d["downloadVerified"] is True',delivery)
        self.assertIn('d["published"] is False',delivery)

    def test_public_repo_builds_on_main_push_with_github_runner(self):
        source = APK_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("\n  push:\n", source)
        self.assertIn("branches: [main]", source)
        self.assertIn("paths-ignore:\n      - 'PROGRESS.md'", source)
        self.assertIn("workflow_dispatch:", source)
        self.assertIn("runs-on: ubuntu-latest", source)
        self.assertNotIn("blacksmith-", source)
        self.assertNotIn("SOUNDWORLD_RUNNER", source)
        self.assertIn("id: prepare_download", source)
        self.assertIn("scripts.test_upload_apk_external scripts.test_android_workflow_release_contract", source)
        self.assertNotIn("multi-cam-pov", source)


if __name__ == "__main__":
    unittest.main()
