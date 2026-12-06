import {getAdapters,type ClipMeta,type Unsubscribe,type MusicEngine,type Result} from "./engine";
import {getSettingsSnapshot,subscribeSettings,type Settings} from "./settings";
import {SerialNativeOperations} from "./serial-native-operations";
import {withNativeDeadline} from "./native-call-deadline";
import {MusicControlPlanner} from "./music-control";
import {musicSettingsRevisionKey} from "./music-preferences";
import type {Atmosphere} from "./environment-smoothing";
import type {LiveMusicRequestInputs} from "./adaptive-midi-source";

/** Only explicit commands for an existing, admitted live session.
 * A positive result means the next composition request was changed, not
 * that audio has already been generated or played. */
export type FermataLiveControls=Pick<MusicEngine,"lockAtmosphere"|"requestNextVariation"|"undoAtmosphereChange">;
const known=new Set<Atmosphere>(["rain","traffic","nature","indoor","quiet"]);
const birdClass=/\b(?:bird|birds|birdsong|chirp|chirping|tweet)\b/i;

/** Explicit music session owns the subscriptions. Does not request permission,
 * open a microphone until startCapture is explicitly called after Play and
 * package checks, or fabricate pace. Ordinary sensor events update the next
 * composition, never invalidate an already running model invocation. */
