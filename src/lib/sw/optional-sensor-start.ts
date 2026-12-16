/** A sensor is an optional source of musical context, never a prerequisite.
 * Schedule capture only for the still-active, explicitly prepared session.
 * Do not let a delayed or failing sensor prevent the first score request.
 * The capture owner retains responsibility for serialised stop/cleanup.
 */
export function startOptionalSensorCapture(start:(()=>Promise<void>)|undefined,
  cancelled:()=>boolean):void {
  if(!start||cancelled())return;
  void Promise.resolve().then(async()=>{
    if(!cancelled())await start();
  }).catch(()=>undefined);
}

/** A new Play can stop waiting for old sensor cleanup without revoking its
 * actual native owner. Only a confirmed receipt authorizes new capture. */
export async function waitForPreviousSensorCleanup(close:()=>Promise<void>,
  signal?:AbortSignal,isCancelled?:()=>boolean):Promise<boolean>{
  const cancelled=()=>signal?.aborted===true||isCancelled?.()===true;
  if(cancelled())return false;
  const deadline=performance.now()+8000;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let poll:ReturnType<typeof setInterval>|undefined;
  let detach=()=>{};
  const guard=new Promise<boolean>((resolve,reject)=>{
    const stop=()=>resolve(false);
    signal?.addEventListener("abort",stop,{once:true});
    detach=()=>signal?.removeEventListener("abort",stop);
    if(isCancelled)poll=setInterval(()=>{if(cancelled())stop();},100);
    timer=setTimeout(()=>{
      if(cancelled())stop();
      else reject(Error("Датчики предыдущего сеанса ещё заняты"));
    },8000);
    if(cancelled())stop();
  });
  try{
    const released=await Promise.race([Promise.resolve().then(async()=>{
      if(cancelled())return false;
      if(performance.now()>=deadline)throw Error("Датчики предыдущего сеанса ещё заняты");
      await close();return true;
    }),guard]);
    if(!released||cancelled())return false;
    if(performance.now()>=deadline)throw Error("Датчики предыдущего сеанса ещё заняты");
    return true;
  }finally{
    detach();if(timer!==undefined)clearTimeout(timer);if(poll!==undefined)clearInterval(poll);
  }
}


/** Old sensor cleanup is an admission gate for hardware, not for music.
 * Only one optional capture attempt per phase may confirm that release.
 * Pause/Stop revokes the wait without discarding the previous native owner. */
export function createOptionalCaptureAdmission(deps:{
  previousClose:()=> (()=>Promise<void>)|undefined;
  confirmPreviousClose:(close:()=>Promise<void>)=>boolean;
  start:()=>Promise<void>;
  cancelled:()=>boolean;
  /** Privacy/visibility gate applies to recovering an older hardware owner. */
  canRecover?:()=>boolean;
}):{start:()=>Promise<void>;revoke:()=>void}{
  let pending:Promise<void>|undefined;
  let owner:AbortController|undefined;
  const revoke=()=>{
    owner?.abort();owner=undefined;pending=undefined;
  };
  const start=():Promise<void>=>{
    if(deps.cancelled())return Promise.resolve();
    if(pending)return pending;
    const controller=new AbortController();
    owner=controller;
    const current=()=>owner===controller&&!controller.signal.aborted&&!deps.cancelled();
    const operation=Promise.resolve().then(async()=>{
      if(!current())return;
      const previous=deps.previousClose();
      if(previous){
        const recoverAllowed=()=>current()&&deps.canRecover?.()!==false;
        if(!recoverAllowed())return;
        if(!await waitForPreviousSensorCleanup(previous,controller.signal,()=>!recoverAllowed())||!recoverAllowed())return;
        if(!deps.confirmPreviousClose(previous))return;
      }
      if(current()&&!deps.previousClose())await deps.start();
    }).catch(()=>{/* Optional capture failure never rejects base music. */}).finally(()=>{
      if(owner===controller){owner=undefined;pending=undefined;}
    });
    pending=operation;
    return operation;
  };
  return {start,revoke};
}


