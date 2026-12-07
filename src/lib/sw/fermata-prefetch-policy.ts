import type {Settings} from "./settings";
export type PrefetchHealth=Readonly<{lowMemory?:boolean;thermalStatus?:number;battery?:number;powerSaveMode?:boolean}>;

/** Existing Android battery/thermal thresholds govern extra speculative work,
 * not the mandatory next composition. No substitute for native inference guards. */
export function allowsFermataPrefetch(health:PrefetchHealth|null,measuredAt:number,now:number,
  mode:Settings["batteryMode"]):boolean{
  if(!health||!Number.isFinite(measuredAt)||!Number.isFinite(now)||
     now<measuredAt||now-measuredAt>15_000||health.lowMemory!==false)return false;
  const {thermalStatus,battery}=health;
  if(typeof thermalStatus!=="number"||!Number.isInteger(thermalStatus)||thermalStatus<0||thermalStatus>=3||
     typeof battery!=="number"||!Number.isInteger(battery)||battery<0||battery>100)return false;
  if(mode!=="maxPerformance"&&health.powerSaveMode!==false)return false;
  return battery>(mode==="maxPerformance"?5:15);
}


/** Keep resource evidence local to one stable playback phase. A stale read
 * never postpones a new phase's measurement, or overwrites its evidence.
 * The underlying native read is bounded; at most one read is outstanding
 * per phase and repeated polls use the existing ten-second interval. */
export function createFermataPrefetchHealth(read:()=>Promise<PrefetchHealth|null>,
  currentPhase:()=>number|undefined,cancelled:()=>boolean,clock:()=>number=()=>performance.now()){
  let health:PrefetchHealth|null=null,measuredAt=-Infinity;
  let healthPhase:number|undefined,lastRequest=-Infinity,requestedPhase:number|undefined;
  let pending=false;
  let pressureRevision=0,pressureAt=-Infinity;
  // An event revokes cached and in-flight resource evidence immediately.
  // A fresh complete snapshot after the cooldown is the only way back.
  // No interruption of a mandatory or already admitted native score.
  const invalidate=()=>{
    if(cancelled())return;
    pressureRevision++;
    pressureAt=clock();
    health=null;healthPhase=undefined;measuredAt=-Infinity;
  };
  const refresh=()=>{
    const phase=currentPhase(),now=clock();
    if(cancelled()||phase===undefined||now-pressureAt<10_000||
       (requestedPhase===phase&&(pending||now-lastRequest<10_000)))return;
    requestedPhase=phase;lastRequest=now;pending=true;
    const revision=pressureRevision;
    const current=()=>!cancelled()&&currentPhase()===phase&&requestedPhase===phase&&revision===pressureRevision;
    void Promise.resolve().then(()=>current()?read():null).then(snapshot=>{
      if(current()){health=snapshot;healthPhase=phase;measuredAt=now;}
    }).catch(()=>{if(current()){health=null;healthPhase=phase;}}).finally(()=>{
      if(requestedPhase===phase)pending=false;
    });
  };
  const allows=(mode:Settings["batteryMode"]):boolean=>{
    const phase=currentPhase();
    const now=clock();
    return !cancelled()&&phase!==undefined&&healthPhase===phase&&now-pressureAt>=10_000&&
      allowsFermataPrefetch(health,measuredAt,now,mode);
  };
  return {refresh,allows,invalidate};
}