export function createLiveFermataInputs(favorites:()=>ClipMeta[],onControls?:(controls:FermataLiveControls)=>void):{
  inputs:LiveMusicRequestInputs;close:()=>Promise<void>;activateMusic:()=>void;startCapture:()=>Promise<void>;stopCapture:()=>Promise<void>;suspendCapture:()=>Promise<void>;
}{
  const adapters=getAdapters();
  const planner=new MusicControlPlanner();
  const cleanup:Unsubscribe[]=[];
  let closed=false,revision=0,lastBird=0,lastBirdObservation=0;
  const lifecycle=new SerialNativeOperations();
  let requested=false,captureEnabled=false,ownsMic=false,ownsSteps=false;
  let captureEpoch=0,micEpoch=-1,stepsEpoch=-1,micFaultVersion=0;
  let closing:Promise<void>|undefined;
  let routeRevision=0,routePending=false;
  let routeAbort:AbortController|undefined;
  const revokeRouteSelection=()=>{
    routeRevision++;
    routeAbort?.abort();routeAbort=undefined;
    routePending=false;
  };
  type Observation=boolean|Promise<boolean>;
  let routeObserved:Observation=false,micObserved:Observation=false,stepsObserved:Observation=false,micEndObserved:Observation=true;
  // Registration is asynchronous on Android. A real receipt, not simply an
  // unsubscribe function, is required before an optional sensor can start.
  const subscribeOptional=(subscribe:()=>Unsubscribe):Observation=>{
    try{
      const unsubscribe=subscribe();
      // Registration failure and terminal close share one subscription owner.
      // A late readiness receipt must neither resurrect nor dispose it twice.
      let disposed=false;
      const dispose=()=>{
        if(disposed)return;
        disposed=true;
        try{unsubscribe();}catch(error){disposed=false;throw error;}
      };
      cleanup.push(dispose);
      const receipt=unsubscribe.ready;
      if(!receipt)return true;
      return withNativeDeadline(()=>receipt,2000).then(registered=>registered===true,()=>false)
        .then(registered=>{
          if(!registered||closed){try{dispose();}catch{/* optional observer */}}
          return registered&&!closed;
        });
    }catch{return false;}
  };
  let ambientAfter=0,stepsAfter=0;
  // Ordinary new observations affect the next request. A revoked source is
  // different: any unplayed composition carrying its old context is stale.
  let ambientEvidence=false,paceEvidence=false;
  const invalidateAmbient=()=>{
    if(ambientEvidence){revision++;ambientEvidence=false;}
    ambientAfter=Date.now();planner.invalidateAmbient();lastBird=lastBirdObservation=0;
  };
  const visible=()=>typeof document==="undefined"||document.visibilityState!=="hidden";
  let lastRoute=getSettingsSnapshot().microphonePreference;
  let lastAuto=getSettingsSnapshot().autoAudioRouting;
  let lastMusicOnly=getSettingsSnapshot().musicOnlyMode;
  let lastMusicKey=musicSettingsRevisionKey(getSettingsSnapshot());
  const revokeEvidence=()=>{
    // A confirmed sensor belongs to this live epoch. Release it now even if
    // another sensor START or a mutable route command is still settling.
    const releaseMicNow=ownsMic&&micEpoch===captureEpoch;
    const releaseStepsNow=ownsSteps&&stepsEpoch===captureEpoch;
    revokeRouteSelection();
    captureEpoch++;
    if(ambientEvidence||paceEvidence)revision++;
    ambientEvidence=paceEvidence=false;
    ambientAfter=stepsAfter=Date.now();
    planner.reset();lastBird=lastBirdObservation=0;
    if(releaseMicNow)void beginMicRelease();
    if(releaseStepsNow)void beginStepsRelease();
  };
  let pendingMicRelease:Promise<void>|undefined,pendingStepsRelease:Promise<void>|undefined;
  const releaseMic=async()=>{
    micEpoch=-1;
    // Invalidate before the native call, but do not discard the independent
    // step stream when only the microphone needs recovery.
    invalidateAmbient();
    if(ownsMic){
      const result=await Promise.resolve().then(()=>adapters.environment.stopCapture()).catch(()=>null);
      if(result?.ok)ownsMic=false;
    }
    ambientAfter=Date.now();
  };
  const releaseSteps=async()=>{
    stepsEpoch=-1;
    stepsAfter=Date.now();
    if(paceEvidence){revision++;paceEvidence=false;}
    planner.revokePaceEvidence(stepsAfter);
    if(ownsSteps){
      const result=await Promise.resolve().then(()=>adapters.activity.stopCapture?.()).catch(()=>null);
      if(result?.ok)ownsSteps=false;
    }
    stepsAfter=Date.now();
  };
  // Early dispatch and ordered reconciliation share exactly one release receipt.
  // Keep it until consumed, including an already settled failure. A later
  // explicit recovery may retry a failed owner, never a successfully released one.
  const beginMicRelease=()=>pendingMicRelease??=releaseMic();
  const beginStepsRelease=()=>pendingStepsRelease??=releaseSteps();
  const stopMic=async()=>{
    const pending=beginMicRelease();
    try{await pending;}finally{if(pendingMicRelease===pending)pendingMicRelease=undefined;}
  };
  const stopSteps=async()=>{
    const pending=beginStepsRelease();
    try{await pending;}finally{if(pendingStepsRelease===pending)pendingStepsRelease=undefined;}
  };
  const stopOwned=async()=>{
    // Retain ownership on failure. A full stop revokes both streams.
    await Promise.all([stopMic(),stopSteps()]);
    ambientAfter=stepsAfter=Date.now();
    planner.reset();lastBird=lastBirdObservation=0;
  };
  const reconcile=()=>{
    // A queued request must not adopt an epoch created by a later Stop/Resume.
    const epoch=captureEpoch;
    return lifecycle.enqueue(async()=>{
      const allowed=()=>epoch===captureEpoch&&requested&&captureEnabled&&!closed&&visible()&&!getSettingsSnapshot().musicOnlyMode;
      if(!allowed()){
        await stopOwned();
        return;
      }
      // A failed STOP retains ownership but never authorizes old evidence.
      const staleMic=pendingMicRelease!==undefined||(ownsMic&&micEpoch!==epoch);
      const staleSteps=pendingStepsRelease!==undefined||(ownsSteps&&stepsEpoch!==epoch);
      // A delayed microphone release must not postpone the independent
      // movement release after a rapid privacy change. Both still settle
      // before any new acquisition in this serialized lifecycle.
      if(staleMic||staleSteps)await Promise.all([
        staleMic?stopMic():Promise.resolve(),
        staleSteps?stopSteps():Promise.resolve(),
      ]);
      if(!allowed())return;
      // Start the two independent evidence streams together. A slow or
      // unregistered optional microphone cannot postpone walking cadence.
      // The outer lifecycle still owns both settlements before a full stop
      // or next epoch may finish; each branch rechecks revocation at dispatch.
      const startMic=async()=>{
        const routeReady=typeof routeObserved==="boolean"?routeObserved:await routeObserved;
        const micReady=typeof micObserved==="boolean"?micObserved:await micObserved;
        const micEndReady=typeof micEndObserved==="boolean"?micEndObserved:await micEndObserved;
        if(allowed()&&routeReady&&micReady&&micEndReady&&!ownsMic){
          const fault=micFaultVersion;
          ambientAfter=Date.now();
          const result=await Promise.resolve().then(()=>allowed()?adapters.environment.startCapture():unavailable("Запуск микрофона отозван")).catch(()=>null);
          // An error/timeout may still have opened native capture. Retain cleanup
          // ownership without admitting evidence until STOP is confirmed.
          ownsMic=result?.ok===true||result===null||result.code==="ERROR"||result.code==="TIMEOUT";
          if(result?.ok===true&&allowed()&&fault===micFaultVersion)micEpoch=epoch;
          else if(ownsMic)await stopMic();
        }
      };
      const startMotion=async()=>{
        const stepsReady=typeof stepsObserved==="boolean"?stepsObserved:await stepsObserved;
        // An optional motion source must have a matching release operation.
        // An incomplete adapter cannot be allowed to acquire native hardware.
        if(allowed()&&stepsReady&&!ownsSteps&&adapters.activity.startCapture&&adapters.activity.stopCapture){
          stepsAfter=Date.now();
          const result=await Promise.resolve().then(()=>allowed()?adapters.activity.startCapture?.():unavailable("Запуск датчика движения отозван")).catch(()=>null);
          ownsSteps=result?.ok===true||result===null||result?.code==="ERROR"||result?.code==="TIMEOUT";
          if(result?.ok===true&&allowed())stepsEpoch=epoch;
          else if(ownsSteps)await stopSteps();
        }
      };
      const attempts=await Promise.allSettled([startMic(),startMotion()]);
      // Do not release the outer lifecycle early if one adapter throws.
      for(const attempt of attempts)if(attempt.status==="rejected")throw attempt.reason;
      if(!allowed()){
        await stopOwned();
      }
    });
  };
  const unavailable=(message:string):Result=>({ok:false,code:"UNAVAILABLE",message});
  const controls:FermataLiveControls=Object.freeze({
    lockAtmosphere:async(locked:boolean):Promise<Result>=>{
      if(closed||!requested)return unavailable("Музыкальный сеанс не активен");
      const settings=getSettingsSnapshot();
      // Evaluate expiry BEFORE locking. Never preserve a stale or unknown
      // observation as though it were a confirmed environment.
      const plan=planner.plan(settings,Date.now());
      if(locked&&(settings.musicOnlyMode||!visible()||plan.atmosphere==="unknown"))
        return unavailable("Нет подтверждённой атмосферы для сохранения");
      if(plan.lockedAtmosphere!==locked){
        planner.setAtmosphereLock(locked);
        revision++;
      }
      return {ok:true,value:undefined};
    },
    undoAtmosphereChange:async():Promise<Result>=>{
      if(closed||!requested||!visible()||routePending||!ownsMic||micEpoch!==captureEpoch)
        return unavailable("Нет активного подтверждённого анализа атмосферы");
      if(!planner.undoAtmosphereChange(getSettingsSnapshot(),Date.now()))
        return unavailable("Нет предыдущей актуальной атмосферы");
      lastBird=0;
      revision++;
      return {ok:true,value:undefined};
    },
    requestNextVariation:async(settings:Settings):Promise<Result>=>{
      if(closed||!requested)return unavailable("Музыкальный сеанс не активен");
      if(musicSettingsRevisionKey(settings)!==musicSettingsRevisionKey(getSettingsSnapshot()))
        return unavailable("Настройки изменились, повторите команду");
      // Fence the unplayed remainder and the pending model request. Never
      // interrupt already admitted PCM or manufacture a new composition.
      revision++;
      return {ok:true,value:undefined};
    },
  });
  let controlsPublished=false;
  // Music-only controls belong to the admitted music request, not to the
  // optional native sensor admission. No settings/visibility callback may
  // acquire hardware before startCapture explicitly enables it.
  const activateMusic=()=>{
    if(closed)return;
    requested=true;
    if(!controlsPublished){
      controlsPublished=true;
      try{onControls?.(controls);}catch{/* optional listener cannot block music */}
    }
  };
  const startCapture=()=>{
    if(closed)return Promise.resolve();
    captureEnabled=true;
    activateMusic();
    return reconcile();
  };
  const stopCapture=(confirm=false)=>{
    requested=false;captureEnabled=false;revokeEvidence();
    // STOP is a release-only barrier. A later Resume cannot turn this queued
    // command into a START or invalidate its own release confirmation.
    return lifecycle.enqueue(async()=>{
      await stopOwned();
      if(confirm&&(ownsMic||ownsSteps))throw Error("Android не подтвердил освобождение датчиков при паузе");
    });
  };
  const suspendCapture=()=>stopCapture(true);
  const close=():Promise<void>=>{
    if(closing)return closing;
    closed=true;
    // Disable callbacks immediately, even when an Android stop is delayed.
    for(const unsub of cleanup.splice(0).reverse()){try{unsub();}catch{/* release others */}}
    closing=stopCapture().then(()=>{
      if(ownsMic||ownsSteps)throw Error("Android не подтвердил освобождение датчиков");
    }).catch(error=>{
      // Keep cleanup ownership but permit a later explicit recovery attempt.
      closing=undefined;
      throw error;
    });
    return closing;
  };
  try{
    if(typeof document!=="undefined"){
      const onVisibility=()=>{
        if(!visible()){
          revokeEvidence();
          void lifecycle.enqueue(stopOwned).catch(()=>undefined);
        }else if(requested&&captureEnabled)void reconcile().catch(()=>undefined);
      };
      document.addEventListener("visibilitychange",onVisibility);
      cleanup.push(()=>document.removeEventListener("visibilitychange",onVisibility));
    }
    cleanup.push(subscribeSettings(()=>{
      if(closed)return;
      const settings=getSettingsSnapshot();
      const key=musicSettingsRevisionKey(settings);
      if(key!==lastMusicKey){revision++;lastMusicKey=key;}
      const modeChanged=lastMusicOnly!==settings.musicOnlyMode;
      const routeChanged=lastRoute!==settings.microphonePreference||lastAuto!==settings.autoAudioRouting;
      if(modeChanged)revokeEvidence();
      if(requested&&captureEnabled){
        // Genre/mood or an unrelated UI update cannot repeatedly request
        // denied sensors or queue another native capture start.
        if(modeChanged||routeChanged)void reconcile().catch(()=>undefined);
        // The old route may still be opening. Fence its evidence now and
        // verify the latest preference after the ordered capture settles.
        if(visible()&&!settings.musicOnlyMode&&routeChanged){
          invalidateAmbient();
          revokeRouteSelection();
          const route=routeRevision;
          const controller=new AbortController();
          routeAbort=controller;
          routePending=true;
          // Ignore observations while switching, including queued old-route callbacks.
          void lifecycle.enqueue(async()=>{
            if(route!==routeRevision||controller.signal.aborted)return;
            const epoch=captureEpoch;
            const current=()=>!controller.signal.aborted&&epoch===captureEpoch&&route===routeRevision&&requested&&!closed&&visible()&&ownsMic&&micEpoch===epoch&&!getSettingsSnapshot().musicOnlyMode;
            try{
              if(current()){
                const selected=await adapters.router.chooseBestSupportedRoute(controller.signal);
                // Both positive and negative late receipts are obsolete after
                // privacy/visibility changes or a newer route preference.
                if(!current())return;
                if(!selected.ok){await stopMic();}
              }
            }catch{if(current())await stopMic();}
            finally{if(route===routeRevision){invalidateAmbient();routePending=false;routeAbort=undefined;}}
          }).catch(()=>undefined);
        }
      }
      lastRoute=settings.microphonePreference;lastAuto=settings.autoAudioRouting;
      lastMusicOnly=settings.musicOnlyMode;
    }));
    if(adapters.environment.observeCaptureEnded){
      micEndObserved=subscribeOptional(()=>adapters.environment.observeCaptureEnded!(()=>{
        if(closed||!requested)return;
        micFaultVersion++;
        revokeRouteSelection();
        // Reject evidence immediately, even if the native release is delayed.
        const owned=ownsMic&&micEpoch===captureEpoch;
        const epoch=captureEpoch;
        micEpoch=-1;invalidateAmbient();
        if(owned)void lifecycle.enqueue(async()=>{
          // The first matching end owns this release. Duplicate end events
          // may fence a pending START but cannot revoke queued cleanup.
          if(epoch===captureEpoch&&ownsMic&&micEpoch===-1)
            await stopMic();
        }).catch(()=>undefined);
        // No automatic restart loop after an unavailable microphone.
        // Existing explicit route/privacy/visibility actions can reconcile.
      }));
    }
    routeObserved=subscribeOptional(()=>adapters.router.observeInputOutputChanges(()=>{
      if(!closed)invalidateAmbient();
    }));
    micObserved=routeObserved===false?false:subscribeOptional(()=>adapters.environment.observeEnvironment(e=>{
      if(closed||!requested||!visible()||routePending||!ownsMic||micEpoch!==captureEpoch)return;
      const settings=getSettingsSnapshot();
      const age=Date.now()-e.timestamp;
      if(settings.musicOnlyMode||!Number.isSafeInteger(e.timestamp)||e.timestamp<ambientAfter||age<0||age>12000||
         !known.has(e.label as Atmosphere))return;
      if(planner.observeAmbient({atmosphere:e.label as Atmosphere,confidence:e.confidence,timestamp:e.timestamp},settings))ambientEvidence=true;
      // The planner also returns false for a valid same-scene observation.
      // Independently fence the chronology of bird confirmation windows.
      if(e.timestamp<=lastBirdObservation)return;
      lastBirdObservation=e.timestamp;
      if(e.label==="nature"&&typeof e.rawLabel==="string"&&birdClass.test(e.rawLabel)&&
         Number.isFinite(e.confidence)&&e.confidence>=.65&&e.confidence<=1){
        if(lastBird>0&&e.timestamp-lastBird>=650&&e.timestamp-lastBird<=10000)
          planner.observeConfirmedBird(e.timestamp);
        lastBird=e.timestamp;
      }else lastBird=0;
    }));
    stepsObserved=subscribeOptional(()=>adapters.activity.observeWalkingRunningTransportRest(e=>{
      if(closed||!requested||!visible()||!ownsSteps||stepsEpoch!==captureEpoch||getSettingsSnapshot().musicOnlyMode||
         typeof e.timestamp!=="number"||!Number.isSafeInteger(e.timestamp)||e.timestamp<stepsAfter)return;
      const age=Date.now()-e.timestamp;
      if(age<0||age>4500)return;
      if(e.activity==="unknown"||
         ((e.activity==="rest"||e.activity==="transport")&&Number.isFinite(e.confidence)&&e.confidence>=.55&&e.confidence<=1)){
        // A genuine discontinuity revokes a pending step-conditioned score,
        // not already accepted PCM. Ordinary cadence updates remain non-disruptive.
        if(planner.invalidatePace(e.timestamp)&&paceEvidence){
          paceEvidence=false;
          revision++;
        }
        return;
      }
      if((e.activity==="walking"||e.activity==="running")&&typeof e.bpm==="number")
        if(planner.observePace({bpm:e.bpm,confidence:e.confidence,timestamp:e.timestamp}))paceEvidence=true;
    }));
  }catch(error){void close().catch(()=>undefined);throw error;}
  return {inputs:{currentSettings:getSettingsSnapshot,
    currentPlan:()=>planner.plan(getSettingsSnapshot(),Date.now()),
    currentFavorites:()=>favorites().slice(),
    revision:()=>revision},close,activateMusic,startCapture,stopCapture,suspendCapture};
}
