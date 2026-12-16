"""Prevent a real Gradle compilation regression in the Capacitor activity.

Capacitor BridgeActivity.onResume() is PUBLIC. A protected override passes
TypeScript and Python UI tests, but cannot compile the Android APK.
The Gradle build remains the authoritative validation.
"""
from pathlib import Path
import re
import unittest
import tempfile
import struct
import xml.etree.ElementTree as ET
from scripts.configure_android_manifest import configure, A, ANDROID, PACKAGE, PERMISSIONS, SERVICES
from scripts.verify_compiled_android_manifest import verify_manifest
from scripts.configure_android_release_version import configure as configure_release_version, validate_version


MAIN = Path(__file__).resolve().parent.parent / "native/android/MainActivity.java"


class AndroidLifecycleContractTests(unittest.TestCase):
    def test_step_sensor_cannot_restart_after_activity_pause_or_destroy(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        start=source.split("private void startStepsOnWorker(PluginCall call,long revision)",1)[1].split("@PluginMethod",1)[0]
        self.assertLess(start.index("!currentStepCommand(revision)"),start.index("registerListener("))
        self.assertIn('stopStepsInternal();call.reject("Activity не активна")',start)
        pause=source.split("protected void handleOnPause()",1)[1].split("protected void handleOnDestroy()",1)[0]
        self.assertLess(pause.index("stepsLifecycleAllowed=false"),pause.index("queueStepsStop(null)"))
        destroy=source.split("protected void handleOnDestroy()",1)[1]
        self.assertIn("stepsDestroyed=true;stepsLifecycleAllowed=false",destroy)
        self.assertIn("if(!stepsDestroyed){stepsLifecycleAllowed=true;captureLifecycleAllowed=true;updateSensorForeground(true,true);}",source)

    def test_motion_worker_releases_activity_without_reviving_revoked_start(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        self.assertIn('new HandlerThread("SoundWorld-Motion")',source)
        self.assertEqual(source.count("SensorManager.SENSOR_DELAY_NORMAL,stepHandler)"),2)
        start=source.split("public void startSteps(PluginCall call)",1)[1].split("private void startStepsOnWorker",1)[0]
        self.assertLess(start.index("stepCommandRevision.get()"),start.index("stepHandler.post("))
        self.assertIn("if(stepStartQueued)",start)
        stop=source.split("private void queueStepsStop(",1)[1].split("private void completeStepsStop",1)[0]
        self.assertLess(stop.index("stepCommandRevision.incrementAndGet()"),stop.index("if(stepStopQueued)return"))
        self.assertIn("stepStopCalls.size()>=8",stop)
        self.assertIn("stepHandler.post(this::completeStepsStop)",stop)
        callback=source.split("public void onSensorChanged(SensorEvent event)",1)[1].split("@Override public void onAccuracyChanged",1)[0]
        self.assertIn("if(currentStepCommand(revision))notifyListeners",callback)
        self.assertIn("SoundWorldAmbientTexture.StepAccent.clear(activeStepCaptureEpoch)",callback)
        self.assertLess(callback.index("lastObservedStepNanos=event.timestamp"),callback.index("if(currentStepCommand(revision))notifyListeners"))
        pause=source.split("protected void handleOnPause()",1)[1].split("protected void handleOnDestroy()",1)[0]
        self.assertNotIn("stopStepsInternal()",pause)
        destroy=source.split("protected void handleOnDestroy()",1)[1]
        self.assertIn("closeStepWorker()",destroy)
        self.assertNotIn("stopStepsInternal()",destroy)
        close=source.split("private void closeStepWorker()",1)[1].split("private boolean stopStepsInternal()",1)[0]
        self.assertLess(close.index("queueStepsStop(null)"),close.index("quitSafely()"))

    def test_stationary_permission_revocation_and_diagnostic_recovery(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        watch=source.split("private boolean watchStepPermission(",1)[1].split("private final ArrayList<PluginCall> stepStopCalls",1)[0]
        self.assertIn("activeStepCaptureEpoch!=epoch",watch)
        self.assertIn("granted(Manifest.permission.ACTIVITY_RECOGNITION)",watch)
        self.assertIn("if(!permitted||!currentStepCommand(revision))",watch)
        self.assertIn("stepHandler.postDelayed(this,2000)",watch)
        release=source.split("private boolean stopStepsInternal()",1)[1].split("@Override",1)[0]
        self.assertLess(release.index("cancelStepPermissionWatch()"),release.index("unregisterListener(this)"))
        adapter=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        self.assertIn("receipt?.stopped===true",adapter)
        self.assertIn("diagnosticReleaseRequired[lane]=false",adapter)
        self.assertIn('if(!await recoverDiagnosticLane("microphone"))return releaseUnconfirmed()',adapter)
        self.assertIn('if(!await recoverDiagnosticLane("motion"))return releaseUnconfirmed()',adapter)

    def test_native_resource_pressure_revokes_speculative_music_only(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        self.assertIn("power.removeThermalStatusListener(thermal)",source)
        self.assertIn("context.unregisterComponentCallbacks(memory)",source)
        self.assertIn("registerResourcePressure();",source)
        self.assertIn("status>=PowerManager.THERMAL_STATUS_SEVERE",source)
        self.assertIn('result.put("powerSaveMode", power.isPowerSaveMode())',source)
        policy=(MAIN.parents[2]/"src/lib/sw/fermata-prefetch-policy.ts").read_text()
        self.assertIn("revision===pressureRevision",policy)
        self.assertIn("now-pressureAt<10_000",policy)
        session=(MAIN.parents[2]/"src/lib/sw/fermata-session.ts").read_text()
        self.assertIn("observeResourcePressure?.(health.invalidate)",session)
        self.assertIn("removePressureObserver?.()",session)
        self.assertIn("canPrefetch:()=>playbackGate.isOpen&&health.allows",session)

    def test_native_foreground_receipt_fences_both_sensor_streams(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        self.assertIn("private volatile long sensorForegroundStamp",source)
        self.assertIn("call.resolve(sensorForegroundReceipt(sensorForegroundStamp))",source)
        pause=source.split("protected void handleOnPause()",1)[1].split("protected void handleOnDestroy()",1)[0]
        self.assertLess(pause.index("captureLifecycleAllowed=false"),pause.index("updateSensorForeground(false,true)"))
        self.assertLess(pause.index("updateSensorForeground(false,true)"),pause.index("queueStepsStop(null)"))
        adapter=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        self.assertIn("receipt.revision>floor",adapter)
        self.assertIn("admittedStepCommand!==liveStepCommand",adapter)
        live=(MAIN.parents[2]/"src/lib/sw/fermata-live-inputs.ts").read_text()
        self.assertIn("nativeForeground&&",live)
        self.assertEqual(live.count("if(!foregroundReady)return;"),2)

    def test_microphone_start_and_emission_require_active_activity(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        for method in ("startAnalysis","startMicrophoneProbe","openCapture"):
            part=source.split("void "+method+"(",1)[1].split("}",1)[0]
            self.assertIn("!captureLifecycleAllowed || stepsDestroyed",part)
        current=source.split("private boolean currentCapture(",1)[1].split("}",1)[0]
        self.assertIn("captureLifecycleAllowed && !stepsDestroyed && epoch>=lastStopEpoch",current)
        pause=source.split("protected void handleOnPause()",1)[1].split("protected void handleOnDestroy()",1)[0]
        self.assertLess(pause.index("captureLifecycleAllowed=false"),pause.index("stopForLifecycle("))
        destroy=source.split("protected void handleOnDestroy()",1)[1]
        self.assertLess(destroy.index("captureLifecycleAllowed=false"),destroy.index("captureCommands.shutdown()"))

    def test_duplicate_mic_start_and_coalesced_stop_keep_exact_epoch_order(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        reserve=source.split("private void queueCaptureStart(",1)[1].split("private void openCapture(",1)[0]
        self.assertLess(reserve.index("captureStartQueued.compareAndSet(false, true)"),reserve.index("captureEpoch.incrementAndGet()"))
        self.assertLess(reserve.index("synchronized (captureStopQueueLock)"),reserve.index("captureEpoch.incrementAndGet()"))
        revoke=source.split("private void revokeCaptureEpoch()",1)[1].split("private void stopAsync(",1)[0]
        self.assertIn("synchronized (captureStopQueueLock)",revoke)
        self.assertIn("lastStopEpoch=captureEpoch.incrementAndGet()",revoke)
        stop=source.split("private void enqueueCaptureStop(",1)[1].split("private void revokeCaptureEpoch()",1)[0]
        self.assertLess(stop.index("activeCaptureEpoch < processedEpoch"),stop.index("lastStopEpoch>processedEpoch"))
        self.assertLess(stop.index("lastStopEpoch>processedEpoch"),stop.index("callbacks=new ArrayList<>(pendingStopCalls)"))

    def test_mic_startup_revalidates_vendor_fallback_and_atomic_publication(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        start=source.split("private void openCapture(",1)[1].split("private boolean currentCapture(",1)[0]
        self.assertIn("requireCaptureStartup(epoch);",start)
        self.assertIn("rec = null;\n          requireCaptureStartup(epoch);",start)
        self.assertIn("AudioDeviceInfo fallback = preferredInputDevice();\n          requireCaptureStartup(epoch);",start)
        self.assertLess(start.index("requireCaptureStartup(epoch);\n        recorder = rec;"),start.index("activeCaptureEpoch = epoch;"))
        publish=start.split("synchronized (captureStopQueueLock)",1)[1]
        self.assertLess(publish.index("epoch!=captureEpoch.get()"),publish.index("activeCaptureEpoch = epoch;"))
        self.assertLess(start.index("captureThread.start();"),start.index("if (!currentCapture(active,epoch)"))
        self.assertIn('stopProbeInternal();call.reject("Запуск микрофона отменён");return;',start)

    def test_musical_microphone_evidence_is_bound_to_confirmed_capture(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        self.assertEqual(source.count('data.put("captureEpoch",epoch);'),2)
        adapter=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        self.assertIn("admittedMicCommand=epoch",adapter)
        self.assertIn("activeLiveCaptureEpoch!==null&&e.captureEpoch===activeLiveCaptureEpoch&&admittedMicCommand===liveMicCommand",adapter)
        observe=adapter.split("function observeMicEvidence",1)[1].split("export function observeRawSound",1)[0]
        self.assertLess(observe.index("admitted&&!admitted(value)"),observe.index("floor=Math.max(floor,value.routeGeneration!)"))

    def test_live_sensor_release_owner_is_retained_until_ordered_receipt(self):
        source=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        for lane, method in (("microphone","Analysis"),("motion","Steps")):
            self.assertIn(f"diagnosticReleaseRequired.{lane}=true;\n              return native.start{method}()",source)
            self.assertIn(f"if(result?.stopped===true)diagnosticReleaseRequired.{lane}=false",source)
            self.assertIn(f'if(!await recoverDiagnosticLane("{lane}"))return releaseUnconfirmed()',source)
        self.assertIn("diagnosticReleaseRequired[lane]=true",source)
        self.assertIn("diagnosticReleaseRequired[lane]=false;return unavailable(message)",source)

    def test_cancelled_live_sensor_start_requires_confirmed_release(self):
        source=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        helper=source.split("async function cancelledSensorStart(",1)[1].split("const stopNativeDiagnostics",1)[0]
        self.assertIn("receipt?.stopped===true",helper)
        self.assertIn('code:"ERROR"',helper)
        self.assertIn('return cancelledSensorStart(()=>native.stopAnalysis()',source)
        self.assertIn('return cancelledSensorStart(()=>native.stopSteps()',source)
        self.assertIn('if(cancelled())return dispatched?await cleanupCancelled()',source)
        live=(MAIN.parents[2]/"src/lib/sw/fermata-live-inputs.ts").read_text()
        self.assertIn("adapters.activity.startCapture&&adapters.activity.stopCapture",live)
        self.assertIn('Promise.allSettled([microphone,motion])',live)
        self.assertIn('lifecycle.enqueueFor("microphone",startMic)',live)
        self.assertIn('lifecycle.enqueueFor("motion",startMotion)',live)
        self.assertIn('void lifecycle.enqueue(stopOwned)',live)
        self.assertIn('void reconcile(true)',live)
        self.assertEqual(source.count('diagnosticOperations.enqueueFor("microphone"'),2)
        self.assertEqual(source.count('diagnosticOperations.enqueueFor("motion"'),2)
        self.assertIn("diagnosticOperations.enqueue(stopNativeDiagnostics)",source)

    def test_failed_classifier_and_zero_reads_release_only_current_capture(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        read=source.split("private void readMic(",1)[1].split("private boolean currentInferenceRoute(",1)[0]
        self.assertIn("while (currentCapture(rec, epoch) && healthy.get())",read)
        self.assertIn("zeroNow-zeroReadSince>=5000",read)
        self.assertIn("if (recorder == rec) stopProbeInternal();",read)
        self.assertIn("if (currentCapture(rec,epoch)) sendError",read)
        stopped=source.split("private void stopProbeInternal()",1)[1].split("private void enqueueCaptureStop(",1)[0]
        self.assertIn('event.put("captureStopped",true)',stopped)
        self.assertIn('event.put("captureEpoch",stoppedCaptureEpoch)',stopped)
        self.assertLess(stopped.index("long stoppedCaptureEpoch=activeCaptureEpoch"),stopped.index("activeCaptureEpoch = -1"))

    def test_step_registration_and_release_preserve_uncertain_vendor_ownership(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        start=source.split("private void startStepsOnWorker(",1)[1].split("@PluginMethod",1)[0]
        self.assertLess(start.index("stepsReleasePending&&!stopStepsInternal()"),start.index("registerListener("))
        self.assertIn("stepsReleasePending=true;\n        listeningSteps=sensorManager.registerListener",start)
        fallback=start.split("if(!listeningSteps&&stepDetector.getType()",1)[1]
        self.assertLess(fallback.index("if(!stopStepsInternal())"),fallback.index("registerListener("))
        self.assertLess(fallback.index("!granted(Manifest.permission.ACTIVITY_RECOGNITION)"),fallback.index("registerListener("))
        release=source.split("private boolean stopStepsInternal()",1)[1].split("@Override",1)[0]
        self.assertLess(release.index("listeningSteps = false"),release.index("unregisterListener(this)"))
        self.assertLess(release.index("unregisterListener(this)"),release.index("stepsReleasePending=false"))
        self.assertIn("catch(RuntimeException error){return false;}",release)
        stop=source.split("private void completeStepsStop()",1)[1].split("private void closeStepWorker()",1)[0]
        self.assertLess(stop.index("released=stopStepsInternal()"),stop.index('result.put("stopped",true)'))
        self.assertIn("if(!released)pending.reject",stop)

    def test_native_motion_epoch_revokes_before_release_and_fences_evidence(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        start=source.split("private void startStepsOnWorker(",1)[1].split("@PluginMethod",1)[0]
        self.assertLess(start.index('if (!listeningSteps)'),start.index('activeStepCaptureEpoch=nextStepCaptureEpoch.incrementAndGet()'))
        self.assertIn('r.put("stepCaptureEpoch",confirmedEpoch)',start)
        release=source.split("private boolean stopStepsInternal()",1)[1].split("@Override",1)[0]
        self.assertLess(release.index("activeStepCaptureEpoch=0"),release.index('notifyListeners("stepCaptureEnded",ended)'))
        self.assertLess(release.index('notifyListeners("stepCaptureEnded",ended)'),release.index("unregisterListener(this)"))
        adapter=(MAIN.parents[2]/"src/lib/sw/native-sensors.ts").read_text()
        self.assertIn("result.stepCaptureEpoch<=lastEndedStepEpoch",adapter)
        self.assertIn("e?.stepCaptureEpoch!==activeLiveStepEpoch",adapter)
        live=(MAIN.parents[2]/"src/lib/sw/fermata-live-inputs.ts").read_text()
        self.assertIn("fault===stepsFaultVersion",live)
        self.assertIn("stepsReady&&stepsEndReady",live)

    def test_step_permission_revocation_releases_native_listener(self):
        source=(MAIN.parent/"SoundWorldSensorsPlugin.java").read_text()
        start=source.split("private void startStepsOnWorker(PluginCall call,long revision)",1)[1].split("@PluginMethod",1)[0]
        self.assertGreater(start.rindex("granted(Manifest.permission.ACTIVITY_RECOGNITION)"),start.index("registerListener("))
        self.assertIn('stopStepsInternal();call.reject("Разрешите физическую активность")',start)
        callback=source.split("public void onSensorChanged(SensorEvent event)",1)[1].split("int type=",1)[0]
        self.assertIn("!granted(Manifest.permission.ACTIVITY_RECOGNITION)",callback)
        self.assertIn("stopStepsInternal();return;",callback)

    def test_reviewed_release_version_is_explicit_and_configuration_is_atomic(self):
        self.assertEqual(validate_version("123","1.2.3-beta.1"),(123,"1.2.3-beta.1"))
        self.assertEqual(validate_version("2100000000","2.0"),(2100000000,"2.0"))
        for code,name in (("","1.0"),("0","1.0"),("01","1.0"),("2100000001","1.0"),("1",""),("1",'1.0";evil()'),("1","$HOME")):
            with self.subTest(code=code,name=name),self.assertRaises(ValueError):
                validate_version(code,name)
        with tempfile.TemporaryDirectory() as directory:
            gradle=Path(directory)/"build.gradle"
            original='android {\n    defaultConfig {\n        applicationId "kz.soundworld.ar"\n        versionCode 1\n        versionName "1.0"\n    }\n}\n'
            gradle.write_text(original)
            configure_release_version(gradle,"123","1.2.3")
            expected=original.replace("versionCode 1","versionCode 123").replace('"1.0"','"1.2.3"')
            self.assertEqual(gradle.read_text(),expected)
            configure_release_version(gradle,"123","1.2.3")
            self.assertEqual(gradle.read_text(),expected)
            for changed in (original.replace('versionName "1.0"','versionName externalValue'),original+'versionCode 2\n'):
                gradle.write_text(changed)
                with self.assertRaises(ValueError):
                    configure_release_version(gradle,"124","1.2.4")
                self.assertEqual(gradle.read_text(),changed)

    def test_reviewed_aab_version_configuration_precedes_build_without_touching_diagnostics(self):
        workflow=(MAIN.parents[2]/".github/workflows/android_build.yml").read_text()
        self.assertLess(workflow.index("name: Select independently cleared MNN variant"),workflow.index("name: Setup Bun"))
        self.assertLess(workflow.index("name: Validate explicit reviewed release version"),workflow.index("name: Setup Bun"))
        apply=workflow.split("name: Apply explicit version to generated Android host",1)[1].split("      - name:",1)[0]
        self.assertIn("inputs.require_music_bundle && inputs.build_release_format",apply)
        self.assertIn("--gradle android/app/build.gradle",apply)
        self.assertIn('version_args=(--version-code "$RELEASE_VERSION_CODE" --version-name "$RELEASE_VERSION_NAME")',workflow)

    def test_generated_manifest_is_idempotent_and_preserves_private_services(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"AndroidManifest.xml"
            path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.INTERNET"/><application android:label="original"><activity android:name=".MainActivity" android:exported="true"/></application></manifest>')
            configure(path)
            once=path.read_bytes()
            configure(path)
            self.assertEqual(path.read_bytes(),once)
            root=ET.parse(path).getroot()
            self.assertEqual({n.get(A+"name") for n in root.findall("uses-permission")},set(PERMISSIONS)|{"android.permission.INTERNET"})
            app=root.find("application")
            self.assertEqual(app.get(A+"label"),"original")
            self.assertEqual(app.find("activity").get(A+"exported"),"true")
            self.assertEqual({n.get(A+"name") for n in app.findall("service")},{"."+s for s in SERVICES})
            for service in app.findall("service"):
                self.assertEqual(service.get(A+"exported"),"false")
                self.assertEqual(service.get(A+"foregroundServiceType"),"mediaPlayback")
            self.assertFalse(app.findall("receiver"))

    def test_manifest_conflicts_fail_without_partial_write(self):
        for declaration in ('<service android:name=".SoundWorldPlaybackService" android:exported="true" android:foregroundServiceType="mediaPlayback"/>',
                            '<service android:name=".SoundWorldPlaybackService" android:exported="false" android:foregroundServiceType="mediaPlayback"><intent-filter/></service>'):
            with tempfile.TemporaryDirectory() as directory:
                path=Path(directory)/"AndroidManifest.xml"
                path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application>'+declaration+'</application></manifest>')
                before=path.read_bytes()
                with self.assertRaisesRegex(ValueError,"Conflicting private playback service"):
                    configure(path)
                self.assertEqual(path.read_bytes(),before)
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"AndroidManifest.xml"
            path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.RECORD_AUDIO" android:maxSdkVersion="32"/><application/></manifest>')
            before=path.read_bytes()
            with self.assertRaisesRegex(ValueError,"Conflicting permission"):
                configure(path)
            self.assertEqual(path.read_bytes(),before)

    def test_playback_service_cannot_be_isolated_from_bridge(self):
        for attribute in ('android:process=":other"','android:isolatedProcess="true"','android:externalService="true"'):
            with tempfile.TemporaryDirectory() as directory:
                path=Path(directory)/"AndroidManifest.xml"
                path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><service android:name=".SoundWorldPlaybackService" android:exported="false" android:foregroundServiceType="mediaPlayback" '+attribute+'/></application></manifest>')
                before=path.read_bytes()
                with self.assertRaisesRegex(ValueError,"Conflicting private playback service"):
                    configure(path)
                self.assertEqual(path.read_bytes(),before)

    def test_main_activity_cannot_be_disabled_or_in_another_process(self):
        for attrs in ('android:process=":other" android:exported="true"','android:enabled="false" android:exported="true"','android:exported="false"'):
            with tempfile.TemporaryDirectory() as directory:
                path=Path(directory)/"AndroidManifest.xml"
                path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><activity android:name=".MainActivity" '+attrs+'/></application></manifest>')
                before=path.read_bytes()
                with self.assertRaisesRegex(ValueError,"Conflicting Android MainActivity"):
                    configure(path)
                self.assertEqual(path.read_bytes(),before)

    def test_disabled_application_cannot_be_configured_for_release(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"AndroidManifest.xml"
            path.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:enabled="false"/></manifest>')
            before=path.read_bytes()
            with self.assertRaisesRegex(ValueError,"disabled Android application"):
                configure(path)
            self.assertEqual(path.read_bytes(),before)

    def test_all_android_build_paths_use_shared_manifest_configuration(self):
        root=MAIN.parents[2]
        for name in (".github/workflows/android_build.yml",".github/workflows/soundworld-android.yml","codemagic.yaml"):
            content=(root/name).read_text(encoding="utf-8")
            native=content
            if name==".github/workflows/android_build.yml":
                self.assertIn("run: bash scripts/install_android_native_host.sh",content)
                native=(root/"scripts/install_android_native_host.sh").read_text()
            self.assertIn("python3 scripts/configure_android_manifest.py android/app/src/main/AndroidManifest.xml",native)
            self.assertNotIn("text.replace('</application>'",native)
            self.assertIn('python3 -m scripts.verify_compiled_android_manifest "$apk"',content)

    def test_compiled_manifest_checks_actual_typed_service_attributes(self):
        # Minimal binary AXML fixture, not a real APK or device test.
        def fixture(exported=0,service_type=2,restricted=False,filter_present=False,
                    min_sdk=31,target_sdk=36,max_sdk=None,duplicate_sdk=False,app_enabled=None,service_enabled=None,
                    app_process=None,service_process=None,isolated=None,external=None,
                    activity_process=None,activity_enabled=None,activity_exported=0xffffffff,activity_count=1,
                    version_code=None,version_name=None,version_major=None):
            strings=[]
            chunks=[]
            def idx(s):
                if s is None:return 0xffffffff
                if s not in strings:strings.append(s)
                return strings.index(s)
            def start(name,attributes=()):
                attrs=b""
                for namespace,key,kind,value in attributes:
                    attrs+=struct.pack("<IIIHBBI",idx(namespace),idx(key),0xffffffff,8,0,kind,
                                       idx(value) if kind==3 else value)
                ext=struct.pack("<IIHHHHHH",idx(None),idx(name),20,20,len(attributes),0,0,0)
                chunks.append(struct.pack("<HHIII",0x102,16,16+len(ext)+len(attrs),1,0xffffffff)+ext+attrs)
            def end(name):
                chunks.append(struct.pack("<HHIIIII",0x103,16,24,1,0xffffffff,idx(None),idx(name)))
            root_attrs=[(None,"package",3,PACKAGE)]
            if version_code is not None:root_attrs.append((ANDROID,"versionCode",0x10,version_code))
            if version_name is not None:root_attrs.append((ANDROID,"versionName",3,version_name))
            if version_major is not None:root_attrs.append((ANDROID,"versionCodeMajor",0x10,version_major))
            start("manifest",root_attrs)
            sdk_attrs=[(ANDROID,"minSdkVersion",0x10,min_sdk),(ANDROID,"targetSdkVersion",0x10,target_sdk)]
            if max_sdk is not None:sdk_attrs.append((ANDROID,"maxSdkVersion",0x10,max_sdk))
            start("uses-sdk",sdk_attrs);end("uses-sdk")
            if duplicate_sdk:start("uses-sdk",sdk_attrs);end("uses-sdk")
            for permission in PERMISSIONS:
                attrs=[(ANDROID,"name",3,permission)]
                if restricted and permission==PERMISSIONS[0]:attrs.append((ANDROID,"maxSdkVersion",0x10,32))
                start("uses-permission",attrs);end("uses-permission")
            app_attrs=[] if app_enabled is None else [(ANDROID,"enabled",0x12,app_enabled)]
            if app_process is not None:app_attrs.append((ANDROID,"process",3,app_process))
            start("application",app_attrs)
            for _ in range(activity_count):
                activity_attrs=[(ANDROID,"name",3,".MainActivity"),(ANDROID,"exported",0x12,activity_exported)]
                if activity_process is not None:activity_attrs.append((ANDROID,"process",3,activity_process))
                if activity_enabled is not None:activity_attrs.append((ANDROID,"enabled",0x12,activity_enabled))
                start("activity",activity_attrs);end("activity")
            for service in SERVICES:
                attrs=[(ANDROID,"name",3,"."+service),(ANDROID,"exported",0x12,exported),
                       (ANDROID,"foregroundServiceType",0x11,service_type)]
                if service_enabled is not None:attrs.append((ANDROID,"enabled",0x12,service_enabled))
                if service_process is not None:attrs.append((ANDROID,"process",3,service_process))
                if isolated is not None:attrs.append((ANDROID,"isolatedProcess",0x12,isolated))
                if external is not None:attrs.append((ANDROID,"externalService",0x12,external))
                start("service",attrs)
                if filter_present:start("intent-filter");end("intent-filter")
                end("service")
            end("application");end("manifest")
            payload=b"";offsets=[]
            for s in strings:
                raw=s.encode("utf-8")
                offsets.append(len(payload))
                payload+=bytes((len(s),len(raw)))+raw+b"\0"
            payload+=b"\0"*((-len(payload))%4)
            start_at=28+4*len(strings)
            pool=struct.pack("<HHIIIIII",1,28,start_at+len(payload),len(strings),0,256,start_at,0)
            pool+=b"".join(struct.pack("<I",x) for x in offsets)+payload
            body=pool+b"".join(chunks)
            return struct.pack("<HHI",3,8,len(body)+8)+body
        self.assertTrue(verify_manifest(fixture()))
        self.assertTrue(verify_manifest(fixture(version_code=123,version_name="1.2.3"),(123,"1.2.3")))
        for kwargs,reason in (({},"version code"),({"version_code":124,"version_name":"1.2.3"},"version code"),
                              ({"version_code":123,"version_name":"1.2.4"},"version name"),
                              ({"version_code":123,"version_name":"1.2.3","version_major":1},"major version code")):
            with self.subTest(kwargs=kwargs),self.assertRaisesRegex(ValueError,reason):
                verify_manifest(fixture(**kwargs),(123,"1.2.3"))
        self.assertTrue(verify_manifest(fixture(app_enabled=0xffffffff)))
        self.assertTrue(verify_manifest(fixture(service_enabled=1)))
        self.assertTrue(verify_manifest(fixture(service_enabled=0xffffffff)))
        self.assertTrue(verify_manifest(fixture(app_process=PACKAGE,service_process=PACKAGE,isolated=0,external=0,activity_process=PACKAGE,activity_enabled=1)))
        for kwargs,reason in (({"activity_process":":other"},"MainActivity must use"),({"activity_enabled":0},"Disabled compiled MainActivity"),
                              ({"activity_exported":0},"MainActivity must be exported"),({"activity_count":0},"Missing or duplicate"),
                              ({"activity_count":2},"Missing or duplicate")):
            with self.subTest(kwargs=kwargs),self.assertRaisesRegex(ValueError,reason):
                verify_manifest(fixture(**kwargs))
        for kwargs,reason in (({"app_process":":other"},"application process"),({"service_process":":other"},"application process"),
                              ({"isolated":1},"isolatedProcess"),({"external":1},"externalService")):
            with self.subTest(kwargs=kwargs),self.assertRaisesRegex(ValueError,reason):
                verify_manifest(fixture(**kwargs))
        for kwargs,reason in (({"exported":0xffffffff},"must be private"),({"service_type":1},"mediaPlayback"),
                              ({"restricted":True},"restricted compiled permission"),({"filter_present":True},"intent filter"),
                              ({"min_sdk":30},"SDK range"),({"target_sdk":35},"SDK range"),
                              ({"max_sdk":36},"maximum SDK"),({"duplicate_sdk":True},"single compiled uses-sdk"),
                              ({"app_enabled":0},"Disabled or invalid compiled application"),
                              ({"service_enabled":0},"Disabled or invalid compiled playback service"),
                              ({"service_enabled":2},"Disabled or invalid compiled playback service")):
            with self.subTest(kwargs=kwargs),self.assertRaisesRegex(ValueError,reason):
                verify_manifest(fixture(**kwargs))
        with self.assertRaises(ValueError):
            verify_manifest(fixture()[:-1])

    def test_destroyed_playback_plugin_cannot_start_new_foreground_service(self):
        source=MAIN.with_name("SoundWorldPlaybackPlugin.java").read_text()
        destroy=source.split("protected void handleOnDestroy()",1)[1].split("@PluginMethod",1)[0]
        self.assertIn("destroyed=true;",destroy)
        start=source.split("public void start(PluginCall call)",1)[1].split("@PluginMethod",1)[0]
        self.assertEqual(start.count("if(destroyed)"),2)
        self.assertLess(start.rindex("if(destroyed)"),start.index("ContextCompat.startForegroundService"))
        self.assertNotIn("existing.readyForPcm()",start)
        self.assertIn("if(request<=0)",start)
        self.assertLess(start.index("Lifecycle.State.RESUMED"),start.index("reserveStartRequest()"))

    def test_actual_microphone_read_is_bounded_and_revalidates_native_owner(self):
        source=MAIN.with_name("SoundWorldSensorsPlugin.java").read_text()
        route=source.split("public void actualMicrophone(PluginCall call)",1)[1].split("public void startSteps",1)[0]
        self.assertLess(route.index("routeReadPending.compareAndSet(false,true)"),route.index("routeWorker.execute("))
        self.assertLess(route.index("routeWorker.execute("),route.index("synchronized(captureLock)"))
        self.assertIn("epoch==requestedEpoch&&currentCapture(active,epoch)",route)
        self.assertLess(route.index("active.getRoutedDevice()"),route.index("recording=currentCapture(active,epoch)"))
        self.assertIn("generation!=micRouteGeneration.get())routed=null",route)
        self.assertIn("finally{routeReadPending.set(false);}",route)
        self.assertIn('r.put("routeConfirmed",recording&&routed!=null',route)
        stop=source.split("private void enqueueCaptureStop(",1)[1].split("private void revokeCaptureEpoch()",1)[0]
        self.assertLess(stop.index("pendingStopCalls.size()>=8"),stop.index("pendingStopCalls.add(call)"))
        revoke=source.split("private void stopAsync(",1)[1].split("public void stopMicrophoneProbe",1)[0]
        self.assertLess(revoke.index("revokeCaptureEpoch();"),revoke.index("enqueueCaptureStop(call);"))

    def test_input_route_requests_are_coalesced_and_recheck_current_recorder(self):
        source=MAIN.with_name("SoundWorldSensorsPlugin.java").read_text()
        route=source.split("private void scheduleLatestInputRoute()",1)[1].split("private volatile ExecutorService powerWorker",1)[0]
        self.assertLess(route.index("routeUpdatePending.compareAndSet(false,true)"),route.index("routeWorker.execute("))
        self.assertLess(route.index("revision!=routeUpdateRevision.get())return;"),route.index("active.setPreferredDevice("))
        self.assertIn("recorder!=active",route)
        self.assertIn("!currentCapture(active,epoch)",route)
        self.assertIn("stepsDestroyed||!captureLifecycleAllowed",route)
        self.assertIn("private volatile boolean captureLifecycleAllowed = false;",source)
        self.assertIn("private volatile boolean stepsLifecycleAllowed = false;",source)
        load=source.split("@Override public void load()",1)[1].split("private boolean hasYamnetAsset()",1)[0]
        self.assertLess(load.index("Lifecycle.State.RESUMED"),load.index("stepsLifecycleAllowed=resumed;captureLifecycleAllowed=resumed;"))
        pause=source.split("protected void handleOnPause()",1)[1].split("protected void handleOnDestroy()",1)[0]
        self.assertLess(pause.index("routeUpdateRevision.incrementAndGet()"),pause.index("stopForLifecycle("))
        self.assertIn("routeUpdatePending.set(false);",route)
        self.assertIn("if(revision!=routeUpdateRevision.get())scheduleLatestInputRoute();",route)

    def test_destroyed_playback_plugin_rechecks_owner_after_decoding(self):
        source=MAIN.with_name("SoundWorldPlaybackPlugin.java").read_text()
        append=source.split("public void appendPcm(PluginCall call)",1)[1].split("@PluginMethod",1)[0]
        self.assertLess(append.index("Base64.decode"),append.index("if(destroyed||SoundWorldPlaybackService.current()!=service)"))
        self.assertLess(append.index("if(destroyed||SoundWorldPlaybackService.current()!=service)"),append.index("service.offerPcm("))
        self.assertIn("if(!transferred&&pcm!=null)java.util.Arrays.fill",append)
        status=source.split("public void status(PluginCall call)",1)[1]
        self.assertLess(status.index("if(destroyed)"),status.index("SoundWorldPlaybackService.current()"))
        self.assertIn("if(destroyed||!observingStops)return;",source)

    def test_retained_pause_preserves_track_and_packet_cursor(self):
        source=MAIN.with_name("SoundWorldPlaybackService.java").read_text()
        hold=source.split("public synchronized boolean retainAudioPause",1)[1].split("private boolean retainedRouteSafe",1)[0]
        self.assertIn("track.pause()",hold)
        self.assertNotIn(".flush()",hold)
        self.assertNotIn("pcmSessionId =",hold)
        resume=source.split("public synchronized boolean resumeRetainedAudio",1)[1].split("private synchronized boolean awaitRetainedResume",1)[0]
        self.assertLess(resume.index("!retainedRouteSafe(track)"),resume.index("track.play()"))
        self.assertIn("notifyAll()",resume)
        deadline="SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS"
        self.assertGreaterEqual(resume.count(deadline),4)
        self.assertIn(deadline,resume.split("checkPrivateOutputRoute(track,hadPrivateOutput,expectedSession);",1)[1].split("track.play()",1)[0])
        self.assertIn(deadline,resume.split("track.play()",1)[1].split("clearRetainedExpiry()",1)[0])
        self.assertIn("!retainedRouteSafe(track)",resume.split("track.play()",1)[1])
        self.assertIn("retainedPauseRevision",source)
        self.assertIn("retainedPauseRevision!=expectedPause",hold)
        self.assertLess(hold.index("track.pause()"),hold.index("playbackHead.observe(writtenFrames.get(),track.getPlaybackHeadPosition(),retainedPauseAt)"))
        self.assertIn("playedFrames.set(playbackHead.playedFrames())",hold)
        self.assertIn("head=playbackHead",source)
        self.assertIn("idleHandler.postDelayed(retainedExpiry,RETAINED_PAUSE_TIMEOUT_MS)",hold)
        repeated=hold.split("if(retainedPause){",1)[1].split("return true;",1)[0]
        self.assertIn("SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS",repeated)
        self.assertIn("pauseAudio();stopSelf();return false;",repeated)
        self.assertIn("clearRetainedExpiry()",resume)
        self.assertIn("wait(Math.min(left,250L))",source)
        self.assertIn("if(retainedPause)return EnqueueResult.BACKPRESSURE",source)
        self.assertIn("retainedPause=false;retainedPauseAt=0;notifyAll()",source)

    def test_destroyed_playback_plugin_cannot_revoke_recreated_activity(self):
        source=MAIN.with_name("SoundWorldPlaybackPlugin.java").read_text()
        for method in ("pause","stop"):
            command=source.split("public void "+method+"(PluginCall call)",1)[1].split("@PluginMethod",1)[0]
            self.assertEqual(command.count("if(destroyed)"),2)
            self.assertLess(command.rindex("if(destroyed)"),command.index("revokeStartRequests()"))

    def test_capacitor_onresume_override_is_public(self):
        src = MAIN.read_text(encoding="utf-8")
        self.assertRegex(src, r"@Override\s+public\s+void\s+onResume\s*\(\s*\)")
        self.assertIn("super.onResume();", src)

    def test_actual_output_route_and_focus_are_session_scoped(self):
        src = MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        self.assertIn("expectedSession<=0||pcmSessionId!=expectedSession",src)
        self.assertIn("mustStopForOutputRoute(hadPrivateOutput.get(),hasPrivate,hasPublic)",src)
        self.assertIn("if(Build.VERSION.SDK_INT>=36)",src)
        self.assertIn("track.getRoutedDevices()",src)
        self.assertIn(".setWillPauseWhenDucked(true)",src)
        self.assertIn("},idleHandler).build()",src)
        self.assertIn("observedTrack.addOnRoutingChangedListener",src)
        self.assertIn("observedTrack.removeOnRoutingChangedListener",src)

    def test_pcm_hardware_wait_is_bounded_and_stop_revokes_writes(self):
        src = MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        self.assertIn("AudioTrack.WRITE_NON_BLOCKING",src)
        self.assertNotIn("AudioTrack.WRITE_BLOCKING",src)
        self.assertIn("STALLED_HARDWARE_WRITE_MS = 5_000L",src)
        self.assertIn("if(written==0)",src)
        self.assertIn("Thread.sleep(HARDWARE_RETRY_MS)",src)
        self.assertIn("at+=written;",src)
        self.assertIn("!currentStartRequest(activeStartRequest)",src)

    def test_music_notification_reflects_only_current_real_writer(self):
        src = MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        self.assertIn("public synchronized void pauseAudio()",src)
        self.assertIn("actualPlayback!=playing||paused.get()",src)
        self.assertIn("pcmSessionId!=expectedSession||session!=currentSession",src)
        self.assertIn('manager.notify(NOTIFICATION_ID,notification(playing?',src)
        self.assertIn('"Воспроизведение музыки":retainedPause?"Пауза":"Ожидание настоящего аудио"',src)
        self.assertIn("!paused.get() && !retainedPause",src)

    def test_system_pause_does_not_destroy_a_confirmed_hold(self):
        src=MAIN.with_name("SoundWorldPlaybackService.java").read_text()
        self.assertIn("onPause(){pauseFromSystem(expectedSession);}",src)
        self.assertIn("if(retainedPause||systemPauseDeadline!=0)return;",src)
        self.assertIn("else pauseFromSystem(pcmSessionId);",src)
        self.assertIn("if(expireSystemPause(expectedSession))return false;",src)
        self.assertIn("if(expireSystemPause(requestedSessionId))return EnqueueResult.UNAVAILABLE;",src)
        hold=src.split("public synchronized boolean retainAudioPause",1)[1].split("private boolean retainedRouteSafe",1)[0]
        self.assertLess(hold.index("track.pause()"),hold.rindex("if(expireSystemPause(expectedSession))return false;"))
        self.assertLess(hold.rindex("if(expireSystemPause(expectedSession))return false;"),hold.index("retainedPause=true;"))
        self.assertEqual(src.count("!outputWake.isHeld()||lastRealPcmAt-wakeRenewedAt>=60_000L"),2)
        self.assertEqual(src.count("awaitRetainedResume(expectedSession,routeTrack,outputWake)"),3)
        wait=src.split("private synchronized boolean awaitRetainedResume",1)[1].split("public synchronized void pauseAudio()",1)[0]
        self.assertLess(wait.index("while(retainedPause"),wait.index("outputWake.release()"))
        self.assertLess(wait.index("outputWake.release()"),wait.index("wait(Math.min(left,250L))"))
        self.assertIn("if(allowed&&slept&&outputWake!=null&&!outputWake.isHeld())",wait)
        self.assertIn("currentStartRequest(activeStartRequest)",wait)
        self.assertLess(wait.index("boolean allowed="),wait.index("outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS)"))
        self.assertIn("idleHandler.postDelayed(systemPauseExpiry,SYSTEM_PAUSE_TIMEOUT_MS)",src)
        self.assertIn("SYSTEM_PAUSE_TIMEOUT_MS=4_000L",src)
        self.assertIn("retainedPause=true;\n      clearSystemPauseRequest();",src)
        self.assertIn('r.put("systemPauseRequested",systemPauseDeadline!=0)',src)
        self.assertIn("if(!retainedPause)builder.addAction",src)
        self.assertIn("PendingIntent.getActivity(this,pcmSessionId,open,PendingIntent.FLAG_IMMUTABLE)",src)
        self.assertIn(".setContentIntent(openIntent)",src)
        self.assertIn('"Открыть приложение", openIntent',src)
        snapshot=src.split("public synchronized com.getcapacitor.JSObject statusSnapshot()",1)[1].split("public int bufferedChunks()",1)[0]
        self.assertLess(snapshot.index("expireSystemPause(pcmSessionId)"),snapshot.index('r.put("audible"'))
        self.assertIn("retainedPause&&SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS",snapshot)
        self.assertIn("retainedPause!=held||retainedPauseRevision!=phase",src)
        self.assertIn("PlaybackState.STATE_BUFFERING",src)
        self.assertIn("PlaybackState.STATE_STOPPED",src)

    def test_final_drain_requires_monotonic_hardware_head(self):
        src=MAIN.with_name("SoundWorldPlaybackService.java").read_text()
        drain=src.split("public synchronized boolean drained(int requested)",1)[1].split("public int measuredUnderruns",1)[0]
        self.assertIn("playbackHead.observe(written,track.getPlaybackHeadPosition(),now)",drain)
        self.assertIn("playedFrames.set(playbackHead.playedFrames())",drain)
        self.assertIn("return playbackHead.playedFrames()==written;",drain)
        self.assertNotIn("pendingHardwareFrames()",drain)

    def test_playing_requires_hardware_head_progress(self):
        src = MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        self.assertIn("head.observe(written,track.getPlaybackHeadPosition(),now)",src)
        self.assertIn("head.playing(written,now)&&track.getPlayState()==AudioTrack.PLAYSTATE_PLAYING",src)
        self.assertIn("if(head.stalled(now))",src)
        self.assertIn("actualPlayback=playing;publishState(playing)",src)

    def test_native_model_stop_precedes_vendor_audio_calls(self):
        src = MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        pause=src.split("public synchronized void pauseAudio()",1)[1].split("public boolean readyForPcm()",1)[0]
        self.assertLess(pause.index("pcmSessionId = 0"),pause.index("revokeNativeMusic(stoppedSession)"))
        self.assertLess(pause.index("revokeNativeMusic(stoppedSession)"),pause.index("activeTrack.pause()"))
        revoke=src.split("private void revokeNativeMusic",1)[1].split("private void announceStopped",1)[0]
        self.assertIn("observer.stopped(stoppedSession)",revoke)
        self.assertNotIn("idleHandler.post",revoke)

    def test_optional_media_observation_cannot_break_audio_or_hold(self):
        src=MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        publication=src.split("private synchronized void publishState(boolean playing)",1)[1].split("private void clearRetainedExpiry",1)[0]
        self.assertIn("try{publishStateInternal(playing);}",publication)
        self.assertIn("catch(RuntimeException|OutOfMemoryError ignored){}",publication)
        self.assertIn("catch(RuntimeException|OutOfMemoryError ignored){/* Audio ownership is unchanged. */}",publication)
        self.assertIn("actualPlayback=playing;publishState(playing)",src)

    def test_failed_start_and_destroy_do_not_retain_service_owner(self):
        src=MAIN.with_name("SoundWorldPlaybackService.java").read_text(encoding="utf-8")
        startup=src.split("public synchronized int onStartCommand(",1)[1].split("public synchronized EnqueueResult offerPcm(",1)[0]
        self.assertIn("catch (OutOfMemoryError exhausted)",startup)
        self.assertIn("recordStartupFailure(requestedStart,lastAudioError)",startup)
        self.assertIn("try{pauseAudio();}finally{stopSelf(startId);}",startup)
        destroy=src.split("public void onDestroy()",1)[1].split("public IBinder onBind",1)[0]
        self.assertIn("try{releaseSessionUnplug();}",destroy)
        self.assertIn("try{releaseMediaSession();}",destroy)
        self.assertIn("if(active==this)active=null;",destroy)
        self.assertNotIn("WRITER_OWNER.compareAndSet",destroy)
        pause=src.split("public synchronized void pauseAudio()",1)[1].split("public boolean readyForPcm()",1)[0]
        self.assertIn("try {activeTrack.pause();} catch(RuntimeException|OutOfMemoryError ignored)",pause)
        self.assertIn("try {activeTrack.flush();} catch(RuntimeException|OutOfMemoryError ignored)",pause)

    def test_webview_geometry_is_measured_not_guessed(self):
        src = MAIN.read_text(encoding="utf-8")
        self.assertIn("web.getLocationOnScreen(origin);", src)
        self.assertIn("web.getWidth()", src)
        self.assertIn("web.getHeight()", src)
        self.assertIn("logMeasuredWebView", src)
        self.assertIn("isDestroyed()", src)


if __name__ == "__main__":
    unittest.main()
