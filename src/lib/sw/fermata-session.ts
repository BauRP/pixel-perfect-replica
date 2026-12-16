import type { Settings } from "./settings";
import {isPcmRevoked,revokedPcm} from "./pcm-admission";
import {RetainedPlaybackGate,type RetainedPlaybackControls} from "./retained-playback-gate";
import {getAdapters,type ClipMeta,type Result,type Unsubscribe} from "./engine";
import { createLiveFermataInputs,type FermataLiveControls } from "./fermata-live-inputs";
import {allowsEarlyCapture,allowsWarmEarlyMicrophone,allowsColdEarlyMicrophone,createEarlyCaptureProbe,createOptionalCaptureAdmission,createOptionalCaptureSchedule,startOptionalSensorCapture,waitForPreviousSensorCleanup} from "./optional-sensor-start";
import {getNativePerformanceSnapshot} from "./native-sensors";
import {createFermataPrefetchHealth} from "./fermata-prefetch-policy";
import type { FermataHeader } from "./fermata-conditioning";
import {collectFermataPlayableResult} from "./fermata-diagnostic-collection";
import type {FermataContextReceipt} from "./fermata-compatible-timeline";
import {assertFermataDecodeBudget,type FermataDecodeBudget} from "./fermata-generation-deadline";
import {verifyFermataDecodedParts,freezeFermataVelocityCalibration} from "./fermata-score-integrity";
import type {FermataDecoderStatus} from "./fermata-velocity-profile";
import {splitFermataAtomicBars, type AtomicFermataSequence} from "./fermata-atomic-bars";
import {decodeFermataAtomicNotes,type FermataAtomicNotes} from "./fermata-atomic-notes";
import { AdaptiveMidiSource, type LiveMusicRequestInputs, type FermataScoreBatch } from "./adaptive-midi-source";
import { generateNativeFermataTokens, createNativeSonivoxRenderer, inspectFermataPackage, parseFermataPackageStatus, prepareNativeFermataModel, matchesReviewedFermataDecoder, recoverNativeSonivoxRelease, recoverAbandonedNativeModel, type FermataPackageStatus } from "./fermata-native";
import { renderContinuousVerifiedMidiToPcm } from "./verified-midi-pcm-bridge";
import type { SequenceOptions, SequenceOutcome } from "./continuous-midi-scores";
import { createNativeGeneratedPcmSession } from "./generated-pcm-session";
import { requestNativeAudioSink, drainNativeAudioSink, currentAudioSinkStatus, observeNativeAudioStop, confirmedPlaybackFrames, validPlaybackObservation, confirmNativeAudioReleased, authorizedNativeAudioSessionId, setNativeRetainedPause, recoverNativeAudioRelease, matchesAuthorizedNativeAudioStatus, authorizedNativeAudioStartRequestId } from "./native-pcm";

/** Integration point for the actual original-format codec.
 * Only called from an explicitly authorized Play after package and decoder
 * verification. No automatic activation, network, or fabricated notes. */
export interface OriginalFermataDecoder {
  /** Explicit diagnostics cannot be installed for actual live playback. */
  readonly diagnosticOnly?:true;
  /** An independently verified table must be supplied before any future
   * production decoder can be used. The table itself is not authorization. */
  readonly velocityCalibration?:readonly number[];
  readonly decoderStatus?:FermataDecoderStatus;
  decode(tokens:readonly string[], header:Readonly<FermataHeader>, structure:AtomicFermataSequence, notes:FermataAtomicNotes):Promise<unknown>;
  /** Fast path for the already validated immutable original receipt.
   * Every returned note is still independently compared before playback. */
  decodeValidatedContext?(receipt:FermataContextReceipt,budget?:FermataDecodeBudget):Promise<readonly unknown[]>;
  /** Optional complete-context result. No part may be omitted. */
  decodeSequence?(tokens:readonly string[],header:Readonly<FermataHeader>,structure:AtomicFermataSequence,notes:FermataAtomicNotes,budget?:FermataDecodeBudget):Promise<readonly unknown[]>;
}

// The engine has just independently inspected the package and frozen its
// decoder for this exact Play. Avoid a third identical bridge inspection.
// This is a single-use receipt, not a process-wide package cache. Native
// prepareModel/renderMidi still perform their independent complete gates.
const admittedPlayPackages=new WeakMap<OriginalFermataDecoder,Readonly<FermataPackageStatus>>();
export function retainAdmittedPlayPackage(decoder:OriginalFermataDecoder,status:FermataPackageStatus|null):void{
  const parsed=parseFermataPackageStatus(status);
  if(!Object.isFrozen(decoder)||decoder.diagnosticOnly===true||
     !parsed||!decoder.velocityCalibration||
     !matchesReviewedFermataDecoder(parsed,decoder.velocityCalibration,decoder.decoderStatus))
    throw Error("Не подтверждён музыкальный комплект этого сеанса");
  admittedPlayPackages.set(decoder,Object.freeze(parsed));
}
export function takeAdmittedPlayPackage(decoder:OriginalFermataDecoder):Readonly<FermataPackageStatus>|undefined{
  const status=admittedPlayPackages.get(decoder);
  admittedPlayPackages.delete(decoder);
  return status;
}
function sessionFailureMessage(error:unknown):string{
  const detail=error instanceof Error?error.message:
    error&&typeof error==="object"?(error as {message?:unknown}).message:error;
  return typeof detail==="string"&&detail.trim()?detail.slice(0,500):"Ошибка музыкального сеанса";
}
function failedSession(error:unknown):SequenceOutcome{
  return {ok:false,code:"ERROR",message:sessionFailureMessage(error),completedScores:0,totalFrames:0};
}
/** Cleanup is mandatory, but a secondary failure must not erase the actual
 * generation/output failure or the already confirmed completed prefix. */
