"""Native Fermata package gate: fail closed, never fabricate generated music."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]
def src(path):return (ROOT/path).read_text(encoding="utf-8")

def native_install_src(path):
    source=src(path)
    if path==".github/workflows/android_build.yml":
        assert "run: bash scripts/install_android_native_host.sh" in source
        return src("scripts/install_android_native_host.sh")
    return source

class FermataNativeContract(unittest.TestCase):
    def test_cold_inference_overlaps_only_verified_synth_library_preparation(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        warm=native.split("private void warmSonivoxForFirstInference(",1)[1].split("@PluginMethod public void renderMidi(",1)[0]
        self.assertIn("request.audioSessionId!=0",warm)
        self.assertIn("synthWorker.execute",warm)
        self.assertIn("generationCancellation.get()!=request",warm)
        self.assertIn("ensureSonivoxLibrary(context,request.cancelled,expired)",warm)
        self.assertNotIn("call.resolve",warm)
        self.assertNotIn("renderSonivoxFile",warm)
        gate=native.split("private void ensureSonivoxLibrary(",1)[1].split("private void warmSonivoxForFirstInference(",1)[0]
        self.assertLess(gate.index("verifyNativeLibrary("),gate.index('System.loadLibrary("soundworld_sonivox")'))
        self.assertLess(gate.index('System.loadLibrary("soundworld_sonivox")'),gate.index("synthLibraryVerified=true"))
        generation=native.split("public void generateIds(",1)[1].split("public void cancelGeneration(",1)[0]
        self.assertLess(generation.index("warmSonivoxForFirstInference(request,generationStarted,timeoutMs)"),generation.index("output=generateMnnIdsGuarded("))
        render=native.split("public void renderMidi(",1)[1].split("public void cancelMidiRender(",1)[0]
        self.assertLess(render.index("ensureSonivoxLibrary(context,cancelled,()->false)"),render.index("actual=renderSonivoxFile"))

    def test_optional_capture_starts_only_inside_the_first_valid_model_request(self):
        session=src("src/lib/sw/fermata-session.ts")
        source=src("src/lib/sw/adaptive-midi-source.ts")
        request=session.split("const source=new AdaptiveMidiSource",1)[1].split("const renderer=",1)[0]
        schedule=src("src/lib/sw/optional-sensor-start.ts").split("export function createOptionalCaptureSchedule",1)[1]
        self.assertEqual(request.count("scheduleCapture();"),1)
        self.assertIn("if(firstSoundConfirmed)scheduleCapture();",request)
        self.assertIn("const startCaptureAfterFirstSound=captureSchedule.forComposition();",session)
        self.assertIn("if(played>0&&playbackGate.isOpen&&!firstSoundConfirmed)",session)
        self.assertLess(session.index("if(played>0&&playbackGate.isOpen&&!firstSoundConfirmed)"),session.index("startCaptureAfterFirstSound();"))
        self.assertEqual(session.count("startOptionalSensorCapture(onPrepared,"),1)
        self.assertIn("const scheduleCapture=captureSchedule.forComposition();",request)
        self.assertIn("if(scheduled||cancelled())return;",schedule)
        self.assertIn("if(!initial&&!shouldRecover())return;",schedule)
        self.assertIn("scheduled=true;initialScheduled=true;",schedule)
        self.assertIn("startOptionalSensorCapture(start,()=>cancelled()||(!initial&&!shouldRecover()))",schedule)
        resume=session.split("const playbackGate=new RetainedPlaybackGate",1)[1].split("const sessionOptions:",1)[0]
        self.assertIn("onSuspendCapture??(async()=>{})",resume)
        self.assertEqual(resume.count("startOptionalSensorCapture(onPrepared,()=>cancelled()||!playbackGate.isOpen)"),1)
        self.assertLess(resume.index("refreshHealth();"),resume.index("startOptionalSensorCapture(onPrepared,"))
        self.assertIn("},interrupt);",resume)
        self.assertLess(request.index("if(signal.aborted||cancelled())"),request.index("scheduleCapture();"))
        self.assertIn("createOptionalCaptureSchedule(onPrepared,()=>cancelled()||!playbackGate.isOpen",session)
        self.assertIn("!captureAttempted&&pendingLiveClose!==undefined",session)
        self.assertIn("!live.inputs.currentSettings().musicOnlyMode",session)
        self.assertIn("canRecover:canRecoverSensors",session)
        self.assertIn('if(stage==="синтез звука Sonivox")earlyCapture();',session)
        self.assertIn("pendingLiveClose===undefined&&canRecoverSensors()",session)
        self.assertIn("start:startCaptureAfterFirstSound",session)
        self.assertIn('receipt.ok&&receipt.value==="granted"',session)
        self.assertLess(source.index("const frozen:Readonly<MusicRequest>"),source.index("this.generator.generate(frozen"))

    def test_live_sensor_shutdown_precedes_audio_drain_and_cleanup(self):
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn('sessionAbort.signal.addEventListener("abort",stopCapture,{once:true})',session)
        self.assertIn("if(externalCancelled?.()===true||(deadline!==undefined&&(!Number.isFinite(deadline)||performance.now()>=deadline)))sessionAbort.abort()",session)
        self.assertLess(session.index("    stopCapture();"),session.index("const drained=await drainNativeAudioSink"))
        self.assertIn("options,prepareCapture,closeCurrent",session)
        self.assertIn("closed=true;capture.revoke();",session)
        self.assertIn("return live.close();",session)

    def test_mnn_jni_only_dynamic_abi_retains_native_evidence(self):
        cmake=src("native/android/fermata-mnn/CMakeLists.txt")
        exports=src("native/android/fermata-mnn/exports.map")
        cpp=src("native/android/fermata-mnn/fermata_mnn.cpp")
        workflow=src(".github/workflows/fermata-mnn.yml")
        self.assertIn("Java_kz_soundworld_ar_SoundWorldFermataPlugin_generateMnnIdsGuarded;",exports)
        self.assertIn("local:",exports)
        self.assertIn("*;",exports)
        self.assertEqual(cpp.count('extern "C" JNIEXPORT'),1)
        self.assertIn("--version-script=",cmake)
        self.assertIn("--gc-sections",cmake)
        self.assertIn("LINK_DEPENDS",cmake)
        self.assertIn("soundworld-link.map",cmake)
        self.assertIn("--why-extract",cmake)
        recipe=src("scripts/build_ordinary_fermata_arm64.sh")
        self.assertIn("bash scripts/build_ordinary_fermata_arm64.sh",workflow)
        self.assertIn('llvm-nm" -D --defined-only --format=posix',recipe)
        self.assertIn("d407447ed56c4121a11ccbd266dc184ca1ead0c2",recipe)
        self.assertIn("= Java_kz_soundworld_ar_SoundWorldFermataPlugin_generateMnnIdsGuarded",recipe)

    def test_embedded_bank_build_excludes_unreviewed_external_dls(self):
        from scripts.collect_native_music_evidence import require_embedded_bank_only
        for path in ("native/android/sonivox/CMakeLists.txt","scripts/sonivox-host/CMakeLists.txt"):
            self.assertIn("soundworld_embedded_bank_only()",src(path))
        cmake=src("native/android/sonivox/embedded-bank-only.cmake")
        self.assertIn("list(REMOVE_ITEM defs DLS_SYNTHESIZER)",cmake)
        self.assertIn("eas_mdls|eas_dlssynth",cmake)
        require_embedded_bank_only("sonivox",["arm-wt-22k/lib_src/wt_22khz.c"])
        for name in ("dls.h","dls2.h","eas_mdls.c","eas_dlssynth.c"):
            with self.assertRaisesRegex(ValueError,"Unreviewed external DLS"):
                require_embedded_bank_only("sonivox",["arm-wt-22k/lib_src/"+name])

    def test_registered_and_staged_in_all_workflows(self):
        self.assertIn("registerPlugin(SoundWorldFermataPlugin.class)",
                      src("native/android/MainActivity.java"))
        for path in ("codemagic.yaml",".github/workflows/android_build.yml",
                     ".github/workflows/soundworld-android.yml"):
            self.assertIn("cp native/android/SoundWorldFermataPlugin.java",native_install_src(path))
    def test_verified_local_package_not_fake_music(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        for text in ('offline-music/manifest.json', 'haster/Fermata-0.2B-v1',
                     'Alibaba/MNN', 'generationReady", false',
                     'new ArrayBlockingQueue<>(2)'):
            self.assertIn(text,native)
        self.assertNotIn("HttpURLConnection",native)
        self.assertNotIn("getExternalStorage",native)
    def test_native_libraries_can_be_staged_or_mapped_inside_apk(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("nativeLibraryDir",native)
        self.assertIn("new ZipFile(context.getApplicationInfo().sourceDir)",native)
        self.assertIn('apk.getEntry("lib/arm64-v8a/"+fileName)',native)

    def test_complete_package_requires_exact_original_codec_artifacts(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        for name in ("tokenizer/vocab.json","tokenizer/bpe.json","tokenizer/codec.json"):
            self.assertIn('rolePaths.contains("tokenizer:'+name+'")',native)
        self.assertIn("Original codec and vocabulary disagree",native)
        self.assertIn("cachedTokensById",native)
        validator=src("scripts/validate-offline-music-assets.mjs")
        self.assertIn('["tokenizer/codec.json","tokenizer"]',validator)
        self.assertIn("original codec and vocabulary differ",validator)

    def test_cancel_synthesis_without_waiting_for_render_queue(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("renderCancellation.compareAndSet(null,request)",native)
        self.assertIn("final java.util.concurrent.atomic.AtomicBoolean cancelled=request.cancelled;",native)
        self.assertIn("void cancelMidiRender(PluginCall call)",native)
        start=native.index("void cancelMidiRender(PluginCall call)")
        end=native.index("@PluginMethod public void bindMidiPcm",start)
        cancel=native[start:end]
        self.assertIn("if(active!=null&&active.id.equals(operationId))active.cancelled.set(true);",cancel)
        self.assertNotIn("synthWorker.execute",cancel)
        self.assertIn("CallBooleanMethod(cancelled,getFlag)",
                      src("native/android/sonivox/sonivox_pcm.cpp"))
        self.assertIn("await requestCancellation(()=>native.cancelMidiRender({operationId:request}))",
                      src("src/lib/sw/fermata-native.ts"))

    def test_raw_prefix_uses_exact_original_ids_and_context_bound(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn('call.getArray("prefixTokens")',native)
        self.assertIn('Invalid atomic prefix token',native)
        self.assertIn('input.length()>4095',native)
        self.assertIn('count>4095||count+maximum>4096',
                      src("native/android/fermata-mnn/fermata_mnn.cpp"))
        self.assertIn('prepareFermataPrefix(header,previous,maxTokens)',
                      src("src/lib/sw/fermata-native.ts"))

    def test_preparation_requires_complete_package_and_original_codec(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        start=native.index("public void prepareModel(")
        end=native.index("private static String hexDigest",start)
        prepare=native[start:end]
        self.assertIn('inspectPackage(context,cancelled).optBoolean("packageComplete",false)',prepare)
        self.assertLess(prepare.index("loadAtomicVocabulary(context,cancelled)"),
                        prepare.index("preparedModelDirectory!=null"))
        self.assertIn("maximum>4096-input.length()",native)

    def test_model_cancellation_keeps_single_native_owner(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("generationCancellation.compareAndSet(null,request)",native)
        self.assertIn("generationCancellation.compareAndSet(request,null)",native)
        self.assertIn("void cancelGeneration(PluginCall call)",native)
        cpp=src("native/android/fermata-mnn/fermata_mnn.cpp")
        self.assertIn("model->generate(std::min(chunk",cpp)
        self.assertIn("checkCancelled();",cpp)
        self.assertIn("MNN continuation made no progress",cpp)
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn('signal?.addEventListener("abort",cancel,{once:true})',adapter)
        self.assertIn("if(cancellation)await cancellation",adapter)

    def test_yamnet_checks_physical_route_before_returning_evidence(self):
        native=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn("actual.getId()==inputId&&actual.getType()==inputType",native)
        self.assertIn("scheduledGeneration, scheduledInputType, scheduledInputDeviceId, capturedAt",native)
        self.assertIn("System.currentTimeMillis()-capturedAt>12000",native)

    def test_thermal_protection_remains_active_during_real_inference(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("THERMAL_STATUS_CRITICAL&&!cancelled.get()",native)
        self.assertIn('systemStopReason.compareAndSet(null,"Fermata остановлена из-за перегрева устройства")',native)
        self.assertIn("power.addThermalStatusListener(Runnable::run,thermalListener)",native)
        self.assertIn("power.removeThermalStatusListener(thermalListener)",native)
        self.assertLess(native.index("power.addThermalStatusListener"),native.index("output=generateMnnIdsGuarded"))

    def test_power_mode_update_is_not_lost_during_refresh(self):
        native=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn("revision==powerModeRevision.get()",native)
        self.assertIn("revision!=powerModeRevision.get()",native)
        self.assertIn("powerModeRevision.incrementAndGet()",native)

    def test_embedded_bank_is_bound_to_reviewed_synth(self):
        validator=src("scripts/validate-offline-music-assets.mjs")
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("instruments/sonivox-embedded-bank.json",validator)
        self.assertIn("embedded.librarySha256!==synth.sha256",validator)
        self.assertIn('synthEntry.optString("sha256").equals(bank.optString("librarySha256"))',native)
        self.assertIn('roles.contains("synth-arm64") && embeddedBank',native)
        self.assertIn("bash scripts/build_sonivox_arm64.sh",src(".github/workflows/fermata-mnn.yml"))
        self.assertIn("embedded_bank_evidence.py",src("scripts/build_sonivox_arm64.sh"))
        self.assertIn("--bank-evidence",src(".github/workflows/android_build.yml"))

    def test_actual_route_revokes_old_environment(self):
        native=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn('changed.put("routeGeneration",changedGeneration)',native)
        self.assertIn('notifyListeners("audioRouteChanged",changed)',native)
        self.assertIn('!granted(Manifest.permission.RECORD_AUDIO))return false;',native)

    def test_read_loop_discards_mixed_route_samples_and_revoked_permission(self):
        native=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn("AudioDeviceInfo inputBefore=rec.getRoutedDevice()",native)
        self.assertIn("inputBefore.getId()!=newInputDeviceId",native)
        self.assertIn("if(!granted(Manifest.permission.RECORD_AUDIO))break;",native)
        self.assertIn("if(routeChanged||newInputDeviceId<0)continue;",native)
        adapter=src("src/lib/sw/native-sensors.ts")
        self.assertIn("routeFence.advanceGeneration(event.routeGeneration)",adapter)
        self.assertIn("return combineSensorObservers(unsubscribeSound,unsubscribeRoute);",adapter)
        self.assertIn("return combineSensorObservers(data,route);",adapter)
        self.assertIn("for(const unsubscribe of subscriptions){try{unsubscribe();}catch",adapter)
        self.assertIn("subscriptions.map(subscription=>subscription.ready??true)",adapter)

    def test_speculative_health_receipts_are_scoped_to_open_phase(self):
        session=src("src/lib/sw/fermata-session.ts")
        policy=src("src/lib/sw/fermata-prefetch-policy.ts")
        self.assertIn('phase?.phase==="open"?phase.version:undefined',session)
        self.assertIn("playbackGate.isOpen&&health.allows(",session)
        self.assertIn("requestedPhase===phase&&(pending||now-lastRequest<10_000)",policy)
        self.assertIn("currentPhase()===phase&&requestedPhase===phase",policy)
        self.assertIn("if(requestedPhase===phase)pending=false",policy)
        self.assertIn("healthPhase===phase&&now-pressureAt>=10_000",policy)
        self.assertIn("allowsFermataPrefetch(health,measuredAt,now,mode)",policy)

    def test_packaged_yamnet_and_all_music_apk_arm64_libraries_are_verified(self):
        verify=src("scripts/verify_android_apk.py")
        self.assertIn("4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf",verify)
        self.assertIn("with z.open(name) as model:",verify)
        self.assertIn('if unaligned:\n            raise ValueError("APK contains incompatible ARM64 libraries:',verify)
        self.assertIn('raise ValueError("APK ARM64 ZIP payload is not 16 KiB aligned:',verify)
        self.assertNotIn("if manifest_name in z.namelist() and unaligned:",verify)

    def test_background_notifications_and_restart_are_session_scoped(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        self.assertIn(".putExtra(EXTRA_SESSION,pcmSessionId)",service)
        self.assertIn("intent.getIntExtra(EXTRA_SESSION,0)",service)
        self.assertIn("java.util.UUID.randomUUID().toString()",service)
        self.assertEqual(service.count(".setIdentifier(PROCESS_ID+\":\"+pcmSessionId)"),3)
        self.assertEqual(service.count(".putExtra(EXTRA_PROCESS,PROCESS_ID)"),2)
        self.assertIn("!PROCESS_ID.equals(intent.getStringExtra(EXTRA_PROCESS))",service)
        self.assertIn("canStartFresh(writerActive.get())",service)
        self.assertIn("public synchronized int onStartCommand",service)

    def test_render_thermal_cancel_and_cleanup_fail_closed(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("power.addThermalStatusListener(Runnable::run,renderThermal)",native)
        self.assertIn("power.removeThermalStatusListener(renderThermal)",native)
        self.assertIn("if(renderedPcm!=null&&renderedPcm.exists()&&!renderedPcm.delete())return false;",native)
        self.assertIn("if(!clearRenderedFile()){",native)
        self.assertIn("SYNTH_OWNER.compareAndSet(this,null);",native)
        self.assertIn("Temporary MIDI could not be deleted",native)

    def test_sonivox_low_memory_cancels_only_current_render(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        render=native.split("android.app.ActivityManager renderMemory=",1)[1].split("public void cancelMi",1)[0]
        self.assertLess(render.index("if(initialMemory.lowMemory)"),render.index("actual=renderSonivoxFile"))
        self.assertLess(render.index("renderMemoryWatcher.scheduleWithFixedDelay"),render.index("actual=renderSonivoxFile"))
        watcher=render.split("renderMemoryWatcher.scheduleWithFixedDelay",1)[1].split("if(power!=null)",1)[0]
        self.assertIn("if(!renderObservationClosed.get()&&info.lowMemory&&!cancelled.get())",watcher)
        self.assertIn('resourceFailure.compareAndSet(null,"Недостаточно оперативной памяти для синтеза музыки")',watcher)
        self.assertLess(watcher.index("resourceFailure.compareAndSet"),watcher.index("cancelled.set(true)"))
        self.assertLess(render.index("renderMemoryWatcher.shutdownNow()"),render.index("call.resolve(response)"))
        self.assertLess(render.index("if(cancelled.get()||destroyed)",render.index("actual=renderSonivoxFile")),render.index("renderedPcm=output"))
        self.assertIn("if(output!=null)output.delete()",render)

    def test_first_sound_uses_one_absolute_play_deadline(self):
        engine=src("src/lib/sw/fermata-session-engine.ts")
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn("const started=performance.now();",engine)
        self.assertIn("startupStarted:started",engine)
        self.assertIn("startupDeadline:started+FIRST_SOUND_TIMEOUT_MS",engine)
        self.assertIn("firstSoundDeadline:current.startupDeadline",engine)
        self.assertLess(engine.index("if(expireStartup(current))return;"),engine.index("current.playedFrames=frames;"))
        self.assertIn("abort.signal.aborted||expireStartup(current)",engine)
        self.assertIn("Math.min(performance.now()+120_000,firstDeadline()??Infinity)",session)
        self.assertIn("Math.min(scoreDeadline,firstDeadline()??Infinity)",session)
        self.assertIn("if(played>0)firstHardwareConfirmed=true;",session)
        self.assertIn("firstHardwareConfirmed?undefined:options.firstSoundDeadline",session)
        self.assertIn("performance.now()>=deadline",session)

    def test_model_preparation_is_cancellable_and_exclusive(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn("preparationCancellation.compareAndSet(null,request)",native)
        self.assertIn("public void cancelPreparation(PluginCall call)",native)
        self.assertIn("hashFile(dest,cancelled)",native)
        self.assertIn("preparationCancellation.compareAndSet(request,null);",native)
        self.assertIn("if(ownsModel)MODEL_OWNER.unlock();",native)
        self.assertIn("native.cancelPreparation({operationId})",adapter)
        self.assertIn("prepareNativeFermataModel(preparationController.signal)",session)
        self.assertIn("abortPreparation();",session)

    def test_microphone_level_and_playback_state_are_session_scoped(self):
        sensors=src("native/android/SoundWorldSensorsPlugin.java")
        service=src("native/android/SoundWorldPlaybackService.java")
        self.assertIn('data.put("routeGeneration",levelGeneration)',sensors)
        self.assertGreaterEqual(sensors.count("currentInferenceRoute(rec,epoch,levelGeneration,newInputType,newInputDeviceId)"),3)
        self.assertIn("if(pcmSessionId!=expectedSession||audioTrack!=track||",service)
        self.assertIn("head.observe(written,track.getPlaybackHeadPosition(),now)",service)
        self.assertIn("if (!lastAudioError.isEmpty()) {",service)
        self.assertIn("try{pauseAudio();}finally{stopSelf();}",service)
        self.assertIn("catch (OutOfMemoryError exhausted)",service)
        self.assertIn('lastAudioError="Недостаточно оперативной памяти для аудиовыхода Android"',service)
        player=src("src/routes/index.tsx")
        self.assertIn("engine.observePlaybackState(position=>",player)
        self.assertIn('state==="PREPARING"&&hasPlayed?"Буферизация…"',player)
        self.assertIn("if(stage!==null)setHasPlayed(false)",player)


    def test_music_worker_allocation_failure_settles_exact_request(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        prepare=native.split("@PluginMethod public void prepareModel(",1)[1].split("@PluginMethod public void cancelPreparation",1)[0]
        self.assertIn("catch(OutOfMemoryError exhausted)",prepare)
        self.assertIn("preparedModelDirectory=null;",prepare.split("catch(OutOfMemoryError exhausted)",1)[1])
        self.assertIn("else call.reject(failure!=null?failure:",prepare)
        self.assertLess(prepare.index("MODEL_OWNER.unlock()"),prepare.index("else call.reject(failure!=null?failure:"))
        generate=native.split("@PluginMethod public void generateIds(",1)[1].split("@PluginMethod public void cancelGeneration",1)[0]
        self.assertIn('failure="Недостаточно оперативной памяти для генерации Fermata"',generate)
        self.assertLess(generate.index("MODEL_OWNER.unlock()"),generate.index("else if(response!=null)call.resolve(response)"))
        render=native.split("@PluginMethod public void renderMidi(",1)[1].split("@PluginMethod public void cancelMidiRender",1)[0]
        self.assertIn('cancelled.set(true);\n          failure="Недостаточно оперативной памяти для синтеза музыки"',render)
        self.assertIn("if(destroyed||cancelled.get())clearRenderedFile()",render)
        read=native.split("@PluginMethod public void readMidiPcm(",1)[1].split("@PluginMethod public void releaseMidiPcm",1)[0]
        self.assertIn("requestId.equals(renderedId)&&SYNTH_OWNER.get()==this",read)
        self.assertIn('call.reject("Недостаточно оперативной памяти для передачи звука")',read)
        self.assertIn("discardStoppedRenderedScore();",read)

    def test_render_receipt_follows_exact_reservation_cleanup(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        render=native.split("@PluginMethod public void renderMidi(",1)[1].split("@PluginMethod public void cancelMidiRender",1)[0]
        receipt=render.index("else if(response!=null)call.resolve(response)")
        cleanup=render.index("renderCancellation.compareAndSet(request,null)")
        self.assertLess(cleanup,receipt)
        self.assertLess(render.index("discardStoppedRenderedScore();"),receipt)
        self.assertLess(cleanup,render.index("if(failure!=null)call.reject(failure)"))
        self.assertIn("if(ownsRender)cancelled.set(true);",render)
        self.assertIn("destroyed||cancelled.get()||renderedRequest!=request",render)
        self.assertNotIn("call.resolve(result)",render)
        bind=native.split("@PluginMethod public void bindMidiPcm(",1)[1].split("@PluginMethod public void readMidiPcm",1)[0]
        self.assertIn("id.equals(renderedId)&&SYNTH_OWNER.get()==this",bind)
        self.assertIn("catch(OutOfMemoryError exhausted)",bind)
        release=native.split("@PluginMethod public void releaseMidiPcm(",1)[1].split("@PluginMethod public void inspect",1)[0]
        self.assertIn("catch(OutOfMemoryError exhausted)",release)
        self.assertIn("Недостаточно оперативной памяти для освобождения синтезатора",release)

    def test_lost_wav_begin_uses_exact_preallocated_recording_id(self):
        native=src("native/android/SoundWorldMusicLibraryPlugin.java")
        begin=native.split("@PluginMethod public void beginClip(",1)[1].split("@PluginMethod public void appendPcm(",1)[0]
        self.assertIn('call.getString("id")',begin)
        self.assertIn("!file.createNewFile()",begin)
        self.assertLess(begin.index("partial = file;"),begin.index("new RandomAccessFile(file"))
        self.assertIn("catch (OutOfMemoryError exhausted)",begin)
        append=native.split("@PluginMethod public void appendPcm(",1)[1].split("private void leShort",1)[0]
        self.assertIn("if(id.equals(recordingId))abortRecording()",append)
        self.assertIn("java.util.Arrays.fill(pcm,(byte)0)",append)
        adapter=src("src/lib/sw/native-music-library.ts")
        self.assertIn("native.beginClip({id,",adapter)
        self.assertIn("native.abortClip({id}),1000",adapter)
        self.assertIn("if(r?.id!==id)",adapter)
        self.assertIn("if(recordingOwner===owner)recordingOwner=null",adapter)
        self.assertIn('owner.phase="abandoned"',adapter)
        self.assertIn("receipt?.id!==id||receipt.released!==true",adapter)
        abort=native.split("@PluginMethod public void abortClip(",1)[1].split("@PluginMethod public void list(",1)[0]
        self.assertIn("if(matched)abortRecording()",abort)
        self.assertIn('result.put("released",!id.equals(recordingId))',abort)
        self.assertNotIn("clipFile(",abort)
        finish=native.split("@PluginMethod public void finishClip(",1)[1].split("private ArrayList<String> prune",1)[0]
        self.assertLess(finish.index("partial=null;recordingId=null;"),finish.index("call.resolve(r)"))
        self.assertIn("catch(OutOfMemoryError exhausted)",finish)

    def test_first_pcm_threshold_and_writer_release_survive_optional_ui_failure(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        writer=service.split("private void writeAudio()",1)[1].split("private synchronized void refreshPlaybackHead(",1)[0]
        self.assertIn("Math.min(12000,audioTrack.getBufferSizeInFrames())",writer)
        self.assertIn("audioTrack.getStartThresholdInFrames()>firstPacketFrames",writer)
        self.assertLess(writer.index("audioTrack.setStartThresholdInFrames(firstPacketFrames)"),writer.index("audioTrack.play()"))
        self.assertIn("try{publishState(false);}catch(RuntimeException|OutOfMemoryError ignored){}",writer)
        self.assertIn("try{pauseAudio();}finally{stopSelf();}",writer)
        self.assertIn("}finally{\n            writerActive.set(false);\n            WRITER_OWNER.compareAndSet(this,null);",writer)
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("const binding=track(native.bindMidiPcm",adapter)
        self.assertIn("await withNativeDeadline(()=>binding,5000)",adapter)
        self.assertIn("receipt?.bound!==true||receipt.renderId!==requestedId",adapter)
        self.assertIn("receipt.audioSessionId!==id||receipt.startRequestId!==startRequestId",adapter)
        native=src("native/android/SoundWorldFermataPlugin.java")
        bind=native.split("@PluginMethod public void bindMidiPcm(",1)[1].split("@PluginMethod public void readMidiPcm",1)[0]
        self.assertIn('receipt.put("bound",true);receipt.put("renderId",id)',bind)
        self.assertIn('receipt.put("audioSessionId",session);receipt.put("startRequestId",start)',bind)
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn('return {ok:false,code:"ERROR",message:bound.message}',session)
        self.assertIn("try{if(removeStopObserver)removeStopObserver();}catch",session)

    def test_lost_model_reply_requires_exact_inspector_release_proof(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        prepare=native.split("@PluginMethod public void prepareModel(",1)[1].split("@PluginMethod public void cancelPreparation",1)[0]
        generate=native.split("@PluginMethod public void generateIds(",1)[1].split("@PluginMethod public void cancelGeneration",1)[0]
        self.assertLess(prepare.index("MODEL_OWNER.unlock()"),prepare.index("lastFinishedPreparationId=operationId"))
        self.assertLess(generate.index("MODEL_OWNER.unlock()"),generate.index("lastFinishedGenerationId=operationId"))
        proof=native.split("@PluginMethod public void confirmModelOperationReleased(",1)[1].split("private void ensureSonivoxLibrary",1)[0]
        self.assertIn("inspector.execute",proof)
        self.assertIn("!id.equals(finished)||(active!=null&&id.equals(active.id))",proof)
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("!previous.signal?.aborted||!previous.operationId",adapter)
        self.assertIn("proof?.releasedOperationId!==operationId||proof.kind!==kind",adapter)
        self.assertIn("if(preparing===owner)preparing=null",adapter)
        self.assertIn("if(generationOwner===generation)generationOwner=null",adapter)
        session=src("src/lib/sw/fermata-session.ts")
        self.assertLess(session.index("await recoverAbandonedNativeModel(preparationController.signal)"),session.index("prepareNativeFermataModel(preparationController.signal)"))

    def test_lost_synth_reply_requires_exact_serial_release_proof(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        render=native.split("@PluginMethod public void renderMidi(",1)[1].split("@PluginMethod public void cancelMidiRender",1)[0]
        self.assertLess(render.index("discardStoppedRenderedScore();"),render.index("lastFinishedRenderOperationId=operationId;"))
        release=native.split("@PluginMethod public void releaseMidiPcm(",1)[1].split("@PluginMethod public void inspect",1)[0]
        self.assertIn("operationId.equals(lastFinishedRenderOperationId)",release)
        self.assertIn("observed&&(active==null||!operationId.equals(active.id))",release)
        self.assertLess(release.index("clearRenderedFile()"),release.index('receipt.put("releasedOperationId",operationId)'))
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("operationId!==requestedOperation",adapter)
        self.assertIn("confirmedRender||(needsProof&&pending===inFlight)",adapter)
        self.assertIn("confirmedRender=true;",adapter)
        self.assertIn("?.releasedOperationId!==request",adapter)
        self.assertIn("if(pending===inFlight)pending=null;",adapter)

    def test_temporary_audio_buffers_are_wiped_on_failure(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("}finally{java.util.Arrays.fill(bytes,(byte)0);}",native)
        self.assertIn("}finally{java.util.Arrays.fill(data,(byte)0);}",native)

    def test_input_hotplug_and_stop_revoke_queued_evidence(self):
        sensors=src("native/android/SoundWorldSensorsPlugin.java")
        adapter=src("src/lib/sw/native-sensors.ts")
        hotplug=sensors.split("if(inputChanged){",1)[1].split("}",1)[0]
        self.assertIn('event.put("routeGeneration",micRouteGeneration.incrementAndGet())',hotplug)
        self.assertIn("SoundWorldAmbientTexture.clear()",hotplug)
        self.assertLess(sensors.index("if(inputChanged){"),sensors.index('notifyListeners("audioRouteChanged", event)'))
        self.assertIn('event.put("routeGeneration",stoppedGeneration)',sensors)
        self.assertIn("acceptMicEvidence(value,floor,Date.now(),maxAge)",adapter)
        self.assertIn('observeMicEvidence<RawSound>("yamnet",12000',adapter)

    def test_media_session_callbacks_are_bound_to_actual_session(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        self.assertIn("createMediaSession(pcmSessionId)",service)
        self.assertIn("onPause(){pauseFromSystem(expectedSession);}",service)
        self.assertIn("if(retainedPause||systemPauseDeadline!=0)return;",service)
        session=src("src/lib/sw/fermata-session.ts")
        engine=src("src/lib/sw/fermata-session-engine.ts")
        self.assertIn('status.systemPauseRequested===true&&observedPhase.phase==="open"&&!cancelled()',session)
        self.assertIn("const result=await onSystemPause()",session)
        self.assertIn("()=>owner===current&&!abort.signal.aborted?retainedTransition(true,true)",engine)
        self.assertIn("const frames=confirmedPlaybackFrames(status,nativeSessionId)",session)
        self.assertIn("frames===null||frames<=0",session)
        self.assertIn('state==="PREPARING"&&(current.everAudible||system)',engine)
        self.assertIn("confirmFirstSound(current); // Matching hardware frames",engine)
        self.assertIn("current.everAudible=true;clearStartup(current);",engine)
        self.assertLess(engine.index("confirmFirstSound(current); // Matching hardware frames"),engine.index("for(const cb of [...playbackListeners])"))
        self.assertLess(session.index("onPlayedFrames?.(frames)"),session.index("const result=await onSystemPause()"))
        self.assertLess(session.index("if(playbackGate.stableState?.version!==observedPhase.version)return;"),session.index("const result=await onSystemPause()"))
        self.assertIn("onStop(){stopInterruptedSession(expectedSession);}",service)
        # Missing replies from a revoked phase cannot stop a fresh hold/resume.
        self.assertIn("if(missedPhaseVersion!==observedPhase?.version)",session)
        self.assertIn("playbackGate.stableState?.version===observedPhase.version&&++missed>=2",session)
        self.assertIn("if(!status){recordMiss();return;}",session)
        monitor=session.split("probePlayback=(early=false)=>{",1)[1].split("monitor=setInterval(probePlayback,1000);",1)[0]
        self.assertLess(monitor.index("if(observedPhase===null||checkingPhase===observedPhase.version)return;"),monitor.index("currentAudioSinkStatus()"))
        self.assertIn("checkingPhase=observedPhase.version;",monitor)
        self.assertIn("if(checkingPhase===observedPhase.version)checkingPhase=undefined;",monitor)
        self.assertIn("!cancelled()&&playbackGate.stableState?.version===observedPhase.version?",monitor)
        receipt=monitor.split("currentAudioSinkStatus():null).then(async status=>{",1)[1]
        self.assertLess(receipt.index("if(playbackGate.stableState?.version!==observedPhase.version)return;"),receipt.index("if(!status)"))
        self.assertLess(receipt.index("if(playbackGate.stableState?.version!==observedPhase.version)return;"),receipt.index("!matchesAuthorizedNativeAudioStatus(status)"))
        self.assertIn(".catch(recordMiss).finally",session)
        self.assertIn("if(!cancelled()&&playbackGate.stableState?.version===observedPhase.version)",session)
        self.assertIn("if(stateVersion!==version)break;",engine)
        # The revoked-START branch has a separate neutral foreground
        # notification. The real media notification still requires MediaSession.
        self.assertLess(service.index("createMediaSession(pcmSessionId)"),
                        service.index('startForeground(NOTIFICATION_ID, notification("Ожидание настоящего аудио")'))

    def test_original_vocab_bytes_are_pinned_at_export_staging_and_runtime(self):
        exporter=src("scripts/prepare_fermata_mnn.py")
        native=src("native/android/SoundWorldFermataPlugin.java")
        validator=src("scripts/validate-offline-music-assets.mjs")
        self.assertIn('shutil.copy2(original_vocab,mnn/"tokenizer/vocab.json")',exporter)
        self.assertIn("original vocabulary revision differs",validator)
        self.assertIn("Wrong original vocabulary revision",native)

    def test_generated_pcm_hardware_owner_and_wake_lock(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        plugin=src("native/android/SoundWorldPlaybackPlugin.java")
        self.assertIn("WRITER_OWNER.compareAndSet(null,this)",service)
        self.assertIn("WRITER_OWNER.compareAndSet(this,null)",service)
        self.assertIn("PowerManager.PARTIAL_WAKE_LOCK",service)
        self.assertIn("outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS)",service)
        self.assertIn("outputWake.isHeld())outputWake.release()",service)
        self.assertIn("if(!transferred&&pcm!=null)java.util.Arrays.fill",plugin)

    def test_yamnet_window_retains_capture_generation(self):
        sensors=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn("windowGeneration!=readGeneration||generationBefore!=readGeneration",sensors)
        self.assertIn("final long scheduledGeneration = readGeneration;",sensors)

    def test_recreated_activity_cannot_share_model_or_temporary_pcm(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertEqual(native.count("ownsModel=MODEL_OWNER.tryLock();"),2)
        self.assertEqual(native.count("if(ownsModel)MODEL_OWNER.unlock();"),2)
        self.assertIn("SYNTH_OWNER.compareAndSet(null,this)",native)
        self.assertIn("SYNTH_OWNER.get()!=this||renderedPcm==null",native)
        self.assertIn("@Override protected void terminated()",native)
        self.assertIn("SYNTH_OWNER.compareAndSet(SoundWorldFermataPlugin.this,null)",native)

    def test_native_synth_accepts_only_existing_instrumental_serializer(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertLess(native.index("SoundWorldSynthMidiPolicy.validate(bytes,frames)"),
                        native.index('midi=File.createTempFile("score-",".mid",dir)'))
        for path in ("codemagic.yaml",".github/workflows/android_build.yml",
                     ".github/workflows/soundworld-android.yml"):
            self.assertIn("cp native/android/SoundWorldSynthMidiPolicy.java",native_install_src(path))

    def test_runtime_requires_real_review_and_hash_verified_notice_coverage(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn('manifest.optString("reviewedBy").trim().isEmpty()',native)
        self.assertIn("noticePaths.containsAll(referencedNotices)",native)
        self.assertIn("noticeCovers(item.optString",native)
        self.assertIn("hasLicenseText(item.optString",native)
        self.assertIn('"Apache-2.0 AND MIT".equals(license)',native)
        self.assertIn('digest(evidence)).equals(item.optString("sha256"))',native)
        self.assertIn('out.put("packageComplete", (cancelled==null||!cancelled.get()) && reviewedEvidence && filesPresent',native)

    def test_yamnet_emits_strongest_distinct_labels(self):
        native=src("native/android/SoundWorldSensorsPlugin.java")
        self.assertIn("if(previous==null||score>previous)strongest.put(label,score)",native)
        self.assertIn("ranked.sort((a,b)->Float.compare(b.getValue(),a.getValue()))",native)
        self.assertIn("Math.min(3,ranked.size())",native)

    def test_noisy_receiver_is_owned_by_pcm_session(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        self.assertIn("registerSessionUnplug(pcmSessionId)",service)
        self.assertIn("stopInterruptedSession(expectedSession);",service)
        pause=service.split("public synchronized void pauseAudio()",1)[1].split("public boolean readyForPcm()",1)[0]
        self.assertLess(pause.index("pcmSessionId = 0;"),pause.index("releaseSessionUnplug();"))
        self.assertLess(pause.index("revokeNativeMusic(stoppedSession)"),pause.index("releaseSessionUnplug();"))

    def test_android_start_receipt_is_scoped_to_the_confirmed_service(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        plugin=src("native/android/SoundWorldPlaybackPlugin.java")
        bridge=src("src/lib/sw/native-pcm.ts")
        self.assertIn("if(!currentStartRequest(requestedStart))",service)
        self.assertIn("currentStartRequest(activeStartRequest)",service)
        self.assertIn("ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK",service)
        self.assertIn("public synchronized com.getcapacitor.JSObject statusSnapshot()",service)
        self.assertEqual(plugin.count("SoundWorldPlaybackService.revokeStartRequests();"),2)
        self.assertIn("status.startRequestId===startRequestId && status.readyForPcm",bridge)
        self.assertIn("confirmedNativeAudioStart(status,startRequestId)",bridge)
        self.assertIn("status.serviceActive===true",bridge)
        self.assertIn("status.acceptedFrames===0&&status.writtenFrames===0&&status.playedFrames===0",bridge)
        self.assertIn("if(performance.now()>=statusDeadline)break;",bridge)
        session=src("src/lib/sw/fermata-session.ts")
        self.assertLess(session.index("const vacant=await confirmNativeAudioReleased(()=>!cancelled()&&(!admit||admit()))"),session.index("openingAttempted=true;"))
        self.assertLess(session.index("if(!vacant.ok)return"),session.index("openingAttempted=true;"))
        before_start=session.split("const vacant=await confirmNativeAudioReleased(()=>!cancelled()&&(!admit||admit()))",1)[1].split("openingAttempted=true;",1)[0]
        self.assertIn("if(admit&&!admit())return revokedPcm();",before_start)
        self.assertEqual(session.count("if(removeStopObserver)removeStopObserver()"),1)
        optional=src("src/lib/sw/optional-sensor-start.ts")
        admission=optional.split("export function createOptionalCaptureAdmission",1)[1]
        self.assertLess(admission.index("waitForPreviousSensorCleanup(previous,controller.signal,()=>!recoverAllowed())"),admission.index("deps.confirmPreviousClose(previous)"))
        self.assertLess(admission.index("deps.confirmPreviousClose(previous)"),admission.index("if(current()&&!deps.previousClose())await deps.start()"))
        self.assertIn("if(pendingLiveClose!==previousClose)return false;",session)
        self.assertIn("live.activateMusic();",session)
        terminal=session.split("const closing=closeCurrent;",1)[1]
        self.assertIn("if(captureAttempted||!pendingLiveClose)pendingLiveClose=closing;",terminal)
        self.assertLess(terminal.index("pendingLiveClose=closing"),terminal.index("await waitForPreviousSensorCleanup(closing)"))
        self.assertLess(terminal.index("await waitForPreviousSensorCleanup(closing)"),terminal.index("if(pendingLiveClose===closing)pendingLiveClose=undefined"))
        gate=src("src/lib/sw/retained-playback-gate.ts")
        self.assertIn("waitForPreviousSensorCleanup(this.suspendCapture,this.closure.signal)",gate)
        self.assertLess(gate.index("const releaseSensors="),gate.index("const holdAudio=async"))
        self.assertIn("Promise.all([releaseSensors,holdAudio()])",gate)
        self.assertLess(session.index("session=createNativeGeneratedPcmSession(settings,genres)"),session.index("active=true;"))

        self.assertIn("stop:()=>openingAttempted?session.stop():Promise.resolve({ok:true,value:undefined})",session)

    def test_synth_requires_real_variable_pcm_and_mnn_total_deadline(self):
        synth=src("native/android/sonivox/sonivox_pcm.cpp")
        mnn=src("native/android/fermata-mnn/fermata_mnn.cpp")
        self.assertIn("signal.observe(out[out.size()-2],out.back())",synth)
        self.assertIn("if(!signal.complete(frames))",synth)
        self.assertIn("std::chrono::steady_clock::now()>=deadline",mnn)
        self.assertIn("if(!continued||continued->output_tokens.size()<=size)",mnn)

    def test_native_runtime_verifies_installed_library_bytes_before_loading(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        integrity=src("native/android/SoundWorldNativeLibraryIntegrity.java")
        for name,role,deadline in (("fermata_mnn","mnn-arm64","expired"),("sonivox","synth-arm64","expired")):
            self.assertLess(native.index('"libsoundworld_'+name+'.so","'+role+'",cancelled,'+deadline+')'),
                            native.index('System.loadLibrary("soundworld_'+name+'")'))
        self.assertEqual(native.count("SoundWorldNativeLibraryIntegrity.verify(in,size,expected,cancelled,expired)"),2)
        self.assertIn('apk.getEntry("lib/arm64-v8a/"+name)',native)
        self.assertIn("Native library integrity mismatch",integrity)
        self.assertIn("total!=size||!expected.equals(hex.toString())",integrity)
        self.assertIn("int n=in.read(buffer);\n      check(cancelled,expired);",integrity)
        self.assertIn("expired=()->android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs",native)
        for workflow in (".github/workflows/android_build.yml",".github/workflows/soundworld-android.yml"):
            source=src(workflow)
            self.assertIn("SoundWorldNativeLibraryIntegrityTest",source)
            self.assertIn('cp native/android/SoundWorldNativeLibraryIntegrity.java "$target/SoundWorldNativeLibraryIntegrity.java"',native_install_src(workflow))

    def test_rendered_pcm_read_requires_exact_completed_score(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn('renderedId=completedId',native)
        self.assertIn('!requestId.equals(renderedId)',native)
        self.assertIn('result.put("renderId",requestId)',native)
        self.assertIn('renderedId=null;',native)
        self.assertIn('native.readMidiPcm({fromFrame,frameCount,renderId:requestedId})',adapter)
        self.assertIn('receipt?.renderId!==requestedId',adapter)
        self.assertLess(adapter.index('const encoded=consumePreparedFermataMidi(score)'),adapter.index('synthOwner=owner;'))
        prepared=src("src/lib/sw/fermata-prepared-midi.ts")
        self.assertIn("encodeDecodedMidiFile(score,onScheduled)",prepared)
        self.assertIn("encodeDecodedMidiFile(score,onScheduled,expression)",prepared)
        self.assertIn("prepared.set(checked.value,{encoded,schedule})",prepared)
        self.assertIn("readPreparedFermataSchedule(score)??scheduleDecodedMidiNotes(score)",src("src/lib/sw/verified-midi-pcm-bridge.ts"))
        self.assertIn("prepared.delete(key)",prepared)
        self.assertIn("return encodeForNative(score)",prepared)
        self.assertIn("if(expression)return encodeForNative(score,undefined,expression)",prepared)
        self.assertIn("forkValidatedDecodedMidiScore(input)",prepared)
        self.assertIn("prepareFermataMidiForRender(part)",src("src/lib/sw/adaptive-midi-source.ts"))

    def test_native_cancel_release_and_pcm_offsets_are_scoped_to_score(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("active.id.equals(operationId)",native)
        self.assertIn("SYNTH_OWNER.get()==this&&operationId.equals(renderOwnerId)",native)
        self.assertIn("if(ownsRender&&SYNTH_OWNER.get()==this)",native)
        self.assertIn("Previous score has not been released",native)
        self.assertIn('result.put("fromFrame",from)',native)
        self.assertIn('result.put("frameCount",count)',native)
        self.assertIn("receipt.operationId!==requestedOperation",adapter)
        self.assertIn("receipt.fromFrame!==fromFrame||receipt.frameCount!==frameCount",adapter)
        self.assertIn("native.releaseMidiPcm({operationId:request})",adapter)

    def test_preparation_and_generation_cancel_and_receipts_are_scoped(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        for kind,method in (("preparation","Preparation"),("generation","Generation")):
            self.assertIn(f"RenderRequest active={kind}Cancellation.get();",native)
            self.assertIn(f"native.cancel{method}({{operationId}})",adapter)
        self.assertGreaterEqual(native.count("active.id.equals(operationId)"),3)
        receipt=src("src/lib/sw/fermata-generation-receipt.ts")
        self.assertIn("receipt?.operationId!==operationId",adapter)
        self.assertIn("receipt?.operationId!==operationId",receipt)
        self.assertIn("readNativeFermataGenerationReceipt(value,operationId,maxTokens)",adapter)
        self.assertIn("native.prepareModel({operationId,audioSessionId})",adapter)
        self.assertIn("diversity:sampling,maxPerformance,operationId",adapter)

    def test_stop_events_and_model_cache_keep_actual_session_boundaries(self):
        service=src("native/android/SoundWorldPlaybackService.java")
        plugin=src("native/android/SoundWorldPlaybackPlugin.java")
        adapter=src("src/lib/sw/native-pcm.ts")
        session=src("src/lib/sw/fermata-session.ts")
        model=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("int stoppedSession=pcmSessionId;",service)
        self.assertIn("announceStopped(stoppedSession,stoppedStart)",service)
        self.assertIn("int stoppedStart=activeStartRequest;",service)
        self.assertIn('event.put("startRequestId",startRequestId)',plugin)
        self.assertIn("event?.startRequestId!==start",adapter)
        pcm=service.split("public synchronized EnqueueResult offerPcm",1)[1].split("if(expireSystemPause",1)[0]
        self.assertIn("activeStartRequest!=requestedStart",pcm)
        for method in ("retainAudioPause","resumeRetainedAudio"):
            body=service.split("public synchronized boolean "+method,1)[1].split("return false;",1)[0]
            self.assertIn("activeStartRequest!=expectedStart",body)
        self.assertIn("service.offerPcm(pcm, requestedSessionId,requestedStart)",plugin)
        self.assertIn("service.retainAudioPause(requested,requestedStart)",plugin)
        self.assertIn("service.resumeRetainedAudio(requested,requestedStart)",plugin)
        self.assertIn("native.appendPcm({base64:encoded,sessionId,startRequestId})",adapter)
        append=adapter.split("export async function appendRealPcm(",1)[1].split("export function setNativeRetainedPause(",1)[0]
        self.assertLess(append.index("const packetDeadline=performance.now()+9000"),append.index("pcmWriteQueue.enqueue"))
        self.assertLess(append.index("if(admit&&!admit())return revokedPcm();"),append.index('if(!current())return unavailable("Музыкальная сессия остановлена до передачи PCM")'))
        self.assertLess(append.index('if(!current())return unavailable("Музыкальная сессия остановлена до передачи PCM")'),append.index("native.appendPcm("))
        self.assertIn('return result.ok&&!current()?unavailable("Музыкальная сессия уже остановлена"):result;',adapter)
        self.assertIn("receipt.startRequestId!==startRequestId",adapter)
        self.assertIn('notifyListeners("sessionStopped",event)',plugin)
        self.assertIn("final String stoppedReason=lastAudioError;",service)
        self.assertIn("observer.stopped(stoppedSession,stoppedStart,stoppedReason)",service)
        self.assertIn('event.put("reason",reason)',plugin)
        self.assertIn("onStop(id,typeof event.reason",adapter)
        self.assertIn("recordStartupFailure(requestedStart,lastAudioError)",service)
        self.assertIn("currentStartRequest(failure.request)",service)
        self.assertEqual(plugin.count("SoundWorldPlaybackService.appendStartupFailure(r)"),2)
        self.assertIn("while(performance.now()<statusDeadline)",adapter)
        self.assertNotIn("attempt<24",adapter)
        self.assertIn("nativeStartFailure(status,startRequestId)",adapter)
        self.assertIn("removeStopObserver(stopObserver)",plugin)
        self.assertIn("generation!==requestGeneration",adapter)
        self.assertIn("matchingPcmSession(id,event?.sessionId)",adapter)
        self.assertIn('removeStopObserver=observeNativeAudioStop((_id,reason)=>interrupt(reason))',session)
        self.assertIn("interruptionReason??=reason;interrupted=true;sessionAbort.abort()",session)
        self.assertIn('code:"ERROR",message:interruptionReason',session)
        self.assertNotIn("await observeNativeAudioStop(",session)
        self.assertIn('if(interruptionReason&&!options.signal?.aborted&&!externalCancelled?.()&&(!result.ok&&result.code==="UNAVAILABLE"))',session)
        self.assertIn('const reason=first?.lastAudioError||"Android потерял музыкальный сеанс";',session)
        self.assertIn('interrupt(reason);',session)
        self.assertIn("interrupt(bound.message)",session)
        self.assertIn('interrupt("Android сообщил неверную позицию воспроизведения")',session)
        self.assertIn('catch{return preserveInterruption({ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"',session)
        self.assertIn('if(!drained.ok)return preserveInterruption(',session)
        self.assertIn("return preserveInterruption(result);",session)
        self.assertIn("const dispose=manageNativeListener(()=>native.addListener",adapter)
        self.assertIn("closed=true;dispose();",adapter)
        self.assertNotIn("await removeStopObserver()",session)
        self.assertLess(session.index("nativeSessionId=authorizedNativeAudioSessionId();"),session.index('removeStopObserver=observeNativeAudioStop((_id,reason)=>interrupt(reason))'))
        self.assertIn("validPlaybackObservation(played,lastConfirmedFrames,status.audible)",session)
        self.assertIn("sessionAbort.abort()",session)
        self.assertIn("if(removeStopObserver)removeStopObserver()",session)
        self.assertIn("preparedModelDirectory!=null&&preparedFilesUnchanged()",model)
        self.assertIn("if(dir==null||!preparedFilesUnchanged())",model)
        self.assertIn("file.lastModified()!=stamp[1]",model)
        self.assertIn("hashFile(dest,cancelled)",model)

    def test_native_music_operations_cancel_when_bound_audio_session_ends(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn("request.audioSessionId==sessionId",model)
        self.assertIn("SoundWorldPlaybackService.addNativeStopObserver(audioStopped)",model)
        self.assertIn("SoundWorldPlaybackService.removeNativeStopObserver(audioStopped)",model)
        for kind in ("preparation","generation","render"):
            self.assertIn(f"cancelForStoppedAudio({kind}Cancellation.get(),sessionId)",model)
        self.assertGreaterEqual(model.count("request.checkAudioSession();"),8)
        self.assertIn("if(audioSessionId==0)return true;",model)
        self.assertIn("service.sessionId()==audioSessionId&&service.readyForPcm()",model)
        self.assertIn("const audioSessionId=currentSession();",adapter)
        self.assertIn("operationId:requestedOperation,audioSessionId}",adapter)
        self.assertLess(adapter.index("const audioSessionId=currentSession();"),adapter.index("operationId:requestedOperation,audioSessionId}"))
        self.assertIn("createNativeSonivoxRenderer(()=>nativeSessionId??0,packageState)",session)
        self.assertIn("takeAdmittedPlayPackage(decoder)??await inspectFermataPackage()",session)
        self.assertIn("admittedPlayPackages.delete(decoder)",session)
        self.assertIn("retainAdmittedPlayPackage(admitted,pack)",src("src/lib/sw/fermata-session-engine.ts"))
        self.assertIn("first.sessionId!==authorizedNativeAudioSessionId()",session)
        # Every complete-context pass must keep the current native audio owner.
        self.assertIn('maxPerformance",previous,nativeSessionId??0,true,compositionDeadline,beforeInference,true)',session)
        self.assertIn("collectFermataPlayableResult(header,generate,signal,",session)
        self.assertEqual(session.count("request.preferredInstruments.length>0,async (tokens,timeline)=>"),2)
        self.assertEqual(session.count("collectFermataPlayableResult(header,generate,signal,"),3)
        self.assertIn("request.preferredInstruments.length>0,async (_tokens,timeline,receipt)=>",session)
        self.assertIn("const decodeBudget:FermataDecodeBudget={signal,deadline:compositionDeadline,",session)
        self.assertIn("preferShortOpening:!firstSoundConfirmed",session)
        receipt_branch=session.split("if(decoder.decodeValidatedContext)",1)[1].split("if(decoder.decodeSequence)",1)[0]
        sequence_branch=session.split("if(decoder.decodeSequence)",1)[1].split("// The older single-score decoder",1)[0]
        for branch,call in ((receipt_branch,"await decode(receipt,decodeBudget)"),
                            (sequence_branch,"await decode(tokens,header,splitFermataAtomicBars(tokens),decodeFermataAtomicNotes(tokens),decodeBudget)")):
            self.assertLess(branch.index(call),branch.index("assertFermataDecodeBudget(decodeBudget)"))
            self.assertLess(branch.index("assertFermataDecodeBudget(decodeBudget)"),branch.index("verifyFermataDecodedParts(timeline,decoded,calibration)"))
        self.assertIn("verifyFermataDecodedParts(timeline,[score],calibration)",session)
        self.assertIn("freezeFermataVelocityCalibration(decoder.velocityCalibration)",session)
        self.assertLess(session.index("freezeFermataVelocityCalibration(decoder.velocityCalibration)"),
                        session.index("await inspectFermataPackage()"))
        self.assertNotIn("generate([],4096-header.tokens.length,signal)",session)

    def test_completed_pcm_is_revoked_by_native_session_stop(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn("private volatile RenderRequest renderedRequest",model)
        self.assertIn("renderedRequest=request;",model)
        self.assertIn("completed.audioSessionId==sessionId",model)
        self.assertIn("synthWorker.execute(this::discardStoppedRenderedScore)",model)
        bind=model.split("public void bindMidiPcm",1)[1].split("public void readMidiPcm",1)[0]
        self.assertIn("request.audioSessionId!=0&&request.audioSessionId!=session",bind)
        self.assertLess(bind.index("request.audioSessionId=session"),bind.index("request.checkAudioSession()"))
        read=model.split("public void readMidiPcm",1)[1].split("public void releaseMidiPcm",1)[0]
        self.assertGreaterEqual(read.count("request.checkAudioSession()"),2)
        self.assertIn("request.cancelled.get()",read)
        self.assertIn("discardStoppedRenderedScore()",read)
        self.assertIn('call.getInt("startRequestId")',bind)
        self.assertLess(bind.index("service.startRequestId()!=start"),bind.index("request.audioSessionId=session"))
        self.assertIn("SoundWorldPlaybackService.current()!=service",bind)
        self.assertIn("native.bindMidiPcm({renderId:requestedId,audioSessionId:id,startRequestId})",adapter)
        self.assertIn("const [first,bound,prepared]=await Promise.all([",session)
        self.assertIn("session.prepareFirstPacket(bytes,()=>!cancelled()&&(!admit||admit()))",session)
        self.assertLess(session.index("openingAttempted=true;"),session.index("session.prepareFirstPacket(bytes,"))
        self.assertLess(session.index("monitor=setInterval(probePlayback,1000);"),session.index("if(!prepared.ok)return prepared;"))
        self.assertLess(session.index("if(!prepared.ok)return prepared;"),session.index("return session.submit(bytes,admit,selectedGenre,()=>{"))
        pcm=src("src/lib/sw/generated-pcm-session.ts")
        prepare=pcm.split("prepareFirstPacket(",1)[1].split("  submit(",1)[0]
        self.assertIn("this.chain=work.then(()=>undefined,()=>undefined)",prepare)
        self.assertIn("await this.openIfNeeded()",prepare)
        self.assertNotIn("this.sink.append",prepare)
        self.assertIn("first.startRequestId!==nativeStartRequestId",session)
        self.assertLess(session.index("renderer.bindAudioSession(nativeSessionId,nativeStartRequestId)"),session.index("return session.submit(bytes,admit,selectedGenre,()=>{"))
        self.assertLess(session.index("if(!bound.ok)"),session.index("return session.submit(bytes,admit,selectedGenre,()=>{"))

    def test_first_acknowledged_pcm_requests_early_owned_playback_observation(self):
        session=src("src/lib/sw/fermata-session.ts")
        monitor=session.split("probePlayback=(early=false)=>{",1)[1].split("monitor=setInterval(probePlayback,1000);",1)[0]
        self.assertIn("if(!early&&!cancelled()&&observedPhase!==null&&",monitor)
        self.assertIn("playbackGate.stableState?.version===observedPhase.version&&++missed>=2",monitor)
        self.assertIn("if(observedPhase===null||checkingPhase===observedPhase.version)return;",monitor)
        self.assertIn("!matchesAuthorizedNativeAudioStatus(status)",monitor)
        self.assertIn("validPlaybackObservation(played,lastConfirmedFrames,status.audible)",monitor)
        self.assertIn("if(played>0)firstHardwareConfirmed=true;",monitor)
        submit=session.split("return session.submit(bytes,admit,selectedGenre,()=>{",1)[1].split("});",1)[0]
        self.assertIn("if(cancelled())return;",submit)
        self.assertIn("if(firstPacketAcknowledged)return;",submit)
        self.assertLess(submit.index("if(cancelled())return;"),submit.index("source.confirmQueuedScore(score);"))
        self.assertLess(submit.index("source.confirmQueuedScore(score);"),submit.index("if(firstPacketAcknowledged)return;"))
        pcm=src("src/lib/sw/generated-pcm-session.ts")
        process=pcm.split("private async process(",1)[1].split("private async bestEffortCleanup",1)[0]
        self.assertLess(process.index("if(!pushed.ok)"),process.index("onQueued?.()"))
        self.assertLess(process.index("onQueued?.()"),process.index("this.store.append(this.id,part)"))
        self.assertIn('if(processed===0&&!this.stopRequested&&pushed.value==="queued")',process)
        self.assertLess(submit.index("firstPacketAcknowledged=true;"),submit.index("probePlayback?.(true)"))
        self.assertIn("if(!firstHardwareConfirmed&&!cancelled())probePlayback?.(true);",submit)
        self.assertNotIn("await probePlayback",submit)

    def test_cold_synth_warm_overlaps_mnn_library_load_with_resource_admission(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        generation=native.split("@PluginMethod public void generateIds(",1)[1].split("@PluginMethod public void cancelGeneration(",1)[0]
        warm=generation.index("warmSonivoxForFirstInference(request,generationStarted,timeoutMs)")
        verify=generation.index('verifyNativeLibrary(getContext().getApplicationContext(),"libsoundworld_fermata_mnn.so"')
        load=generation.index('System.loadLibrary("soundworld_fermata_mnn")')
        remaining=generation.index("long remaining=timeoutMs-")
        dispatch=generation.index("output=generateMnnIdsGuarded(")
        self.assertLess(generation.index("if(info.lowMemory)"),warm)
        self.assertLess(generation.index("thermalListener.onThermalStatusChanged(power.getCurrentThermalStatus())"),warm)
        self.assertLess(generation.index("memoryWatcher.scheduleWithFixedDelay("),warm)
        self.assertLess(warm,verify)
        self.assertLess(verify,load)
        self.assertLess(load,remaining)
        self.assertLess(remaining,dispatch)
        self.assertIn("request.checkAudioSession();",generation[load:remaining])
        self.assertIn("SoundWorldNativeLibraryIntegrity.check(cancelled,expired);",generation[load:remaining])
        self.assertIn("if(destroyed||cancelled.get())",generation[load:remaining])
        self.assertIn("if(remaining<1)",generation[remaining:dispatch])

    def test_cold_first_pcm_is_read_only_after_complete_render_and_bound_to_receipt(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        render=native.split("public void renderMidi(",1)[1].split("public void cancelMidiRender(",1)[0]
        first=render.index("if(audioSessionId==0){",render.index("actual=renderSonivoxFile"))
        self.assertLess(render.index("if(actual!=frames||output.length()!=frames*4L)"),first)
        self.assertLess(first,render.index("stream.readFully(data)",first))
        self.assertLess(render.index("stream.readFully(data)",first),render.index("renderedPcm=output"))
        self.assertIn('firstPacket.put("renderId",completedId)',render)
        self.assertIn('firstPacket.put("frameCount",firstFrames)',render)
        self.assertIn('if(firstPacket!=null)result.put("firstPacket",firstPacket)',render)
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("decodeSonivoxPcmReceipt(receipt.firstPacket,receipt.renderId,0,12000)",adapter)
        self.assertIn("if(audioSessionId!==0||frames<12000)",adapter)
        self.assertLess(adapter.index("firstPacket=null; // one use"),adapter.index("if(initial&&fromFrame===0&&frameCount===12000)return initial;"))
        self.assertIn("return decodeSonivoxPcmReceipt(response,requestedId,fromFrame,frameCount)",adapter)

    def test_model_cache_rejects_replaced_files_and_symbolic_links(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("identity.st_ino!=stamp[3]",model)
        self.assertIn("identity.st_dev!=stamp[2]",model)
        self.assertIn("identity.st_ctime!=stamp[4]",model)
        self.assertIn("Files.isSymbolicLink(dest.toPath())",model)
        self.assertIn('File.createTempFile("asset-",".tmp",dir)',model)
        self.assertIn("identity.st_dev,identity.st_ino,identity.st_ctime",model)
        prepare=model.split("public void prepareModel",1)[1].split("public void cancelPreparation",1)[0]
        self.assertIn("request.checkAudioSession();\n          checkPreparation(cancelled);\n          preparedModelDirectory=dir",prepare)

    def test_cancel_revokes_completed_score_and_package_inspection(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        adapter=src("src/lib/sw/fermata-native.ts")
        cancel=model.split("public void cancelMidiRender",1)[1].split("public void bindMidiPcm",1)[0]
        self.assertIn("completed.id.equals(operationId)",cancel)
        self.assertIn("completed.cancelled.set(true)",cancel)
        self.assertIn("scheduleRenderedCleanup()",cancel)
        self.assertIn("await requestCancellation(()=>native.cancelMidiRender({operationId:request}))",adapter)
        self.assertGreaterEqual(model.count("inspectPackage(context,cancelled)"),2)
        self.assertGreaterEqual(model.count("if(cancelled!=null&&cancelled.get())return out"),2)

    def test_startup_cancellation_is_scoped_to_current_request(self):
        plugin=src("native/android/SoundWorldPlaybackPlugin.java")
        service=src("native/android/SoundWorldPlaybackService.java")
        adapter=src("src/lib/sw/native-pcm.ts")
        session=src("src/lib/sw/fermata-session.ts")
        self.assertIn("if(generation===requestGeneration&&confirmed)void stopNativeAudioSink()",adapter)
        self.assertIn("native.cancelStart({clientRequestId})",adapter)
        self.assertIn("receipt.clientRequestId!==clientRequestId",adapter)
        self.assertIn("if(!confirmed)await cancelStartup()",adapter)
        self.assertIn("else if(generation===requestGeneration&&startAcknowledged)void cancelStartup()",adapter)
        self.assertIn("cancellation??=boundedNativeCall(()=>native.cancelStart",adapter)
        writer=service.split("private void writeAudio()",1)[1].split("private synchronized void refreshPlaybackHead(",1)[0]
        self.assertIn("final int expectedStart=activeStartRequest",writer)
        for dispatch in ("outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS)","audioManager.requestAudioFocus(focusRequest)","audioTrack = new AudioTrack.Builder()","observedTrack.addOnRoutingChangedListener"):
            before=writer.split(dispatch,1)[0]
            self.assertIn("currentWriterPreparation(expectedSession,expectedStart)",before)
        self.assertIn("currentStartRequest(expectedStart)",service.split("private boolean currentWriterPreparation(",1)[1].split("private void writeAudio()",1)[0])
        self.assertIn("token.equals(startupToken)",plugin)
        self.assertIn("START_REQUEST.compareAndSet(request,request+1)",service)
        self.assertIn("active!=null||hasOutputOwner()||pendingStartRequest!=0",service)
        reserve=service.split("public static synchronized int reserveStartRequest()",1)[1].split("public static synchronized void revokeStartRequests()",1)[0]
        self.assertEqual(reserve.count("expireStartReservation();"),2)
        self.assertIn("SystemClock.elapsedRealtime()+START_RESERVATION_TIMEOUT_MS",reserve)
        self.assertIn("START_REQUEST.compareAndSet(pendingStartRequest,pendingStartRequest+1)",service)
        self.assertIn("revokePendingStartupRequest(startupRequest)",plugin)
        pending=service.split("public static synchronized void revokePendingStartupRequest",1)[1].split("public int startRequestId()",1)[0]
        self.assertIn("pendingStartRequest==request",pending)
        self.assertIn("pendingStartupGeneration===generation",adapter)
        self.assertNotIn("existing.readyForPcm()",plugin)
        self.assertLess(session.index("if(!ready.ok){"),session.index("openingAttempted=true;"))
        self.assertIn("if(!isPcmRevoked(ready))awaitingNativeRelease=true;",session)
        self.assertIn("abandonedStartupToken=clientRequestId",adapter)
        self.assertIn("return native.cancelStart({clientRequestId:token})",adapter)
        self.assertIn("abandonedStartupToken=null;",adapter)
        self.assertIn("Недостаточно памяти для передачи PCM",plugin)
        self.assertIn('signal?.removeEventListener("abort",abortStart)',adapter)
        self.assertIn("requestNativeAudioSink(sessionAbort.signal,admit)",session)
        startup=adapter.split("export function requestNativeAudioSink(",1)[1].split("export function positivePcmAcknowledgment",1)[0]
        self.assertLess(startup.index("if(admit&&!admit())"),startup.index("dispatched=true;"))
        self.assertLess(startup.index("admissionRevoked=true;"),startup.index("return native.start("))
        self.assertIn("if(admissionRevoked&&!dispatched)return revokedPcm();",startup)
        cleanup=session.split("if(openingAttempted){",1)[1].split("}finally{active=false;}",1)[0]
        self.assertIn("const stopped=await session.stop()",cleanup)
        self.assertIn("if(!stopped.ok)throw Error(stopped.message)",cleanup)
        self.assertIn("const released=await confirmNativeAudioReleased()",cleanup)
        self.assertIn("if(!released.ok)throw Error(released.message)",cleanup)
        self.assertLess(cleanup.index("awaitingNativeRelease=true"),cleanup.index("await session.stop()"))
        self.assertLess(cleanup.index("catch(error){outcome=mergeFermataCleanupFailure(outcome,error);}"),
                        cleanup.index("const released=await confirmNativeAudioReleased()"))
        self.assertLess(cleanup.index("if(!released.ok)throw Error(released.message)"),
                        cleanup.index("awaitingNativeRelease=false;"))
        self.assertIn("outcome.message===detail",session)
        self.assertIn("if(awaitingNativeRelease){",session)
        self.assertIn("recoverNativeAudioRelease(abandonedSessionId,abandonedStartRequestId,sessionAbort.signal)",session)
        self.assertIn("abandonedSessionId=nativeSessionId",cleanup)
        self.assertIn("service.retryAbandonedRelease(expected,expectedStart)",plugin)
        recovery=service.split("public synchronized boolean retryAbandonedRelease",1)[1].split("private synchronized void stopInterruptedSession",1)[0]
        self.assertIn("matchesSession(pcmSessionId,expectedSession)",recovery)
        self.assertIn("activeStartRequest!=expectedStart",recovery)
        self.assertIn("status.startRequestId===expectedStart",adapter)
        self.assertIn("abandonedStartRequestId=nativeStartRequestId",cleanup)
        self.assertNotIn("revokeStartRequests()",recovery)
        self.assertIn("status.writerActive===false",adapter)
        release=adapter.split("export async function confirmNativeAudioReleased(",1)[1].split("export async function drainNativeAudioSink",1)[0]
        self.assertIn("status!==null&&status.serviceActive===false",release)
        self.assertIn("status.sessionId===0",release)
        self.assertGreaterEqual(release.count("if(!stillCurrent())return unavailable"),2)
        self.assertIn("confirmNativeAudioReleased(current)",release)
        self.assertIn("status.readyForPcm===false&&status.audible===false",release)

    def test_original_codec_cancellation_does_not_publish_partial_dictionary(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("loadAtomicVocabulary(context,cancelled)",model)
        self.assertIn("if(destroyed||Thread.currentThread().isInterrupted()||(cancelled!=null&&cancelled.get()))",model)
        loader=model.split("private JSONObject loadAtomicVocabulary(Context context,java.util.concurrent.atomic.AtomicBoolean cancelled)",1)[1].split("private static byte[] readVerifiedTokenizer",1)[0]
        self.assertGreaterEqual(loader.count("checkCodecActive(cancelled)"),5)
        self.assertLess(loader.rindex("checkCodecActive(cancelled)"),loader.index("cachedTokensById=byId"))
        self.assertIn("checkCodecActive(null);",model)

    def test_model_recovers_abandoned_private_cache_before_allocating_space(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        cache=src("native/android/SoundWorldModelCache.java")
        prepare=model.split("public void prepareModel",1)[1].split("public void cancelPreparation",1)[0]
        self.assertLess(prepare.index('!names.contains("tokenizer.txt")'),prepare.index("SoundWorldModelCache.pruneUnlisted(dir,names)"))
        self.assertLess(prepare.index("SoundWorldModelCache.pruneUnlisted(dir,names)"),prepare.index("dir.getUsableSpace()"))
        self.assertLess(prepare.index("hashFile(dest,cancelled)"),prepare.index("!dest.delete()"))
        self.assertLess(prepare.index("!dest.delete()"),prepare.index("dir.getUsableSpace()"))
        self.assertIn("Files.isSymbolicLink(dir.toPath())",cache)
        self.assertIn("approved.contains(file.getName())",cache)
        self.assertIn("Files.deleteIfExists(file.toPath())",cache)
        for path in ("codemagic.yaml",".github/workflows/android_build.yml",".github/workflows/soundworld-android.yml"):
            self.assertIn("cp native/android/SoundWorldModelCache.java",native_install_src(path))

    def test_complete_model_space_is_reserved_before_copying(self):
        model=src("native/android/SoundWorldFermataPlugin.java")
        cache=src("native/android/SoundWorldModelCache.java")
        prepare=model.split("public void prepareModel",1)[1].split("public void cancelPreparation",1)[0]
        self.assertLess(prepare.index("missingBytes+=size"),prepare.index("hasInstallSpace(dir.getUsableSpace(),missingBytes)"))
        self.assertLess(prepare.index("hasInstallSpace(dir.getUsableSpace(),missingBytes)"),prepare.index('File.createTempFile("asset-",".tmp",dir)'))
        self.assertEqual(prepare.count("hasInstallSpace(dir.getUsableSpace(),missingBytes)"),2)
        self.assertIn("nextSpaceCheck=copied+4L*1024*1024",prepare)
        self.assertEqual(prepare.count("hasRemainingInstallSpace(dir.getUsableSpace(),missingBytes,copied)"),2)
        self.assertLess(prepare.index("hasRemainingInstallSpace"),prepare.index("out.getFD().sync()"))
        self.assertIn("if(n==0)throw new java.io.IOException",prepare)
        self.assertLess(prepare.index("!temp.renameTo(dest)"),prepare.index("missingBytes-=size"))
        self.assertIn("missing==0||usable>=missing+INSTALL_RESERVE_BYTES",cache)

    def test_runtime_inventory_rejects_unexpected_role_paths(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("!exactMusicRolePath(role,path)",native)
        self.assertIn('case "mnn-arm64": return path.equals("libsoundworld_fermata_mnn.so")',native)
        self.assertIn('case "synth-arm64": return path.equals("libsoundworld_sonivox.so")',native)
        self.assertIn('case "tokenizer": return path.equals("tokenizer/vocab.json")',native)
        self.assertIn("out.getFD().sync()",native)
        self.assertLess(native.index("out.getFD().sync()"),native.index("!temp.renameTo(dest)"))
        self.assertIn("catch(InsufficientModelStorage e)",native)

    def test_lost_cancellation_ack_does_not_unlock_running_native_work(self):
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("return withNativeDeadline(work,2000).catch(()=>undefined)",adapter)
        self.assertIn("requestCancellation(()=>native.cancelPreparation({operationId}))",adapter)
        self.assertIn("requestCancellation(()=>native.cancelGeneration({operationId}))",adapter)
        self.assertIn("await requestCancellation(()=>native.cancelMidiRender({operationId:request}))",adapter)
        end=adapter.split("endScore:async()=>{",1)[1].split("export function explainFermataAvailability",1)[0]
        self.assertLess(end.index("await withNativeDeadline(()=>inFlight.then"),end.index("await withNativeDeadline(()=>native.releaseMidiPcm"))
        self.assertLess(end.index("await withNativeDeadline(()=>native.releaseMidiPcm"),end.index("synthOwner=null"))
        self.assertIn("abandonedSynthCleanup=()=>synthOwner===owner&&operationId===request?renderer.endScore!()",end)
        self.assertIn("await Promise.race([withNativeDeadline(()=>{",adapter)
        self.assertIn("},8000),stopped]",adapter)
        session=src("src/lib/sw/fermata-session.ts")
        self.assertLess(session.index("await recoverNativeSonivoxRelease(sessionAbort.signal,cancelled)"),session.index("prepareNativeFermataModel(preparationController.signal)"))

    def test_abandoned_audio_cleaned_on_startup_without_touching_live_owner(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        cache=src("native/android/SoundWorldModelCache.java")
        load=native.split("@Override public void load()",1)[1].split("@Override protected void handleOnDestroy()",1)[0]
        self.assertLess(load.index("SYNTH_OWNER.compareAndSet(null,this)"),load.index("SoundWorldModelCache.pruneAbandonedAudio"))
        self.assertIn("finally{SYNTH_OWNER.compareAndSet(this,null);}",load)
        render=native.split("public void renderMidi",1)[1].split("public void cancelMidiRender",1)[0]
        self.assertIn("Files.isSymbolicLink(dir.toPath())",render)
        self.assertLess(render.index("SoundWorldModelCache.pruneAbandonedAudio(dir)"),render.index('File.createTempFile("score-"'))
        self.assertIn('!"fermata-audio".equals(dir.getName())',cache)
        self.assertIn("Files.deleteIfExists(file.toPath())",cache)

    def test_first_native_generation_has_same_structural_gate_as_continuation(self):
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("splitFermataAtomicBars(combined);\n  return combined;",adapter)
        self.assertNotIn("if(prefix.length)splitFermataAtomicBars(combined)",adapter)
        self.assertIn("for(let attempt=0;attempt<2;attempt++)",adapter)
        self.assertIn('prefix.length===0&&decoded[0]!=="<BAR>"&&attempt===0&&!signal?.aborted',adapter)
        self.assertIn("compositionDeadline===undefined?now-samplingStarted<=10_000",adapter)
        self.assertIn("samplingDeadline-now>=30_000",adapter)
        self.assertIn("if(collectorOwnsRetry)throw new FermataGeneratedCandidateRejected()",adapter)
        self.assertIn("samplingDeadline=fermataNativeSamplingDeadline(samplingStarted,compositionDeadline)",adapter)
        deadline=src("src/lib/sw/fermata-generation-deadline.ts")
        self.assertIn("started+110_000",deadline)
        self.assertIn("Math.min(local,compositionDeadline)",deadline)
        native=src("native/android/SoundWorldFermataPlugin.java")
        cpp=src("native/android/fermata-mnn/fermata_mnn.cpp")
        self.assertIn("std::chrono::milliseconds(timeoutMs)",cpp)
        self.assertIn("generationStarted=android.os.SystemClock.elapsedRealtime()",native)
        self.assertIn("memoryWatcher.shutdownNow()",native)
        generation=native.split("public void generateIds(",1)[1].split("public void cancelGeneration(",1)[0]
        self.assertLess(generation.index("MODEL_OWNER.unlock()"),generation.index("call.resolve(response)"))
        self.assertIn('vocabulary.optInt("<BAR>",-1)',native)
        self.assertIn("ids[ids.length-1]==planEndId?barId:-1",native)
        self.assertIn("requiredFirstId>=0&&context->output_tokens.front()!=requiredFirstId",cpp)
        self.assertIn("const int firstBatch=requiredFirstId>=0?1:",cpp)
        self.assertIn("model->generate(ids,firstBatch)",cpp)
        self.assertLess(cpp.index("context->output_tokens.front()!=requiredFirstId"),cpp.index("model->generate(std::min(chunk"))
        self.assertLess(cpp.index("CallVoidMethod(outputGuard,acceptBatch,batchIds)"),cpp.index("model->generate(std::min(chunk"))
        self.assertIn("context->output_tokens.begin()+checked",cpp)
        self.assertIn('GetMethodID(guardType,"accept","([I)V")',cpp)
        self.assertIn("cancelled,outputGuard);",src("native/android/SoundWorldFermataPlugin.java"))
        self.assertIn("resultTokens.put(byId[id]);",src("native/android/SoundWorldFermataPlugin.java"))
        self.assertIn('result.put("tokens",resultTokens);',src("native/android/SoundWorldFermataPlugin.java"))
        adapter=src("src/lib/sw/fermata-native.ts")
        generation=adapter.split("export async function generateNativeFermataTokens(",1)[1].split("export async function collectNativeFermataDiagnosticSegment(",1)[0]
        self.assertIn("readNativeFermataGenerationReceipt(value,operationId,maxTokens)",generation)
        self.assertLess(generation.index("const ids=await encodeNativeFermataHeader"),generation.index("beforeInference?.();"))
        self.assertLess(generation.index("beforeInference?.();"),generation.index("value=await native.generateIds"))
        self.assertLess(generation.index("beforeInference?.();"),generation.index("const timeoutMs=remainingFermataGenerationMs(samplingDeadline)"))
        self.assertNotIn("await decodeNativeFermataTokens(",generation)

    def test_prepared_session_generation_reuses_model_but_native_still_checks_identity(self):
        adapter=src("src/lib/sw/fermata-native.ts")
        session=src("src/lib/sw/fermata-session.ts")
        native=src("native/android/SoundWorldFermataPlugin.java")
        self.assertIn("if(!reusePreparedModel)await prepareNativeFermataModel(signal,audioSessionId)",adapter)
        self.assertIn("previous,nativeSessionId??0,true,compositionDeadline,beforeInference,true)",session)
        dispatch=session.split("const generate=(previous:readonly string[],budget:number,abort:AbortSignal)=>{",1)[1].split("const decodeBudget",1)[0]
        self.assertLess(dispatch.index("if(previous.length===0)"),dispatch.index("assertNativeDispatch?.();"))
        self.assertIn("signal.aborted||abort.aborted||cancelled()",dispatch)
        self.assertNotIn("if(!dispatched)",dispatch)
        self.assertLess(dispatch.index("assertNativeDispatch?.();"),dispatch.index("scheduleCapture();"))
        generation=native.split("public void generateIds(",1)[1].split("public void cancelGeneration(",1)[0]
        self.assertLess(generation.index("if(dir==null||!preparedFilesUnchanged())"),generation.index("output=generateMnnIdsGuarded("))

    def test_model_preparation_releases_native_owner_before_either_receipt(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        prepare=native.split("public void prepareModel(",1)[1].split("public void cancelPreparation(",1)[0]
        self.assertEqual(prepare.count("response=result;"),2)
        self.assertNotIn("call.resolve(result)",prepare)
        self.assertLess(prepare.index("MODEL_OWNER.unlock()"),prepare.index("call.resolve(response)"))
        self.assertLess(prepare.index("preparationCancellation.compareAndSet(request,null)"),prepare.index("call.resolve(response)"))
        self.assertIn("request.checkAudioSession();",prepare[prepare.index("finally{\n          if(ownsModel)"):])

    def test_generation_reports_system_stop_without_reusing_old_operation(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        generation=native.split("public void generateIds(",1)[1].split("public void cancelGeneration(",1)[0]
        self.assertIn('systemStopReason.compareAndSet(null,"Недостаточно оперативной памяти для Fermata")',generation)
        self.assertIn('systemStopReason.compareAndSet(null,"Fermata остановлена из-за перегрева устройства")',generation)
        self.assertIn("if(destroyed||!request.audioSessionAvailable())",generation)
        self.assertIn("else if(cancelled.get())call.reject(systemStopReason.get()!=null?",generation)
        self.assertLess(generation.index("memoryWatcher.shutdownNow()"),generation.index("call.resolve(response)"))

    def test_completed_native_work_survives_optional_observer_disposal_failure(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        for prefix, watcher, listener in (
            ("inference", "memoryWatcher", "thermalListener"),
            ("render", "renderMemoryWatcher", "renderThermal"),
        ):
            closed=prefix+"ObservationClosed"
            self.assertIn("!"+closed+".get()&&status>=",native)
            self.assertIn("!"+closed+".get()&&info.lowMemory",native)
            cleanup=native.split(closed+".set(true);",1)[1]
            self.assertLess(cleanup.index(watcher+".shutdownNow()"),cleanup.index("catch(RuntimeException ignored)"))
            self.assertIn("try{if(thermalRegistered)power.removeThermalStatusListener("+listener+");}",cleanup)
            self.assertLess(cleanup.index("catch(RuntimeException ignored)"),cleanup.index("power.removeThermalStatusListener("+listener+")"))

    def test_original_prompt_policy_applies_to_encoder_and_direct_ids(self):
        native=src("native/android/SoundWorldFermataPlugin.java")
        encode=native.split("public void encodeHeader(",1)[1].split("public void decodeTokens(",1)[0]
        generation=native.split("public void generateIds(",1)[1].split("public void cancelGeneration(",1)[0]
        self.assertLess(encode.index("SoundWorldFermataPromptPolicy.validateHeader(headerTokens)"),encode.index("ids.put(vocab.getInt(token))"))
        self.assertIn("SoundWorldFermataPromptPolicy.validatePrefix(headerTokens,prefixTokens)",encode)
        self.assertLess(generation.index("String token=byId[ids[i]]"),generation.index("SoundWorldFermataPromptPolicy.validatePrompt(promptTokens)"))
        self.assertLess(generation.index("SoundWorldFermataPromptPolicy.validatePrompt(promptTokens)"),generation.index("System.loadLibrary"))
        for workflow in (".github/workflows/android_build.yml",".github/workflows/soundworld-android.yml"):
            source=src(workflow)
            self.assertIn("SoundWorldFermataPromptPolicyTest",source)
            self.assertIn('cp native/android/SoundWorldFermataPromptPolicy.java "$target/SoundWorldFermataPromptPolicy.java"',native_install_src(workflow))

    def test_repeated_stop_is_idempotent_only_after_session_revoked(self):
        plugin=src("native/android/SoundWorldPlaybackPlugin.java")
        stop=plugin.split("public void stop(PluginCall call)",1)[1].split("public void status",1)[0]
        self.assertIn("service.sessionId()==0&&!service.readyForPcm()",stop)
        self.assertLess(stop.index("boolean alreadyRevoked"),stop.index("service.pauseAudio()"))
        self.assertIn("if (!alreadyRevoked && !stopped)",stop)
        self.assertIn('r.put("alreadyStopped", !stopped && alreadyRevoked)',stop)

    def test_adapter_preserves_unavailable_until_real_inference(self):
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn("registerAdapters({engine:",adapter)
        self.assertIn("...unavailableAdapters.engine",adapter)
        self.assertIn('ok:false,code:"UNAVAILABLE"',adapter)
        self.assertIn("generationReady:false",adapter)
        self.assertIn("withNativeDeadline(()=>native.inspect(),2500)",adapter)
    def test_reviewed_codec_descriptor_is_separate_from_generation_readiness(self):
        java=src("native/android/SoundWorldFermataPlugin.java")
        inspect=java.split("private static JSObject inspectPackage(Context context,java.util.concurrent.atomic.AtomicBoolean cancelled)",1)[1].split("private static boolean allowedMusicLicense",1)[0]
        self.assertLess(inspect.index('if(out.optBoolean("packageComplete"))'),inspect.index('readVerifiedTokenizer(context,files,"tokenizer/codec.json"'))
        self.assertLess(inspect.index("if(calibration!=null)"),inspect.index('out.put("decoderStatus","verified-original")'))
        self.assertIn('"verified-original".equals(codec.optString("decoderStatus"))',inspect)
        self.assertIn('"verified-compatible-v1".equals(codec.optString("decoderStatus"))',inspect)
        self.assertLess(inspect.index('reviewedCodecBinding(manifest,codecBytes)'),inspect.index('out.put("decoderStatus","verified-compatible-v1")'))
        binding=java.split("private static boolean reviewedCodecBinding(",1)[1].split("private static JSObject inspectPackage",1)[0]
        for field in ("originalCodecSha256","reviewedCodecSha256","reviewedVelocityReportSha256","reviewedBuildEvidenceSha256"):
            self.assertIn(field,binding)
        self.assertIn('MessageDigest.getInstance("SHA-256").digest(codecBytes)',binding)
        self.assertIn('velocity.optString("reviewedReportSha256")',binding)
        self.assertIn('manifest.optString("reviewedBuildEvidenceSha256")',binding)
        self.assertIn('out.put("generationReady", false)',inspect)
        adapter=src("src/lib/sw/fermata-native.ts")
        self.assertIn('status?.decoderStatus==="verified-original"&&matchesReviewedFermataCalibration(status,values)',adapter)
        decoder=src("src/lib/sw/fermata-session-decoder.ts")
        self.assertIn('diagnosticOnly:true as const',decoder)
        self.assertIn('if(!matchesReviewedFermataDecoder(pack,calibration))',decoder)
        self.assertNotIn('authorizeReviewedCompatibleFermataDecoder',src("src/native/main.tsx"))

    def test_activated_before_router(self):
        main=src("src/native/main.tsx")
        self.assertIn("installNativeFermataAdapter()",main)
        self.assertLess(main.index("installNativeFermataAdapter()"),main.index("createRoot(root)"))


import io
import struct
import unittest
import zipfile
from scripts.verify_android_apk import verify_packaged_elf_abis

def elf(machine=183, bits=2, endian=1, kind=3):
    header=bytearray(64)
    header[:7]=b"\x7fELF"+bytes((bits,endian,1))
    struct.pack_into("<HH",header,16,kind,machine)
    struct.pack_into("<Q",header,32,64)
    struct.pack_into("<HH",header,54,56,1)
    ph=bytearray(56)
    struct.pack_into("<I",ph,0,1)
    struct.pack_into("<QQQ",ph,32,120,120,4096)
    return bytes(header+ph)

class PackagedElfAbiTests(unittest.TestCase):
    def verify(self, entries, app_bundle=False):
        raw=io.BytesIO()
        with zipfile.ZipFile(raw,"w") as archive:
            for name,data in entries:
                archive.writestr(name,data)
        with zipfile.ZipFile(raw) as archive:
            verify_packaged_elf_abis(archive,archive.namelist(),app_bundle)

    def test_actual_abi_headers(self):
        self.verify([("lib/arm64-v8a/liba.so",elf()),("lib/x86_64/libb.so",elf(62)),
                     ("assets/test",b"not a library")])
        self.verify([("base/lib/arm64-v8a/liba.so",elf()),
                     ("feature/lib/x86_64/libb.so",elf(62))],True)

    def test_reject_wrong_architecture_or_type(self):
        for data in (elf(62),elf(bits=1),elf(endian=2),elf(kind=2),b"ELF"):
            with self.subTest(data=data),self.assertRaisesRegex(ValueError,"does not match"):
                self.verify([("lib/arm64-v8a/liba.so",data)])
        with self.assertRaisesRegex(ValueError,"does not match"):
            self.verify([("base/lib/arm64-v8a/liba.so",elf()),
                         ("feature/lib/x86_64/libb.so",elf())],True)

    def test_reject_unknown_directory(self):
        with self.assertRaisesRegex(ValueError,"Unsupported Android native ABI"):
            self.verify([("lib/unknown/liba.so",elf())])

if __name__=="__main__":
    unittest.main()
