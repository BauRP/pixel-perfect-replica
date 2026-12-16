/** Typed session owner for the admitted native Fermata path.
 * Deliberately NOT installed by installNativeFermataAdapter: independent
 * production admission is still missing. No diagnostic decoder is accepted.
 */
import {getAdapters,unavailableAdapters,withTimeout,type MusicEngine,type Result,type SessionState,type ClipMeta,type StartupTiming} from "./engine";
import {effectiveDirections,getSettingsSnapshot,type Settings} from "./settings";
import {buildFermataConditioning} from "./fermata-conditioning";
import {buildMusicRequest} from "./music-preferences";
import {MusicControlPlanner} from "./music-control";
import {runFermataWithLiveInputs,retainAdmittedPlayPackage,type OriginalFermataDecoder} from "./fermata-session";
import {inspectFermataPackage,matchesReviewedFermataDecoder} from "./fermata-native";
import {authorizeReviewedCompatibleFermataDecoder} from "./fermata-session-decoder";
import {freezeFermataVelocityCalibration} from "./fermata-score-integrity";
import type {FermataDecoderStatus} from "./fermata-velocity-profile";
import type {FermataLiveControls} from "./fermata-live-inputs";
import type {RetainedPlaybackControls} from "./retained-playback-gate";
import type {FirstSoundStage} from "./continuous-midi-scores";
import {withNativeDeadline} from "./native-call-deadline";
import {currentMusicFavoriteRevision} from "./music-catalog-refresh";

type Owner={
  abort:AbortController;
  target:"IDLE"|"PAUSED";
  controls?:FermataLiveControls;
  retained?:RetainedPlaybackControls;
  holdState?:"pausing"|"held"|"resuming";
  resumeAudible?:boolean;
  playedFrames?:number;
  everAudible?:boolean;
  admitted?:boolean;
  startupDeadline:number;
  startupStarted:number;
  startupDurations:Map<FirstSoundStage,number>;
  startupMeasured?:true;
  startupTimedOut?:boolean;
  startupStage?:FirstSoundStage;
  startupStageSince?:number;
  startupTimer?:ReturnType<typeof setTimeout>;
  done:Promise<Result>;
};
type Admission=()=>Promise<Result<OriginalFermataDecoder>>;
type Dependencies={
  /** Must be supplied by the eventual independently approved production gate. */
  authorize:Admission;
  favorites:()=>ClipMeta[];
  /** The production library snapshot is local to one admitted session. */
  createFavorites?:(isActive:()=>boolean)=>()=>ClipMeta[];
  inspect?:typeof inspectFermataPackage;
  run?:typeof runFermataWithLiveInputs;
};
const ok=():Result=>({ok:true,value:undefined});
const unavailable=(message:string):Result=>({ok:false,code:"UNAVAILABLE",message});
const failure=(e:unknown):Result=>({ok:false,code:"ERROR",message:e instanceof Error?e.message:"Ошибка музыкального сеанса"});

export const FIRST_SOUND_TIMEOUT_MS=90_000;
const firstSoundTimeoutMessage=(current:Owner)=>"Не удалось запустить музыку за 90 секунд. Этап: "+(current.startupStage??"проверка музыкального комплекта")+(current.startupStageSince===undefined?"":` (на этом этапе ${Math.max(0,Math.min(90,Math.floor((performance.now()-current.startupStageSince)/1000)))} с)`)+". Повторите Play после остановки модели.";

