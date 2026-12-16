import {getAdapters,type ClipMeta,type Unsubscribe,type MusicEngine,type Result} from "./engine";
import {getSettingsSnapshot,subscribeSettings,type Settings} from "./settings";
import {NativeSensorOperations} from "./serial-native-operations";
import {withNativeDeadline} from "./native-call-deadline";
import {MusicControlPlanner} from "./music-control";
import {musicSettingsRevisionKey} from "./music-preferences";
import {createFavoriteAwareRevision} from "./music-catalog-refresh";
import type {Atmosphere} from "./environment-smoothing";
import type {LiveMusicRequestInputs} from "./adaptive-midi-source";

/** Only explicit commands for an existing, admitted live session.
 * A positive result means the next composition request was changed, not
 * that audio has already been generated or played. */
export type FermataLiveControls=Pick<MusicEngine,"lockAtmosphere"|"toggleAtmosphereLock"|"requestNextVariation"|"undoAtmosphereChange">;
const known=new Set<Atmosphere>(["rain","traffic","nature","indoor","quiet"]);
const birdClass=/\b(?:bird|birds|birdsong|chirp|chirping|tweet)\b/i;
const windClass=/\b(?:wind|windy)\b/i;

/** Explicit music session owns the subscriptions. Does not request permission,
 * open a microphone until explicit ordinary or early capture after Play and
 * package checks, or fabricate pace. Ordinary sensor events update the next
 * composition, never invalidate an already running model invocation. */