export function mergeFermataCleanupFailure(outcome:SequenceOutcome,error:unknown):SequenceOutcome{
  const detail=sessionFailureMessage(error);
  const message=outcome.ok?detail:outcome.message===detail?outcome.message:
    outcome.message+". Ошибка завершения: "+detail;
  return {ok:false,code:"ERROR",message,completedScores:outcome.completedScores,totalFrames:outcome.totalFrames};
}

let active=false;
let liveWrapperActive=false;
// A new owner cannot reuse a service whose release was not confirmed.
let awaitingNativeRelease=false;
let abandonedSessionId:number|null=null;
let abandonedStartRequestId:number|null=null;
// Failed capture cleanup must not disappear with the old wrapper.
let pendingLiveClose:(()=>Promise<void>)|undefined;
export async function runNativeFermataSession(
  settings:Settings,genres:string[],inputs:LiveMusicRequestInputs,
  decoder:OriginalFermataDecoder,options:SequenceOptions={},
  onPrepared?:()=>Promise<void>,
  onStopping?:()=>Promise<void>,
  onAudible?:(audible:boolean)=>void,
  onPlayedFrames?:(frames:number)=>void,
  onRetainedControls?:(controls:RetainedPlaybackControls)=>void,
  onSuspendCapture?:()=>Promise<void>,
  onSystemPause?:()=>Promise<Result>,
  shouldRecoverCapture?:()=>boolean,
  canStartEarlyCapture?:()=>boolean,
  onEarlyMotion?:()=>Promise<void>,
  onEarlyMicrophone?:(eligible:()=>boolean)=>Promise<void>,
):Promise<SequenceOutcome> {
  if(decoder.diagnosticOnly===true)
    return {ok:false,code:"UNAVAILABLE",message:"Диагностический декодер не допущен к воспроизведению",completedScores:0,totalFrames:0};
  if(active||options.signal?.aborted||options.isCancelled?.())
    return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс уже занят или остановлен",completedScores:0,totalFrames:0};
  let calibration:readonly number[];
  try{calibration=freezeFermataVelocityCalibration(decoder.velocityCalibration);}
  catch{return {ok:false,code:"UNAVAILABLE",message:"Не подтверждена полная шкала громкости Fermata",completedScores:0,totalFrames:0};}
  // Construction is synchronous and performs no native work. A failed
  // adapter initialization must never permanently claim the session owner.
  let session:ReturnType<typeof createNativeGeneratedPcmSession>;
  try{session=createNativeGeneratedPcmSession(settings,genres);}
  catch(error){return {ok:false,code:"ERROR",message:error instanceof Error?error.message:"Ошибка аудиомодуля",completedScores:0,totalFrames:0};}
  active=true;
  let opened=false;
  let openingAttempted=false;
  let monitor:ReturnType<typeof setInterval>|undefined;
  let probePlayback:((early?:boolean)=>void)|undefined;
  let firstPacketAcknowledged=false;
  let checkingPhase:number|undefined,missed=0,lastConfirmedFrames=0;
  let missedPhaseVersion:number|undefined;
  let nativeSessionId:number|null=null;
  let nativeStartRequestId:number|null=null;
  let interrupted=false;
  let interruptionReason:string|undefined;
  let removeStopObserver:(()=>void)|undefined;
  let removePressureObserver:Unsubscribe|undefined;
  const sessionAbort=new AbortController();
  // Revoke optional capture synchronously on Stop/focus loss, before waiting
  // for renderer, WAV or Android audio cleanup. The wrapper awaits the same close.
  const stopCapture=()=>{
    try{void onStopping?.().catch(()=>undefined);}catch{/* other cleanup still runs */}
  };
  sessionAbort.signal.addEventListener("abort",stopCapture,{once:true});
  const interrupt=(reason="Android прервал музыкальный сеанс")=>{
    interruptionReason??=reason;interrupted=true;sessionAbort.abort();
  };
  const externalAbort=()=>sessionAbort.abort();
  options.signal?.addEventListener("abort",externalAbort,{once:true});
  if(options.signal?.aborted)externalAbort();
  const externalCancelled=options.isCancelled;
  // Native failure can abort the internal owner during production or final drain.
  // Preserve its first concrete cause unless the caller explicitly stopped.
  const preserveInterruption=(result:SequenceOutcome):SequenceOutcome=>{
    if(interruptionReason&&!options.signal?.aborted&&!externalCancelled?.()&&(!result.ok&&result.code==="UNAVAILABLE"))
      return {ok:false,code:"ERROR",message:interruptionReason,completedScores:result.completedScores,totalFrames:result.totalFrames};
    return result;
  };
  let firstHardwareConfirmed=false;
  const firstDeadline=()=>firstHardwareConfirmed?undefined:options.firstSoundDeadline;
  const cancelled=()=>{
    const deadline=firstDeadline();
    if(externalCancelled?.()===true||(deadline!==undefined&&(!Number.isFinite(deadline)||performance.now()>=deadline)))sessionAbort.abort();
    return interrupted||sessionAbort.signal.aborted;
  };
  // Resource measurements are asynchronous and never delay audio admission.
  // Unknown/stale health disables speculative work, not an explicit boundary request.
  const health=createFermataPrefetchHealth(getNativePerformanceSnapshot,():number|undefined=>{
    const phase=playbackGate.stableState;
    return phase?.phase==="open"?phase.version:undefined;
  },cancelled);
  const refreshHealth=health.refresh;
  const playbackGate=new RetainedPlaybackGate(sessionAbort.signal,setNativeRetainedPause,
    onSuspendCapture??(async()=>{}),
    ()=>{
      // Refresh the resource evidence for the resumed phase before the
      // next speculative request. Neither sensor readiness nor health
      // sampling is required for the mandatory composition.
      refreshHealth();
      startOptionalSensorCapture(onPrepared,()=>cancelled()||!playbackGate.isOpen);
    },interrupt);
  const sessionOptions:SequenceOptions={...options,signal:sessionAbort.signal,isCancelled:cancelled,playbackGate,
    canPrefetch:()=>playbackGate.isOpen&&health.allows(inputs.currentSettings().batteryMode)&&
      options.canPrefetch?.()!==false};
  const produce=async():Promise<SequenceOutcome>=>{
    if(awaitingNativeRelease){
      const released=await recoverNativeAudioRelease(abandonedSessionId,abandonedStartRequestId,sessionAbort.signal);
      if(!released.ok)return {ok:false,code:"ERROR",message:released.message,completedScores:0,totalFrames:0};
      awaitingNativeRelease=false;abandonedSessionId=null;abandonedStartRequestId=null;
    }
    if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена",completedScores:0,totalFrames:0};
    options.onStartupStage?.("проверка музыкального комплекта");
    const packageState=takeAdmittedPlayPackage(decoder)??await inspectFermataPackage();
    if(packageState&&!packageState.arm64Supported)
      return {ok:false,code:"UNAVAILABLE",message:"Для музыкального движка нужен Android ARM64",completedScores:0,totalFrames:0};
    if(!packageState?.packageComplete||!packageState.arm64Supported)
      return {ok:false,code:"UNAVAILABLE",message:"Полный локальный музыкальный пакет отсутствует",completedScores:0,totalFrames:0};
    if(!matchesReviewedFermataDecoder(packageState,calibration,decoder.decoderStatus))
      return {ok:false,code:"UNAVAILABLE",message:"Не подтверждены оригинальный декодер и его шкала громкости для локального пакета",completedScores:0,totalFrames:0};
    // After package review, motion is lightweight; microphone recognition
    // is optional on warm cache or a confirmed idle cold cache with stricter
    // resource evidence. Neither path delays model preparation or requests.
    let earlyMotionWindow=true;
    let scheduleColdMicrophone:(()=>void)|undefined;
    const earlyRevision=inputs.revision();
    const earlyMotionEligible=()=>{
      const deadline=firstDeadline();
      return Boolean(earlyMotionWindow&&(onEarlyMotion||onEarlyMicrophone)&&canStartEarlyCapture?.()===true&&
        !cancelled()&&playbackGate.isOpen&&!inputs.currentSettings().musicOnlyMode&&
        inputs.currentSettings().batteryMode==="maxPerformance"&&
        deadline!==undefined&&deadline-performance.now()>=25_000);
    };
    if(earlyMotionEligible()){
      const started=performance.now();
      // Share the single native resource receipt; concurrent snapshots can
      // be rejected by Android. Permission lookup never holds motion.
      const health=Promise.resolve().then(()=>earlyMotionEligible()?getNativePerformanceSnapshot():null);
      const fresh=()=>{const age=performance.now()-started;return Number.isFinite(age)&&age>=0&&age<=2000;};
      void health.then(snapshot=>{
        if(fresh()&&allowsEarlyCapture(snapshot)&&earlyMotionEligible())return onEarlyMotion?.();
        return undefined;
      }).catch(()=>{/* Optional motion cannot block music. */});
      const warmEligible=()=>earlyMotionEligible()&&packageState.preparedCacheWarm===true&&
        inputs.revision()===earlyRevision&&fresh();
      const coldRemaining=()=>{const deadline=firstDeadline();return deadline===undefined?0:deadline-performance.now();};
      const pressureSupported=()=>typeof getAdapters().performance.observeResourcePressure==="function";
      const coldEligible=()=>earlyMotionEligible()&&packageState.preparedCacheCold===true&&
        pressureSupported()&&inputs.revision()===earlyRevision&&fresh()&&coldRemaining()>=45_000;
      const probeMicrophone=(eligible:()=>boolean,admitted:(snapshot:Awaited<ReturnType<typeof getNativePerformanceSnapshot>>)=>boolean)=>{
        if(!onEarlyMicrophone||!eligible())return;
        void Promise.all([health,Promise.resolve().then(async()=>{
          if(!eligible())return false;
          const receipt=await getAdapters().permissions.microphone();
          return receipt.ok&&receipt.value==="granted";
        })]).then(([snapshot,granted])=>{
          if(granted&&admitted(snapshot)&&eligible())return onEarlyMicrophone(eligible);
          return undefined;
        }).catch(()=>{/* First sound never depends on early YAMNet. */});
      };
      if(warmEligible())probeMicrophone(warmEligible,snapshot=>allowsWarmEarlyMicrophone(snapshot,true));
      else if(coldEligible()){
        // Start the optional cold lane only after the previous synthesizer's
        // release, reusing the same still-fresh resource snapshot as motion.
        scheduleColdMicrophone=()=>probeMicrophone(coldEligible,snapshot=>
          allowsColdEarlyMicrophone(snapshot,true,pressureSupported(),coldRemaining()));
      }
    }
    // Reclaim only an explicitly ended renderer with its original operation ID.
    // Never start MNN work while a previous native synthesizer is still owned.
    if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена",completedScores:0,totalFrames:0};
    try{await recoverNativeSonivoxRelease(sessionAbort.signal,cancelled);}
    catch(error){return {ok:false,code:cancelled()?"UNAVAILABLE":"ERROR",message:error instanceof Error?error.message:"Синтезатор ещё занят",completedScores:0,totalFrames:0};}
    if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена",completedScores:0,totalFrames:0};
    // Cold recognition must not compete with a previously owned synth.
    // The asynchronous probe never holds the preparation or first request.
    scheduleColdMicrophone?.();
    // Extraction of large verified assets shares the first-sound budget.
    let prepareTimer:ReturnType<typeof setTimeout>|undefined;
    let preparePoll:ReturnType<typeof setInterval>|undefined;
    const preparationController=new AbortController();
    const preparationDeadline=Math.min(performance.now()+120_000,firstDeadline()??Infinity);
    let rejectPreparation:((error:Error)=>void)|undefined;
    const abortPreparation=()=>{
      preparationController.abort();
      rejectPreparation?.(new Error("Музыка остановлена"));
    };
    sessionAbort.signal.addEventListener("abort",abortPreparation,{once:true});
    try{
      if(cancelled())throw new Error("Музыка остановлена");
      const preparationGuard=new Promise<never>((_,reject)=>{
        rejectPreparation=reject;
        prepareTimer=setTimeout(()=>{
          preparationController.abort();
          reject(new Error("Подготовка модели не завершилась вовремя"));
        },Math.max(0,preparationDeadline-performance.now()));
        preparePoll=setInterval(()=>{if(cancelled())abortPreparation();},100);
      });
      options.onStartupStage?.("подготовка модели");
      await Promise.race([(async()=>{
        await recoverAbandonedNativeModel(preparationController.signal);
        if(preparationController.signal.aborted||cancelled())throw new Error("Музыка остановлена");
        return prepareNativeFermataModel(preparationController.signal);
      })(),preparationGuard]);
      if(cancelled())throw new Error("Музыка остановлена");
      if(performance.now()>=preparationDeadline){
        preparationController.abort();
        throw new Error("Подготовка модели не завершилась вовремя");
      }
    }catch(error){
      return {ok:false,code:cancelled()?"UNAVAILABLE":"ERROR",
        message:error instanceof Error?error.message:"Ошибка подготовки Fermata",completedScores:0,totalFrames:0};
    }finally{
      sessionAbort.signal.removeEventListener("abort",abortPreparation);
      rejectPreparation=undefined;
      if(prepareTimer!==undefined)clearTimeout(prepareTimer);
      if(preparePoll!==undefined)clearInterval(preparePoll);
    }
    earlyMotionWindow=false;
    // Use already confirmed real pace, without waiting for sensors.
    const captureSchedule=createOptionalCaptureSchedule(onPrepared,()=>cancelled()||!playbackGate.isOpen,
      ()=>shouldRecoverCapture?.()===true);
    let firstSoundConfirmed=false;
    const startCaptureAfterFirstSound=captureSchedule.forComposition();
    // Ordinary fallback starts after original inference or first hardware.
    // An already confirmed warm early owner is reused, not started twice.
    const earlyCapture=createEarlyCaptureProbe({
      eligible:()=>{
        const deadline=firstDeadline();
        return Boolean(onPrepared&&canStartEarlyCapture?.()===true&&
          !cancelled()&&!firstSoundConfirmed&&playbackGate.isOpen&&
          !inputs.currentSettings().musicOnlyMode&&
          inputs.currentSettings().batteryMode==="maxPerformance"&&
          deadline!==undefined&&deadline-performance.now()>=25_000);
      },
      readHealth:getNativePerformanceSnapshot,
      microphoneGranted:async()=>{
        const receipt=await getAdapters().permissions.microphone();
        return receipt.ok&&receipt.value==="granted";
      },
      start:startCaptureAfterFirstSound,
    });
    if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена",completedScores:0,totalFrames:0};
    const source=new AdaptiveMidiSource({
      generate:async(request,signal,header,scoreDeadline,assertNativeDispatch)=>{
        if(signal.aborted||cancelled())throw new Error("Генерация остановлена");
        // The first inference, retry and decoder share the remaining Play budget.
        // Subsequent compositions keep their normal independent score deadline.
        const compositionDeadline=Math.min(scoreDeadline,firstDeadline()??Infinity);
        const scheduleCapture=captureSchedule.forComposition();
        // Each independent empty-prefix sample needs fresh admission at
        // actual native dispatch, including the internal malformed-start
        // retry and a fresh candidate after a short or exhausted context.
        // Only a genuine nonempty continuation belongs to the admitted work.
        const generate=(previous:readonly string[],budget:number,abort:AbortSignal)=>{
          const beforeInference=()=>{
            if(signal.aborted||abort.aborted||cancelled())throw new Error("Генерация остановлена");
            if(previous.length===0){
              assertNativeDispatch?.();
              if(signal.aborted||abort.aborted||cancelled())throw new Error("Генерация остановлена");
              // The base request is already frozen. Later compositions
              // may recover only an unresolved previous sensor owner.
              // Optional sensors must not contend with cold inference.
              if(firstSoundConfirmed)scheduleCapture();
            }
          };
          options.onStartupStage?.("генерация нот");
          return generateNativeFermataTokens(header,budget,request.diversity,abort,
            inputs.currentSettings().batteryMode==="maxPerformance",previous,nativeSessionId??0,true,compositionDeadline,beforeInference,true);
        };
        const decodeBudget:FermataDecodeBudget={signal,deadline:compositionDeadline,
          preferShortOpening:!firstSoundConfirmed};
        // Sequence decoding requires the actual full context, never an
        // intermediate playable BAR or a manufactured ending.
        if(decoder.decodeValidatedContext){
          const decode=decoder.decodeValidatedContext.bind(decoder);
          const scores=await collectFermataPlayableResult(header,generate,signal,
            request.preferredInstruments.length>0,async (_tokens,timeline,receipt)=>{
              options.onStartupStage?.("проверка партитуры");
              const decoded=await decode(receipt,decodeBudget);
              assertFermataDecodeBudget(decodeBudget);
              return verifyFermataDecodedParts(timeline,decoded,calibration);
            },compositionDeadline);
          if(signal.aborted)throw Error("Генерация остановлена");
          const batch:FermataScoreBatch={kind:"fermata-score-batch",scores};
          return batch;
        }
        if(decoder.decodeSequence){
          const decode=decoder.decodeSequence.bind(decoder);
          const scores=await collectFermataPlayableResult(header,generate,signal,
            request.preferredInstruments.length>0,async (tokens,timeline)=>{
              options.onStartupStage?.("проверка партитуры");
              const decoded=await decode(tokens,header,splitFermataAtomicBars(tokens),decodeFermataAtomicNotes(tokens),decodeBudget);
              assertFermataDecodeBudget(decodeBudget);
              return verifyFermataDecodedParts(timeline,decoded,calibration);
            },compositionDeadline);
          if(signal.aborted)throw Error("Генерация остановлена");
          const batch:FermataScoreBatch={kind:"fermata-score-batch",scores};
          return batch;
        }
        // The older single-score decoder must meet the same full-context
        // integrity contract; no truncated BAR or lost suffix may play.
        return collectFermataPlayableResult(header,generate,signal,
          request.preferredInstruments.length>0,async (tokens,timeline)=>{
            options.onStartupStage?.("проверка партитуры");
            const score=await decoder.decode(tokens,header,splitFermataAtomicBars(tokens),decodeFermataAtomicNotes(tokens));
            assertFermataDecodeBudget(decodeBudget);
            return verifyFermataDecodedParts(timeline,[score],calibration)[0]!;
          },compositionDeadline);
      },
    },inputs,options.maxScoreWaitMs??120_000);
    const renderer=createNativeSonivoxRenderer(()=>nativeSessionId??0,packageState);
    // Do not start a foreground audio service while the first composition
    // is still being generated. Start only when genuine PCM is ready.
    const result=await renderContinuousVerifiedMidiToPcm(source,renderer,{
      // A packet may span two WAV files: bounded native queue, disk append,
      // finish and next begin are separate operations. Do not apply the 12s
      // single-native-call limit to this composite transaction. The original
      // 90s first-sound and per-score deadlines still revoke its admission.
      submitTimeoutMs:72_000,
      submit:async(bytes,admit,score)=>{
        const selectedGenre=source.genreFor(score);
        if(!selectedGenre)return {ok:false,code:"ERROR",message:"Не подтверждён жанр партитуры"};
        if(cancelled())
          return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
        if(admit&&!admit())return revokedPcm();
        if(!opened){
          // The JS owner may have been recreated while an Android service or
          // writer still exists. Never attach fresh PCM to an unknown owner.
          // No global Stop is sent on this preflight failure.
          options.onStartupStage?.("запуск звука Android");
          const vacant=await confirmNativeAudioReleased(()=>!cancelled()&&(!admit||admit()));
          if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
          // A stale first packet ends the read-only vacancy probe immediately.
          // It has not acquired Android output and may be replaced safely.
          if(admit&&!admit())return revokedPcm();
          if(!vacant.ok)return {ok:false,code:"UNAVAILABLE",message:vacant.message};
          const ready=await requestNativeAudioSink(sessionAbort.signal,admit);
          // A failed START may have acquired Android output without returning
          // its identity. The next explicit Play runs the strict vacancy/token
          // recovery BEFORE expensive model work. A preference revocation is not failure.
          if(!ready.ok){
            if(!isPcmRevoked(ready))awaitingNativeRelease=true;
            return ready;
          }
          openingAttempted=true;
          opened=true;
          // Save the authorized ID before asynchronous observer registration.
          // Stop during registration must not lose the recovery identity.
          nativeSessionId=authorizedNativeAudioSessionId();
          nativeStartRequestId=authorizedNativeAudioStartRequestId();
          if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
          if(nativeSessionId===null||nativeStartRequestId===null){interrupt("Android потерял музыкальный сеанс");return {ok:false,code:"UNAVAILABLE",message:"Android потерял музыкальный сеанс"};}
          // Native event delivery complements polling when a WebView timer
          // is delayed. Polling still detects lost callbacks and stale service.
          try{removeStopObserver=observeNativeAudioStop((_id,reason)=>interrupt(reason));}
          catch{/* Keep the existing status polling fallback. */}
          // Registration never holds first PCM. The disposer also owns a
          // late native handle, including Stop during registration.
          if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
          // START already returned exact empty-sink evidence. Overlap its
          // fresh status, exact score binding and empty WAV preparation.
          // The serial PCM owner cleans an empty WAV on failure/Stop;
          // nothing is queued until all three receipts have succeeded.
          const [first,bound,prepared]=await Promise.all([
            currentAudioSinkStatus(),
            renderer.bindAudioSession(nativeSessionId,nativeStartRequestId).then(
              ()=>({ok:true as const}),
              (error:unknown)=>({ok:false as const,message:error instanceof Error?error.message:"Не подтверждён аудиосеанс партитуры"})),
            session.prepareFirstPacket(bytes,()=>!cancelled()&&(!admit||admit())),
          ]);
          if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
          if(!first?.readyForPcm||!matchesAuthorizedNativeAudioStatus(first)||!Number.isSafeInteger(first.sessionId)||first.sessionId<=0||
             first.sessionId!==nativeSessionId||first.sessionId!==authorizedNativeAudioSessionId()||
             first.startRequestId!==nativeStartRequestId||first.startRequestId!==authorizedNativeAudioStartRequestId()){
            const reason=first?.lastAudioError||"Android потерял музыкальный сеанс";
            interrupt(reason);
            return {ok:false,code:"ERROR",message:reason};
          }
          if(!bound.ok){
            interrupt(bound.message);
            return {ok:false,code:"ERROR",message:bound.message};
          }
          if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
          // Once sound is active, native focus loss/headphone disconnect
          // must cancel the producer even during a long model calculation.
          try{onRetainedControls?.(Object.freeze({pause:playbackGate.pause,resume:playbackGate.resume}));}catch{/* optional observer */}
          // Resource warnings do not own audio or optional sensor capture.
          // Missing event registration retains the bounded snapshot fallback.
          try{removePressureObserver=getAdapters().performance.observeResourcePressure?.(health.invalidate);}
          catch{/* periodic snapshot remains authoritative */}
          refreshHealth();
          probePlayback=(early=false)=>{
            if(!early&&playbackGate.isOpen)refreshHealth();
            if(cancelled())return;
            // A transition owns its own native acknowledgment and deadline.
            // A bounded read from the previous phase must not delay the first
            // observation of a new stable phase (including native Pause).
            const observedPhase=playbackGate.stableState;
            if(observedPhase===null||checkingPhase===observedPhase.version)return;
            checkingPhase=observedPhase.version;
            // A late read must not consume the recovery budget of a new phase.
            if(missedPhaseVersion!==observedPhase?.version){
              missed=0;missedPhaseVersion=observedPhase?.version;
            }
            const recordMiss=()=>{
              // An extra startup observation must not shorten the normal
              // two-miss recovery window. Actual invalid owner/frame evidence
              // remains fatal regardless of the observation source.
              if(!early&&!cancelled()&&observedPhase!==null&&
                 playbackGate.stableState?.version===observedPhase.version&&++missed>=2)interrupt("Android перестал отвечать на проверку воспроизведения");
            };
            void Promise.resolve().then(()=>!cancelled()&&playbackGate.stableState?.version===observedPhase.version?
              currentAudioSinkStatus():null).then(async status=>{
              if(cancelled())return;
              // A response spanning a phase change is obsolete even if it
              // contains an error, not merely when it reports a position.
              // The exact native Stop observer and transition receipt remain
              // authoritative; the next stable poll verifies the new phase.
              if(playbackGate.stableState?.version!==observedPhase.version)return;
              if(!status){recordMiss();return;}
              if(!matchesAuthorizedNativeAudioStatus(status)||!status.serviceActive||!status.readyForPcm||status.lastAudioError||
                 !Number.isSafeInteger(status.sessionId)||status.sessionId<=0||
                 (nativeSessionId!==null&&nativeSessionId!==status.sessionId))interrupt(status.lastAudioError||"Android потерял активный аудиовыход");
              else {
                missed=0;
                if(status.retainedPause!==(observedPhase.phase==="held")){
                  interrupt("Android сообщил неверное состояние паузы");return;
                }
                nativeSessionId=status.sessionId;
                const played=confirmedPlaybackFrames(status,nativeSessionId);
                if(!validPlaybackObservation(played,lastConfirmedFrames,status.audible)){
                  interrupt("Android сообщил неверную позицию воспроизведения");return;
                }
                // The observation is validated above; TS does not narrow
                // the nullable counter through a boolean helper.
                if(played===null){interrupt("Android не подтвердил позицию воспроизведения");return;}
                lastConfirmedFrames=played;
                if(played>0)firstHardwareConfirmed=true;
                // Never bypass the producer's packet/WAV lease from a native
                // notification. Native independently expires an unhandled request.
                if(status.systemPauseRequested===true&&observedPhase.phase==="open"&&!cancelled()){
                  // A system request must carry actual current-session playback evidence.
                  const frames=confirmedPlaybackFrames(status,nativeSessionId);
                  if(!onSystemPause||frames===null||frames<=0){interrupt();return;}
                  // Record the matching hardware position before requesting a hold.
                  // The first observation may already contain a system Pause.
                  try{onPlayedFrames?.(frames);}catch{/* observer isolation */}
                  if(cancelled())return;
                  // A position observer may synchronously initiate explicit Pause.
                  // That same owner now handles the native request; do not issue
                  // a second transition or interrupt the accepted manual hold.
                  if(playbackGate.stableState?.version!==observedPhase.version)return;
                  try{
                    const result=await onSystemPause();
                    // An explicit transition can win while the system
                    // callback settles. Only the same unhandled open phase
                    // is eligible for fallback; native expiry remains independent.
                    if(!result.ok&&!cancelled()&&playbackGate.stableState?.version===observedPhase.version)interrupt();
                  }catch{
                    if(!cancelled()&&playbackGate.stableState?.version===observedPhase.version)interrupt();
                  }
                  return;
                }
                // Only the matching Android session can publish playback evidence.
                if(!cancelled()){
                  const audible=status.audible===true&&status.retainedPause!==true&&playbackGate.isOpen;
                  // A short genuine packet may drain between status polls.
                  // Positive matching hardware frames prove first sound even
                  // if the track is buffering at the instant of observation.
                  if(played>0&&playbackGate.isOpen&&!firstSoundConfirmed){firstSoundConfirmed=true;startCaptureAfterFirstSound();}
                  try{onAudible?.(audible);}catch{/* observer isolation */}
                  if(!cancelled()&&playbackGate.stableState?.version===observedPhase.version)
                    try{onPlayedFrames?.(played);}catch{/* observer isolation */}
                }
              }
            }).catch(recordMiss).finally(()=>{
              if(checkingPhase===observedPhase.version)checkingPhase=undefined;
            });
          };
          monitor=setInterval(probePlayback,1000);
          // The sink is already owned. Keep its monitoring installed even
          // if preferences revoked this first score during WAV preparation:
          // the next score reuses the sink and must still report real frames.
          if(!prepared.ok)return prepared;
        }
        if(cancelled())return {ok:false,code:"UNAVAILABLE",message:"Музыка остановлена"};
        // Native sink setup/binding may have taken time after the first PCM
        // was rendered. Revalidate the score before handing it to the queue.
        if(admit&&!admit())return revokedPcm();
        // Request an independent hardware observation as soon as the
        // first real PCM queue receipt arrives, before the WAV disk write.
        // Only actual matching played frames can confirm first sound.
        return session.submit(bytes,admit,selectedGenre,()=>{
          if(cancelled())return;
          source.confirmQueuedScore(score);
          if(firstPacketAcknowledged)return;
          firstPacketAcknowledged=true;
          if(!firstHardwareConfirmed&&!cancelled())probePlayback?.(true);
        });
      },
      // A failed preflight owns neither Android output nor a WAV. The
      // generic renderer failure cleanup must not stop the unknown owner.
      stop:()=>openingAttempted?session.stop():Promise.resolve({ok:true,value:undefined}),
    },{...sessionOptions,onStartupStage:stage=>{
      options.onStartupStage?.(stage);
      if(stage==="синтез звука Sonivox")earlyCapture();
    }});
    // No next composition needs sensor evidence once the producer ends.
    stopCapture();
    if(result.ok&&opened){
      try{await playbackGate.finishProducing();}
      catch{return preserveInterruption({ok:false,code:"UNAVAILABLE",message:"Музыка остановлена",completedScores:result.completedScores,totalFrames:result.totalFrames});}
      const drained=await drainNativeAudioSink(result.totalFrames,
        cancelled);
      if(!drained.ok)return preserveInterruption({ok:false,code:drained.code==="UNAVAILABLE"?"UNAVAILABLE":"ERROR",
        message:drained.message,completedScores:result.completedScores,totalFrames:result.totalFrames});
      const stopped=await session.stop();
      if(!stopped.ok)return {ok:false,code:"ERROR",message:stopped.message,
        completedScores:result.completedScores,totalFrames:result.totalFrames};
    }
    return preserveInterruption(result);
  };
  let outcome:SequenceOutcome=failedSession("Музыкальный сеанс не завершён");
  try{outcome=await produce();}
  catch(error){outcome=failedSession(error);}
  finally{
    if(monitor!==undefined)clearInterval(monitor);
    options.signal?.removeEventListener("abort",externalAbort);
    sessionAbort.abort();playbackGate.close();
    try{
      try{removePressureObserver?.();}catch{/* never block audio release */}
      try{if(removeStopObserver)removeStopObserver();}catch{/* optional observer cannot block audio release */}
      if(openingAttempted){
        awaitingNativeRelease=true;
        abandonedSessionId=nativeSessionId;
        abandonedStartRequestId=nativeStartRequestId;
        // Even a throwing PCM cleanup must not skip independent native
        // vacancy evidence. Keep the exact recovery identity until proven.
        try{
          const stopped=await session.stop();
          if(!stopped.ok)throw Error(stopped.message);
        }catch(error){outcome=mergeFermataCleanupFailure(outcome,error);}
        try{
          const released=await confirmNativeAudioReleased();
          if(!released.ok)throw Error(released.message);
          awaitingNativeRelease=false;abandonedSessionId=null;abandonedStartRequestId=null;
        }catch(error){outcome=mergeFermataCleanupFailure(outcome,error);}
      }
    }finally{active=false;}
  }
  return outcome;
}