export function createFermataSessionEngine(deps:Dependencies):MusicEngine{
  const run=deps.run??runFermataWithLiveInputs;
  const inspect=deps.inspect??inspectFermataPackage;
  let owner:Owner|null=null;
  let state:SessionState="UNAVAILABLE";
  let stateVersion=0;
  let lastFailure:string|undefined;
  let startupStage:FirstSoundStage|null=null;
  const startupListeners=new Set<(stage:FirstSoundStage|null)=>void>();
  let lastTiming:StartupTiming|null=null;
  const recordStage=(current:Owner,now:number)=>{
    if(current.startupStage===undefined||current.startupStageSince===undefined||
       !Number.isFinite(now)||now<current.startupStageSince)return;
    const stage=current.startupStage;
    current.startupDurations.set(stage,(current.startupDurations.get(stage)??0)+now-current.startupStageSince);
  };
  const finishTiming=(current:Owner,outcome:StartupTiming["outcome"])=>{
    if(owner!==current||current.startupMeasured)return;
    current.startupMeasured=true;
    const now=performance.now();
    if(!Number.isFinite(now)||now<current.startupStarted)return;
    recordStage(current,now);
    lastTiming=Object.freeze({outcome,elapsedMs:Math.round(now-current.startupStarted),
      stages:Object.freeze([...current.startupDurations].map(([stage,elapsed])=>
        Object.freeze({stage,elapsedMs:Math.round(elapsed)})))});
  };
  const publishStartup=(stage:FirstSoundStage|null)=>{
    if(startupStage===stage)return;
    startupStage=stage;
    for(const cb of [...startupListeners]){
      if(startupStage!==stage)break;
      if(startupListeners.has(cb))try{cb(stage);}catch{/* observer isolation */}
    }
  };
  const listeners=new Set<(state:SessionState,failureMessage?:string)=>void>();
  const clearStartup=(current:Owner)=>{
    if(current.startupTimer!==undefined){clearTimeout(current.startupTimer);delete current.startupTimer;}
  };
  // A suspended WebView may deliver a callback before its overdue timer.
  // Never admit late first-sound evidence or grant a fresh startup budget.
  const expireStartup=(current:Owner,timerExpired=false):boolean=>{
    if(owner!==current||current.abort.signal.aborted||current.everAudible)return false;
    if(!timerExpired&&performance.now()<current.startupDeadline)return false;
    current.startupTimedOut=true;clearStartup(current);
    finishTiming(current,"timeout");current.abort.abort();publish("ERROR",firstSoundTimeoutMessage(current));
    return true;
  };
  const confirmFirstSound=(current:Owner)=>{current.everAudible=true;clearStartup(current);finishTiming(current,"confirmed");publishStartup(null);};
  type Playback=Parameters<Parameters<MusicEngine["observePlaybackState"]>[0]>[0];
  const playbackListeners=new Set<(p:Playback)=>void>();
  const playbackAt=(frames:number):Playback=>({positionSec:((frames-1)%(120*48000)+1)/48000,segmentSec:120});
  const emitPosition=(current:Owner,frames:number)=>{
    if(owner!==current||current.abort.signal.aborted||!Number.isSafeInteger(frames)||frames<=0||frames<=(current.playedFrames??0))return;
    if(expireStartup(current))return;
    current.playedFrames=frames;
    confirmFirstSound(current); // Matching hardware frames remain evidence during buffering.
    for(const cb of [...playbackListeners]){
      if(owner!==current||current.abort.signal.aborted||current.playedFrames!==frames)break;
      if(!playbackListeners.has(cb))continue;
      try{cb(playbackAt(frames));}catch{/* observer isolation */}
    }
  };
  const publish=(next:SessionState,failureMessage?:string)=>{
    if(state===next)return;
    state=next;lastFailure=failureMessage;
    const version=++stateVersion;
    for(const cb of [...listeners]){
      // A listener may synchronously Stop or start another transition.
      if(stateVersion!==version)break;
      if(!listeners.has(cb))continue;
      try{if(failureMessage)cb(next,failureMessage);else cb(next);}catch{/* observer isolation */}
    }
    if(stateVersion===version&&next!=="PREPARING")publishStartup(null);
  };
  const admissionTimeout=():Result<OriginalFermataDecoder>=>({ok:false,code:"TIMEOUT",message:"Не получен допуск Fermata вовремя"});
  const admit=async(signal:AbortSignal,deadline:number):Promise<Result<OriginalFermataDecoder>>=>{
    try{
      if(signal.aborted)return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс остановлен"};
      if(performance.now()>=deadline)return admissionTimeout();
      const allowed=await deps.authorize();
      if(signal.aborted)return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс остановлен"};
      if(performance.now()>=deadline)return admissionTimeout();
      if(!allowed.ok)return allowed;
      const decoder=allowed.value;
      if(decoder.diagnosticOnly===true)
        return {ok:false,code:"UNAVAILABLE",message:"Диагностический декодер не допущен"};
      const calibration=freezeFermataVelocityCalibration(decoder.velocityCalibration);
      // Bind this admission to one decoder implementation. The authorization
      // provider may retain and mutate its original object during inspection.
      const decoderStatus=decoder.decoderStatus;
      const decode=decoder.decode;
      const decodeSequence=decoder.decodeSequence;
      const decodeValidatedContext=decoder.decodeValidatedContext;
      if(typeof decode!=="function"||
         (decodeSequence!==undefined&&typeof decodeSequence!=="function")||
         (decodeValidatedContext!==undefined&&typeof decodeValidatedContext!=="function"))
        return {ok:false,code:"UNAVAILABLE",message:"Не подтверждён декодер Fermata"};
      if(performance.now()>=deadline)return admissionTimeout();
      const pack=await inspect();
      if(signal.aborted)return {ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс остановлен"};
      if(performance.now()>=deadline)return admissionTimeout();
      if(pack&&!pack.arm64Supported)return {ok:false,code:"UNAVAILABLE",message:"Музыкальный движок требует ARM64. Этот Android или эмулятор не поддерживает нужную архитектуру."};
      if(!matchesReviewedFermataDecoder(pack,calibration,decoderStatus))
        return {ok:false,code:"UNAVAILABLE",message:"Не подтверждены полный музыкальный пакет и оригинальный декодер"};
      const currentCalibration=freezeFermataVelocityCalibration(decoder.velocityCalibration);
      if((decoder as OriginalFermataDecoder).diagnosticOnly===true||
         decoder.decoderStatus!==decoderStatus||decoder.decode!==decode||decoder.decodeSequence!==decodeSequence||
         decoder.decodeValidatedContext!==decodeValidatedContext||
         !calibration.every((value,index)=>value===currentCalibration[index]))
        return {ok:false,code:"UNAVAILABLE",message:"Декодер Fermata изменился во время допуска"};
      // Only these functions and this immutable calibration can be handed
      // to the session. Every decoded note is still independently verified.
      const admitted:OriginalFermataDecoder=Object.freeze({
        velocityCalibration:calibration,
        ...(decoderStatus?{decoderStatus}:{}),
        decode:decode.bind(decoder),
        ...(decodeSequence?{decodeSequence:decodeSequence.bind(decoder)}:{}),
        ...(decodeValidatedContext?{decodeValidatedContext:decodeValidatedContext.bind(decoder)}:{}),
      });
      retainAdmittedPlayPackage(admitted,pack);
      return {ok:true,value:admitted};
    }catch(e){return {ok:false,code:"UNAVAILABLE",message:e instanceof Error?e.message:"Нет допуска Fermata"};}
  };
  // Admission is read-only. Cancellation revokes its result immediately,
  // even if an external authorization provider never settles.
  const cancellableAdmission=async(signal:AbortSignal):Promise<Result<OriginalFermataDecoder>>=>{
    const cancelled:Result<OriginalFermataDecoder>={ok:false,code:"UNAVAILABLE",message:"Музыкальный сеанс остановлен"};
    if(signal.aborted)return cancelled;
    let detach=()=>{};
    const abort=new Promise<Result<OriginalFermataDecoder>>(resolve=>{
      const onAbort=()=>resolve(cancelled);
      signal.addEventListener("abort",onAbort,{once:true});
      detach=()=>signal.removeEventListener("abort",onAbort);
      if(signal.aborted)onAbort();
    });
    const admissionAbort=new AbortController();
    const revoke=()=>admissionAbort.abort();
    signal.addEventListener("abort",revoke,{once:true});
    if(signal.aborted)revoke();
    const deadline=performance.now()+10000;
    try{
      const result=await withTimeout(Promise.race([admit(admissionAbort.signal,deadline),abort]),10000);
      if(signal.aborted)return cancelled;
      return performance.now()>=deadline?admissionTimeout():result;
    }finally{
      admissionAbort.abort();
      signal.removeEventListener("abort",revoke);
      detach();
    }
  };
  const stop=async(target:Owner["target"]):Promise<Result>=>{
    const current=owner;
    if(!current){
      if(target==="IDLE"&&state==="PAUSED"){publish("IDLE");return ok();}
      return unavailable("Музыкальный сеанс не активен");
    }
    // Revoke synchronously; do not release ownership until actual cleanup.
    if(!current.abort.signal.aborted||target==="IDLE")current.target=target;
    delete current.controls;delete current.retained;delete current.holdState;
    clearStartup(current);delete current.startupTimedOut;
    finishTiming(current,"cancelled");current.abort.abort();
    publish("RECOVERING");
    return withTimeout(current.done,4000);
  };
  const start=(settings:Settings):Promise<Result>=>{
    if(owner)return Promise.resolve(unavailable("Предыдущий музыкальный сеанс ещё занят"));
    const abort=new AbortController();
    let accept!:(result:Result)=>void;
    const accepted=new Promise<Result>(resolve=>{accept=resolve;});
    const started=performance.now();
    const current:Owner={abort,target:"IDLE",startupStarted:started,startupDurations:new Map(),startupDeadline:started+FIRST_SOUND_TIMEOUT_MS,done:Promise.resolve(ok())};
    lastTiming=null;
    owner=current;
    // One watchdog for admission, extraction, inference and render. Keep native ownership through cleanup.
    current.startupTimer=setTimeout(()=>{expireStartup(current,true);},FIRST_SOUND_TIMEOUT_MS);
    // Assign the completion promise before notifying observers (which may Stop).
    current.done=Promise.resolve().then(async():Promise<Result>=>{
      if(abort.signal.aborted){accept(unavailable("Музыкальный сеанс остановлен"));return ok();}
      const genres=effectiveDirections(settings);
      if(!genres.some(id=>/^g\d{2}-s\d{2}$/.test(id))){
        const result=unavailable("Выберите музыкальное направление");accept(result);return result;
      }
      // The first composition deliberately starts without new sensor evidence.
      // Validate that baseline before expensive extraction/inference; the real
      // adaptive source still independently checks the latest settings and header.
      const baseline=buildFermataConditioning(buildMusicRequest(settings,new MusicControlPlanner().plan(settings,Date.now()),[]));
      if(!baseline.ok){const result=unavailable(baseline.reason);accept(result);return result;}
      const admission=await cancellableAdmission(abort.signal);
      expireStartup(current);
      if(abort.signal.aborted){accept(unavailable("Музыкальный сеанс остановлен"));return ok();}
      if(!admission.ok){accept(admission);return admission;}
      const favorites=deps.createFavorites?.(()=>owner===current&&!abort.signal.aborted)??deps.favorites;
      current.admitted=true;
      accept(ok()); // accepted Play, NOT audible success
      const result=await run(settings,genres,favorites,admission.value,{signal:abort.signal,firstSoundDeadline:current.startupDeadline,onStartupStage:stage=>{
          if(owner===current&&!abort.signal.aborted&&!current.everAudible&&!expireStartup(current)){
            if(current.startupStage!==stage){const now=performance.now();recordStage(current,now);current.startupStage=stage;current.startupStageSince=now;}
            publishStartup(stage);
          }
        }},
        controls=>{if(owner===current&&!abort.signal.aborted)current.controls=controls;},
        audible=>{
          if(owner!==current||abort.signal.aborted||expireStartup(current))return;
          // The matching native gate can open before the typed Resume receipt.
          if(current.holdState==="resuming"){current.resumeAudible=audible;return;}
          if(current.holdState)return;
          if(audible)confirmFirstSound(current);
          // Startup-stage observers can synchronously stop or pause this owner.
          if(owner!==current||abort.signal.aborted||current.holdState)return;
          publish(audible?"LIVE":"PREPARING");
        },
        frames=>emitPosition(current,frames),
        retained=>{if(owner===current&&!abort.signal.aborted)current.retained=retained;},
        ()=>owner===current&&!abort.signal.aborted?retainedTransition(true,true):
          Promise.resolve(unavailable("Музыкальный сеанс остановлен")));
      if(result.ok)return ok();
      if(abort.signal.aborted&&result.code==="UNAVAILABLE")return ok();
      return result;
    }).catch(e=>{const result=failure(e);accept(result);return result;}).then(result=>{
      expireStartup(current);
      clearStartup(current);
      const final:Result=current.startupTimedOut?{ok:false,code:"TIMEOUT",message:firstSoundTimeoutMessage(current)}:result;
      if(owner===current){
        finishTiming(current,abort.signal.aborted?"cancelled":"failed");
        owner=null;delete current.controls;delete current.retained;delete current.holdState;
        publish(final.ok?(abort.signal.aborted?current.target:"IDLE"):
          final.code==="UNAVAILABLE"?"UNAVAILABLE":"ERROR",
          !final.ok&&!abort.signal.aborted?final.message:undefined);
      }
      return final;
    });
    publish("PREPARING");
    if(owner===current&&!abort.signal.aborted){
      current.startupStage="проверка музыкального комплекта";current.startupStageSince=started;
      publishStartup(current.startupStage);
    }
    return accepted;
  };
  const retainedTransition=async(hold:boolean,system=false):Promise<Result>=>{
    const current=owner;
    if(!current||!current.retained||current.abort.signal.aborted)
      return unavailable("Нет активного сохранённого сеанса");
    // Both explicit and native Pause may retain a previously audible owner
    // during a composition gap. Native requests carry independently checked
    // hardware evidence even when the first audible callback was delayed.
    const canHold=state==="LIVE"||(state==="PREPARING"&&(current.everAudible||system));
    if(hold?(!canHold||current.holdState!==undefined):current.holdState!=="held")
      return unavailable("Музыкальный поток не готов к команде");
    const previousState=state;
    delete current.resumeAudible;
    current.holdState=hold?"pausing":"resuming";
    publish("RECOVERING");
    if(current.abort.signal.aborted)return unavailable("Музыкальный сеанс остановлен");
    let result:Result;
    try{result=await (hold?current.retained.pause():current.retained.resume());}
    catch(error){result=failure(error);}
    if(owner!==current||current.abort.signal.aborted)return unavailable("Музыкальный сеанс остановлен");
    if(!result.ok){
      // A final drain may decline a pause without changing native ownership.
      if(hold&&result.code==="UNAVAILABLE"){delete current.holdState;publish(previousState);return result;}
      await stop("IDLE");return result;
    }
    if(hold){current.holdState="held";publish("PAUSED");}
    else{
      const audible=current.resumeAudible===true;
      delete current.resumeAudible;delete current.holdState;
      if(audible)current.everAudible=true;
      publish(audible?"LIVE":"PREPARING");
    }
    return result;
  };
  return {
    ...unavailableAdapters.engine,
    checkAvailability:async()=>{
      const admission=await cancellableAdmission(new AbortController().signal);
      return admission.ok?{ok:true,value:{model:"haster/Fermata-0.2B-v1"}}:admission;
    },
    startLiveSession:start,
    stopLiveSession:()=>stop("IDLE"),
    // The retained path is available only after real audible evidence. Before
    // native admission, preserve the terminal cancellation of preparation.
    pauseSession:()=>{
      const current=owner;
      // The PCM adapter can exist before the first hardware frame. Pause
      // must still cancel preparation, rather than reject the user's command.
      if(current?.retained&&(current.everAudible||current.holdState!==undefined))
        return retainedTransition(true);
      return stop("PAUSED");
    },
    resumeSession:()=>owner?.retained?retainedTransition(false):state==="PAUSED"?start(getSettingsSnapshot()):
      Promise.resolve(unavailable("Нет приостановленного музыкального сеанса")),
    undoAtmosphereChange:()=>owner?.controls?.undoAtmosphereChange()??
      Promise.resolve(unavailable("Музыкальный сеанс не готов")),
    lockAtmosphere:locked=>owner?.controls?.lockAtmosphere(locked)??
      Promise.resolve(unavailable("Музыкальный сеанс не готов")),
    toggleAtmosphereLock:()=>owner?.controls?.toggleAtmosphereLock?.()??
      Promise.resolve(unavailable("Музыкальный сеанс не готов")),
    requestNextVariation:settings=>owner?.controls?.requestNextVariation(settings)??
      Promise.resolve(unavailable("Музыкальный сеанс не готов")),
    observeEngineState:cb=>{listeners.add(cb);try{if(lastFailure)cb(state,lastFailure);else cb(state);}catch{/* observer isolation */}return ()=>{listeners.delete(cb);};},
    observeStartupStage:cb=>{startupListeners.add(cb);try{cb(startupStage);}catch{/* observer isolation */}return ()=>{startupListeners.delete(cb);};},
    lastStartupTiming:()=>lastTiming,
    observePlaybackState:cb=>{
      playbackListeners.add(cb);
      const current=owner;
      if(current&&!current.abort.signal.aborted&&current.playedFrames!==undefined){
        try{cb(playbackAt(current.playedFrames));}catch{/* observer isolation */}
      }
      return ()=>{playbackListeners.delete(cb);};
    },
  };
}

/** Optional guidance from the real native WAV library. Start a single read
 * alongside preparation; a slow disk or lost callback cannot delay music.
 * Each subsequent composition may refresh the confirmed snapshot. Never
 * admit a late result into another session, and expire stale guidance.
 */
export function createSessionFavoriteSource(
  read:()=>Promise<Result<ClipMeta[]>>,isActive:()=>boolean,now:()=>number=()=>performance.now(),
  revision:()=>number=()=>0,
):()=>ClipMeta[]{
  const refreshMs=30_000,expiryMs=60_000,readTimeoutMs=10_000;
  // A lost native callback may leave real work outstanding. Permit one
  // recovery attempt, but never enqueue an unlimited number of disk reads.
  const maxOutstanding=2;
  let lastStarted=-Infinity,lastConfirmed=-Infinity,outstanding=0;
  let lastStartedRevision=-1,snapshotRevision=-1;
  let pendingRevision:number|null=null,readTicket=0;
  let snapshot:ClipMeta[]=[];
  const refresh=()=>{
    const requestedRevision=revision();
    if(!isActive()||pendingRevision===requestedRevision||outstanding>=maxOutstanding||
       (lastStartedRevision===requestedRevision&&now()-lastStarted<refreshMs))return;
    lastStarted=now();lastStartedRevision=requestedRevision;pendingRevision=requestedRevision;
    const ticket=++readTicket;
    const expires=lastStarted+readTimeoutMs;
    let invoked=false;
    // Reserve before dispatch: a confirmed change may supersede a slow
    // read, but even synchronous repeated revisions cannot exceed two slots.
    outstanding++;
    void withNativeDeadline(async()=>{
      invoked=true;
      try{
        if(!isActive()||now()>=expires||revision()!==requestedRevision)return null;
        return await read();
      }finally{outstanding--;}
    },readTimeoutMs).then(result=>{
      if(!isActive()||revision()!==requestedRevision||ticket!==readTicket)return;
      // A failed or expired read is unknown, not a dislike or a fabricated favorite.
      if(now()>=expires||!result?.ok||!Array.isArray(result.value)){
        snapshot=[];lastConfirmed=-Infinity;return;
      }
      const seen=new Set<string>();
      const next:ClipMeta[]=[];
      for(const clip of result.value){
        if(!clip||clip.favorite!==true||typeof clip.id!=="string"||!clip.id||
           seen.has(clip.id)||!Array.isArray(clip.genreIds)||
           !clip.genreIds.every(id=>typeof id==="string"))continue;
        seen.add(clip.id);
        next.push({...clip,genreIds:[...new Set(clip.genreIds)]});
      }
      snapshot=next;lastConfirmed=now();snapshotRevision=requestedRevision;
    }).catch(()=>{
      if(isActive()&&revision()===requestedRevision&&ticket===readTicket){snapshot=[];lastConfirmed=-Infinity;}
    }).finally(()=>{
      // If the deadline prevented dispatch, release the reservation here.
      if(!invoked)outstanding--;
      if(ticket===readTicket)pendingRevision=null;
    });
  };
  refresh();
  return ()=>{
    if(!isActive())return [];
    refresh();
    if(snapshotRevision!==revision()||now()-lastConfirmed>=expiryMs)return [];
    return snapshot.map(clip=>({...clip,genreIds:[...clip.genreIds]}));
  };
}

/** Explicit production integration entry, not registered in the diagnostic
 * Android shell. The caller must provide the independently reviewed table;
 * neither a guessed calibration nor the APK inventory alone is an approval.
 * Every Play/availability call independently checks the current native package.
 */
export function createReviewedFermataSessionEngine(
  approvedCalibration:readonly number[],favorites?:()=>ClipMeta[],mode:FermataDecoderStatus="verified-original",
):MusicEngine{
  const calibration=freezeFermataVelocityCalibration(approvedCalibration);
  return createFermataSessionEngine({
    authorize:()=>authorizeReviewedCompatibleFermataDecoder(calibration,mode),
    favorites:favorites??(()=>[]),
    ...(!favorites?{createFavorites:(isActive:()=>boolean)=>
      createSessionFavoriteSource(()=>getAdapters().library.listFavorites(),isActive,undefined,currentMusicFavoriteRevision)}:{}),
  });
}