/** One initial capture request, then at most one recovery request per newly
 * admitted composition. Internal sample retries and continuations must not
 * become permission or sensor restart loops. */
export function createOptionalCaptureSchedule(start:(()=>Promise<void>)|undefined,
  cancelled:()=>boolean,shouldRecover:()=>boolean){
  let initialScheduled=false;
  return {
    forComposition:()=>{
      let scheduled=false;
      return ()=>{
        if(scheduled||cancelled())return;
        const initial=!initialScheduled;
        if(!initial&&!shouldRecover())return;
        scheduled=true;initialScheduled=true;
        startOptionalSensorCapture(start,()=>cancelled()||(!initial&&!shouldRecover()));
      };
    },
  };
}

// Early recognition is optional even on a fast device. Never request a
// permission, wait for a previous hardware owner, or hold first PCM.
// Keep this probe outside the model's native inference window.
export type EarlyCaptureHealth=Readonly<{lowMemory?:boolean;thermalStatus?:number;battery?:number;powerSaveMode?:boolean;ramMb?:number}>;
export function allowsEarlyCapture(health:EarlyCaptureHealth|null):boolean{
  return health?.lowMemory===false&&health.powerSaveMode===false&&
    typeof health.thermalStatus==="number"&&Number.isInteger(health.thermalStatus)&&
    health.thermalStatus>=0&&health.thermalStatus<=1&&
    typeof health.battery==="number"&&Number.isInteger(health.battery)&&
    health.battery>=40&&health.battery<=100;
}

/** Before the first model request, YAMNet needs more headroom than motion.
 * A previously prepared package is essential: unknown/cold devices fall
 * back to the existing synthesis/first-sound capture policy. */
export function allowsWarmEarlyMicrophone(health:EarlyCaptureHealth|null,warm:boolean):boolean{
  return warm&&allowsEarlyCapture(health)&&health?.thermalStatus===0&&
    typeof health.battery==="number"&&health.battery>=50&&
    typeof health.ramMb==="number"&&Number.isFinite(health.ramMb)&&health.ramMb>=2048;
}

/** Cold extraction is more demanding than a prepared cache. Only an
 * affirmative idle/cold receipt plus stronger headroom and the pressure
 * observer can admit optional capture. Unknown evidence fails closed. */
export function allowsColdEarlyMicrophone(health:EarlyCaptureHealth|null,cold:boolean,
  pressureSupported:boolean,remainingMs:number):boolean{
  return cold&&pressureSupported&&allowsEarlyCapture(health)&&health?.thermalStatus===0&&
    typeof health.battery==="number"&&health.battery>=70&&
    typeof health.ramMb==="number"&&Number.isFinite(health.ramMb)&&health.ramMb>=4096&&
    Number.isFinite(remainingMs)&&remainingMs>=45_000;
}

/** Exactly one read-only, non-blocking early admission probe per Play.
 * A late or failed probe leaves the ordinary first-hardware capture path
 * available; it cannot dispatch after Stop, privacy or the phase changed. */
export function createEarlyCaptureProbe(deps:{
  eligible:()=>boolean;readHealth:()=>Promise<EarlyCaptureHealth|null>;
  microphoneGranted:()=>Promise<boolean>;start:()=>void;
  clock?:()=>number;
}):()=>void{
  let attempted=false;
  const clock=deps.clock??(()=>performance.now());
  return ()=>{
    if(attempted||!deps.eligible())return;
    attempted=true;
    const started=clock();
    void Promise.resolve().then(async()=>{
      if(!deps.eligible())return;
      const [health,granted]=await Promise.all([deps.readHealth(),deps.microphoneGranted()]);
      const elapsed=clock()-started;
      if(!Number.isFinite(elapsed)||elapsed<0||elapsed>2000||
         !granted||!allowsEarlyCapture(health)||!deps.eligible())return;
      deps.start();
    }).catch(()=>{/* Normal first-hardware capture remains independent. */});
  };
}