/** Explicit Play entry for a future verified production decoder. Capture
 * starts only after the complete local package is confirmed and only with
 * permissions already granted; no surprise permission dialog. */
export async function runFermataWithLiveInputs(settings:Settings,genres:string[],
  favorites:()=>ClipMeta[],decoder:OriginalFermataDecoder,options:SequenceOptions={},
  onControls?:(controls:FermataLiveControls)=>void,
  onAudible?:(audible:boolean)=>void,onPlayedFrames?:(frames:number)=>void,
  onRetainedControls?:(controls:RetainedPlaybackControls)=>void,
  onSystemPause?:()=>Promise<Result>):Promise<SequenceOutcome>{
  if(liveWrapperActive||active)
    return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс уже занят",completedScores:0,totalFrames:0};
  liveWrapperActive=true;
  let closeCurrent:(()=>Promise<void>)|undefined;
  let captureAttempted=false;
  const execute=async():Promise<SequenceOutcome>=>{
    // Base music does not depend on the previous sensor owner's release.
    // Only the optional capture callback may recover that exact owner.
    if(options.signal?.aborted||options.isCancelled?.())
      return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс остановлен",completedScores:0,totalFrames:0};
    const live=createLiveFermataInputs(favorites,onControls);
    let closed=false;
    const canRecoverSensors=()=>!live.inputs.currentSettings().musicOnlyMode&&
      (typeof document==="undefined"||document.visibilityState!=="hidden");
    const capture=createOptionalCaptureAdmission({
      previousClose:()=>pendingLiveClose,
      confirmPreviousClose:previousClose=>{
        if(pendingLiveClose!==previousClose)return false;
        pendingLiveClose=undefined;return true;
      },
      start:()=>{
        captureAttempted=true;
        return live.startCapture();
      },
      cancelled:()=>closed||options.signal?.aborted===true||options.isCancelled?.()===true,
      canRecover:canRecoverSensors,
    });
    closeCurrent=()=>{
      closed=true;capture.revoke();
      return live.close();
    };
    const suspend=()=>{
      capture.revoke();
      return live.suspendCapture();
    };
    const prepareCapture=()=>{
      if(closed||options.signal?.aborted||options.isCancelled?.())return Promise.resolve();
      live.activateMusic();
      return capture.start();
    };
    const shouldRecoverCapture=()=>!closed&&!captureAttempted&&pendingLiveClose!==undefined&&canRecoverSensors();
    const canStartEarlyCapture=()=>!closed&&!captureAttempted&&pendingLiveClose===undefined&&canRecoverSensors();
    const prepareEarlyMotion=()=>{
      if(!canStartEarlyCapture()||options.signal?.aborted||options.isCancelled?.())return Promise.resolve();
      return live.startEarlyMotion();
    };
    const prepareEarlyMicrophone=(eligible:()=>boolean)=>{
      if(!canStartEarlyCapture()||options.signal?.aborted||options.isCancelled?.())return Promise.resolve();
      return live.startEarlyMicrophone(()=>canStartEarlyCapture()&&!options.signal?.aborted&&!options.isCancelled?.()&&eligible());
    };
    live.activateMusic(); // Studio controls are independent of capture.
    return await runNativeFermataSession(settings,genres,live.inputs,decoder,options,prepareCapture,closeCurrent,onAudible,onPlayedFrames,onRetainedControls,suspend,onSystemPause,shouldRecoverCapture,canStartEarlyCapture,prepareEarlyMotion,prepareEarlyMicrophone);
  };
  let outcome:SequenceOutcome=failedSession("Музыкальный сеанс не завершён");
  try{outcome=await execute();}
  catch(error){outcome=failedSession(error);}
  finally{
    try{
      if(closeCurrent){
        const closing=closeCurrent;
        // A controller that never acquired sensors must not overwrite an
        // older unresolved owner. A controller that attempted capture has
        // already confirmed the old release before acquiring hardware.
        if(captureAttempted||!pendingLiveClose)pendingLiveClose=closing;
        try{
          await waitForPreviousSensorCleanup(closing);
          if(pendingLiveClose===closing)pendingLiveClose=undefined;
        }catch(error){
          // Retain the unresolved sensor owner for optional later recovery.
          // Do not replace the true audio/model failure with a sensor error.
          outcome=mergeFermataCleanupFailure(outcome,error);
        }
      }
    }finally{liveWrapperActive=false;}
  }
  return outcome;
}