export function createLiveFermataInputs(favorites:()=>ClipMeta[],onControls?:(controls:FermataLiveControls)=>void):{
  inputs:LiveMusicRequestInputs;close:()=>Promise<void>;activateMusic:()=>void;startEarlyMotion:()=>Promise<void>;startEarlyMicrophone:(eligible:()=>boolean)=>Promise<void>;startCapture:()=>Promise<void>;stopCapture:()=>Promise<void>;suspendCapture:()=>Promise<void>;
}{
  const adapters=getAdapters();
  const planner=new MusicControlPlanner();
  const cleanup:Unsubscribe[]=[];
  let closed=false,revision=0,lastBird=0,lastBirdObservation=0,lastWind=0;
  const requestRevision=createFavoriteAwareRevision(()=>revision);
  const lifecycle=new NativeSensorOperations();
  let requested=false,captureEnabled=false,earlyMotionEnabled=false,earlyMicEnabled=false,ownsMic=false,ownsSteps=false;
  let earlyMicAdmission:(()=>boolean)|undefined;
  let earlyMicPressure=false;
  let pressureObserved:boolean|Promise<boolean>=true;
  let captureEpoch=0,micEpoch=-1,stepsEpoch=-1,micFaultVersion=0,stepsFaultVersion=0;
  let closing:Promise<void>|undefined;
  let routeRevision=0,routePending=false;
  let routeAbort:AbortController|undefined;
  const revokeRouteSelection=()=>{
    routeRevision++;
    routeAbort?.abort();routeAbort=undefined;
    routePending=false;
  };
  type Observation=boolean|Promise<boolean>;
  let routeObserved:Observation=false,micObserved:Observation=false,stepsObserved:Observation=false,micEndObserved:Observation=true,stepsEndObserved:Observation=true,foregroundObserved:Observation=true;
  let nativeForeground=true;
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
    ambientAfter=Date.now();planner.invalidateAmbient();lastBird=lastBirdObservation=lastWind=0;
  };
  const visible=()=>nativeForeground&&(typeof document==="undefined"||document.visibilityState!=="hidden");
  let lastRoute=getSettingsSnapshot().microphonePreference;
  let lastAuto=getSettingsSnapshot().autoAudioRouting;
  let lastMusicOnly=getSettingsSnapshot().musicOnlyMode;
  const textureConsent=(s:Settings)=>s.useOfEnvironmentSounds==="mixProcessed"&&s.processedAmbientConsent===true&&!s.musicOnlyMode
    ?(1+Number(s.processedAmbientExtendedConsent===true)*2+Number(s.processedAmbientTransportConsent===true)*4):0;
  let lastTextureConsent=textureConsent(getSettingsSnapshot());
  let lastMusicKey=musicSettingsRevisionKey(getSettingsSnapshot());
  const revokeEvidence=()=>{
    // A confirmed sensor belongs to this live epoch. Release it now even if
    // another sensor START or a mutable route command is still settling.
    earlyMotionEnabled=false;earlyMicEnabled=false;earlyMicAdmission=undefined;
    const releaseMicNow=ownsMic&&micEpoch===captureEpoch;
    const releaseStepsNow=ownsSteps&&stepsEpoch===captureEpoch;
    revokeRouteSelection();
    captureEpoch++;
    if(ambientEvidence||paceEvidence)revision++;
    ambientEvidence=paceEvidence=false;
    ambientAfter=stepsAfter=Date.now();
    planner.reset();lastBird=lastBirdObservation=lastWind=0;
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
    planner.reset();lastBird=lastBirdObservation=lastWind=0;
  };
  const reconcile=(microphoneOnly=false,motionOnly=false)=>{
    // Reserve each lane synchronously: a later route change follows the
    // microphone START, never the unrelated motion START. Full privacy
    // barriers still reserve both lanes and wait for every old owner.
    const epoch=captureEpoch;
    const allowed=()=>epoch===captureEpoch&&requested&&!closed&&visible()&&!getSettingsSnapshot().musicOnlyMode&&
      (captureEnabled||(earlyMicEnabled&&!earlyMicPressure&&getSettingsSnapshot().batteryMode==="maxPerformance"&&
        ((ownsMic&&micEpoch===epoch)||earlyMicAdmission?.()===true)));
    const motionAllowed=()=>epoch===captureEpoch&&requested&&!closed&&visible()&&!getSettingsSnapshot().musicOnlyMode&&
      (captureEnabled||(earlyMotionEnabled&&getSettingsSnapshot().batteryMode==="maxPerformance"));
    const startMic=async()=>{
      const foregroundReady=typeof foregroundObserved==="boolean"?foregroundObserved:await foregroundObserved;
      if(!foregroundReady)return;
      if(!allowed()){await stopMic();return;}
      if(pendingMicRelease!==undefined||(ownsMic&&micEpoch!==epoch))await stopMic();
      if(!allowed())return;
      // The optional early path must have a confirmed resource observer.
      // Ordinary post-sound capture retains its independent admission.
      if(!captureEnabled){
        const pressureReady=typeof pressureObserved==="boolean"?pressureObserved:await pressureObserved;
        if(!captureEnabled&&(!pressureReady||!allowed()))return;
      }
      const routeReady=typeof routeObserved==="boolean"?routeObserved:await routeObserved;
      const micReady=typeof micObserved==="boolean"?micObserved:await micObserved;
      const micEndReady=typeof micEndObserved==="boolean"?micEndObserved:await micEndObserved;
      if(allowed()&&routeReady&&micReady&&micEndReady&&!ownsMic){
        const fault=micFaultVersion;
        ambientAfter=Date.now();
        const result=await Promise.resolve().then(()=>allowed()?adapters.environment.startCapture():unavailable("Запуск микрофона отозван")).catch(()=>null);
        ownsMic=result?.ok===true||result===null||result.code==="ERROR"||result.code==="TIMEOUT";
        if(result?.ok===true&&allowed()&&fault===micFaultVersion)micEpoch=epoch;
        else if(ownsMic)await stopMic();
      }
    };
    const startMotion=async()=>{
      const foregroundReady=typeof foregroundObserved==="boolean"?foregroundObserved:await foregroundObserved;
      if(!foregroundReady)return;
      if(!motionAllowed()){await stopSteps();return;}
      if(pendingStepsRelease!==undefined||(ownsSteps&&stepsEpoch!==epoch))await stopSteps();
      if(!motionAllowed())return;
      const stepsReady=typeof stepsObserved==="boolean"?stepsObserved:await stepsObserved;
      const stepsEndReady=typeof stepsEndObserved==="boolean"?stepsEndObserved:await stepsEndObserved;
      if(motionAllowed()&&stepsReady&&stepsEndReady&&!ownsSteps&&adapters.activity.startCapture&&adapters.activity.stopCapture){
        const fault=stepsFaultVersion;
        stepsAfter=Date.now();
        const result=await Promise.resolve().then(()=>motionAllowed()?adapters.activity.startCapture?.():unavailable("Запуск датчика движения отозван")).catch(()=>null);
        ownsSteps=result?.ok===true||result===null||result?.code==="ERROR"||result?.code==="TIMEOUT";
        if(result?.ok===true&&motionAllowed()&&fault===stepsFaultVersion)stepsEpoch=epoch;
        else if(ownsSteps)await stopSteps();
      }
    };
    const microphone=motionOnly?Promise.resolve():lifecycle.enqueueFor("microphone",startMic);
    const motion=microphoneOnly?Promise.resolve():lifecycle.enqueueFor("motion",startMotion);
    return Promise.allSettled([microphone,motion]).then(attempts=>{
      for(const attempt of attempts)if(attempt.status==="rejected")throw attempt.reason;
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
    toggleAtmosphereLock:async():Promise<Result>=>controls.lockAtmosphere(!planner.isAtmosphereLocked),
    undoAtmosphereChange:async():Promise<Result>=>{
      if(closed||!requested||!visible()||routePending||!ownsMic||micEpoch!==captureEpoch)
        return unavailable("Нет активного подтверждённого анализа атмосферы");
      if(!planner.undoAtmosphereChange(getSettingsSnapshot(),Date.now()))
        return unavailable("Нет предыдущей актуальной атмосферы");
      lastBird=lastWind=0;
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
  // Early motion never starts microphone/YAMNet or requests permission.
  const startEarlyMotion=()=>{
    if(closed||!requested||!visible()||captureEnabled||earlyMotionEnabled||
        getSettingsSnapshot().musicOnlyMode||getSettingsSnapshot().batteryMode!=="maxPerformance")return Promise.resolve();
    earlyMotionEnabled=true;
    return reconcile(false,true);
  };
  // The warm-path caller supplies its current Play/resource/permission
  // admission. No permission UI, no new capture owner, no waiting for music.
  const startEarlyMicrophone=(eligible:()=>boolean)=>{
    if(closed||!requested||!visible()||captureEnabled||earlyMicEnabled||earlyMicPressure||
        getSettingsSnapshot().musicOnlyMode||getSettingsSnapshot().batteryMode!=="maxPerformance"||!eligible())
      return Promise.resolve();
    earlyMicEnabled=true;earlyMicAdmission=eligible;
    return reconcile(true);
  };
  const startCapture=()=>{
    if(closed)return Promise.resolve();
    captureEnabled=true;earlyMotionEnabled=false;earlyMicEnabled=false;earlyMicAdmission=undefined;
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
    // Android can pause an Activity without changing WebView visibility
    // (permission dialog, overlay, split-screen). Both gates must be open.
    let wasVisible=visible();
    const onVisibility=()=>{
      if(closed)return;
      const nowVisible=visible();
      if(nowVisible===wasVisible)return;
      wasVisible=nowVisible;
      if(!nowVisible){
        revokeEvidence();
        void lifecycle.enqueue(stopOwned).catch(()=>undefined);
      }else if(requested&&captureEnabled)void reconcile().catch(()=>undefined);
    };
    if(typeof document!=="undefined"){
      document.addEventListener("visibilitychange",onVisibility);
      cleanup.push(()=>document.removeEventListener("visibilitychange",onVisibility));
    }
    if(adapters.permissions.observeSensorForeground){
      foregroundObserved=subscribeOptional(()=>adapters.permissions.observeSensorForeground!(foreground=>{
        if(closed)return;
        nativeForeground=foreground===true;
        onVisibility();
      }));
    }
    // A pressure warning during optional pre-sound analysis permanently
    // revokes that early lane for this Play, including a pending START.
    // The independent motion owner and mandatory music path remain intact.
    if(adapters.performance.observeResourcePressure){
      pressureObserved=subscribeOptional(()=>adapters.performance.observeResourcePressure!(()=>{
        if(closed||captureEnabled)return;
        earlyMicPressure=true;
        if(!earlyMicEnabled)return;
        earlyMicEnabled=false;earlyMicAdmission=undefined;micFaultVersion++;
        const owned=ownsMic&&micEpoch===captureEpoch;
        micEpoch=-1;invalidateAmbient();
        if(owned)void beginMicRelease();
        void lifecycle.enqueueFor("microphone",async()=>{await stopMic();}).catch(()=>undefined);
      }));
    }
    cleanup.push(subscribeSettings(()=>{
      if(closed)return;
      const settings=getSettingsSnapshot();
      const key=musicSettingsRevisionKey(settings);
      if(key!==lastMusicKey){revision++;lastMusicKey=key;}
      const textureChanged=lastTextureConsent!==textureConsent(settings);
      const modeChanged=lastMusicOnly!==settings.musicOnlyMode||textureChanged;
      const routeChanged=lastRoute!==settings.microphonePreference||lastAuto!==settings.autoAudioRouting;
      if(modeChanged)revokeEvidence();
      if(!captureEnabled&&((earlyMotionEnabled||earlyMicEnabled)&&settings.batteryMode!=="maxPerformance"||earlyMicEnabled&&routeChanged)){
        revokeEvidence();
        void lifecycle.enqueue(stopOwned).catch(()=>undefined);
      }else if(modeChanged&&!captureEnabled){
        void lifecycle.enqueue(stopOwned).catch(()=>undefined);
      }
      if(requested&&captureEnabled){
        // Genre/mood or an unrelated UI update cannot repeatedly request
        // denied sensors or queue another native capture start.
        if(modeChanged){
          // Privacy transition is an exclusive release barrier, even if the
          // user immediately changes the setting back before STOP settles.
          void lifecycle.enqueue(stopOwned).catch(()=>undefined);
          if(!settings.musicOnlyMode)void reconcile().catch(()=>undefined);
        }else if(routeChanged&&!settings.musicOnlyMode){
          // Changing a microphone preference cannot retry an absent step sensor.
          void reconcile(true).catch(()=>undefined);
        }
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
          void lifecycle.enqueueFor("microphone",async()=>{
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
      lastTextureConsent=textureConsent(settings);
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
        if(owned){
          // Begin release immediately, even while movement or route work is
          // pending. Ordered reconciliation consumes the same receipt.
          void beginMicRelease();
          void lifecycle.enqueueFor("microphone",async()=>{
            if(epoch===captureEpoch&&ownsMic&&micEpoch===-1)
              await stopMic();
          }).catch(()=>undefined);
        }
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
      const windThreshold=settings.environmentReaction==="weak"?.8:settings.environmentReaction==="strong"?.53:.65;
      if(e.label==="nature"&&typeof e.rawLabel==="string"&&windClass.test(e.rawLabel)&&
         Number.isFinite(e.confidence)&&e.confidence>=windThreshold&&e.confidence<=1){
        if(lastWind>0&&e.timestamp-lastWind>=650&&e.timestamp-lastWind<=10000)
          planner.observeConfirmedWind(e.timestamp);
        lastWind=e.timestamp;
      }else lastWind=0;
    }));
    if(adapters.activity.observeCaptureEnded){
      stepsEndObserved=subscribeOptional(()=>adapters.activity.observeCaptureEnded!(()=>{
        if(closed||!requested)return;
        stepsFaultVersion++;
        const owned=ownsSteps&&stepsEpoch===captureEpoch;
        stepsEpoch=-1;
        stepsAfter=Date.now();
        if(paceEvidence){revision++;paceEvidence=false;}
        planner.revokePaceEvidence(stepsAfter);
        if(owned){
          void beginStepsRelease();
          void lifecycle.enqueueFor("motion",async()=>{await stopSteps();}).catch(()=>undefined);
        }
      }));
    }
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
    revision:requestRevision},close,activateMusic,startEarlyMotion,startEarlyMicrophone,startCapture,stopCapture,suspendCapture};
}
