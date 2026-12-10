import {withTimeout,type MusicEngine,type MusicLibrary,type Result,type SessionState} from "./engine";
import type {Settings} from "./settings";
import {withNativeDeadline} from "./native-call-deadline";
type StoredStatus={state:"playing"|"paused"|"preparing"|"stopped";clipId:string};
type ReadStored=()=>Promise<StoredStatus|null>;
type SourceFailure=Extract<Result,{ok:false}>;
const unavailable=(message:string):SourceFailure=>({ok:false,code:"UNAVAILABLE",message});
const transitionBusy=()=>unavailable("Предыдущая команда переключения музыки ещё выполняется");
let switching=false;
/** Shared across mounted screens and primary commands. Emergency Stop remains independent. */
export async function withMusicSourceHandoff<T>(work:()=>Promise<T>,failed:(result:SourceFailure)=>T):Promise<T>{
  if(switching)return failed(transitionBusy());
  switching=true;
  try{return await work();}
  catch(error){return failed({ok:false,code:"ERROR",message:error instanceof Error?error.message:"Не удалось переключить музыку"});}
  finally{switching=false;}
}
function handoff(work:()=>Promise<Result>):Promise<Result>{
  return withMusicSourceHandoff(work,result=>result);
}
function currentPhase(engine:MusicEngine):SessionState|undefined{
  let phase:SessionState|undefined;
  const off=engine.observeEngineState(value=>{phase=value;});
  off();
  return phase;
}
function liveOwner(state:SessionState|undefined):boolean{
  return state==="LIVE"||state==="PREPARING"||state==="PAUSED";
}
export function canReturnToLive(state:SessionState,stored:StoredStatus):boolean{
  return state!=="LIVE"&&state!=="PREPARING"&&state!=="RECOVERING"&&stored.state!=="preparing"&&
    (state==="PAUSED"||stored.state==="playing"||stored.state==="paused");
}
function confirmedStopped(status:StoredStatus|null):boolean{
  return status?.state==="stopped"&&status.clipId==="";
}
/** Selection in either Player or History may replace a live owner only after
 * its actual terminal cleanup receipt. No new WAV on an unknown Stop. */
export function playStoredAfterLiveRelease(engine:MusicEngine,library:MusicLibrary,id:string):Promise<Result>{
  return handoff(async()=>{
    const phase=currentPhase(engine);
    if(phase===undefined||phase==="RECOVERING")return transitionBusy();
    if(liveOwner(phase)){
      const stopped=await withTimeout(engine.stopLiveSession(),12_000);
      if(!stopped.ok)return stopped;
      if(currentPhase(engine)!=="IDLE")return unavailable("Не подтверждено завершение живой музыки");
    }
    return withTimeout(library.playStoredClip(id),5000);
  });
}
/** Existing return-to-live button: do not interrupt a saved WAV if the
 * licensed engine cannot play. A Stop request is not a Stop receipt. */
export function returnToLive(engine:MusicEngine,library:MusicLibrary,settings:Settings,readStored:ReadStored):Promise<Result>{
  return handoff(async()=>{
    const available=await withTimeout(engine.checkAvailability(),12_000);
    if(!available.ok)return available;
    const phase=currentPhase(engine);
    if(phase===undefined||phase==="LIVE"||phase==="PREPARING"||phase==="RECOVERING")
      return transitionBusy();
    const status=await withNativeDeadline(readStored,2500);
    if(!status)return unavailable("Не подтверждено состояние WAV");
    if(!confirmedStopped(status)){
      if(status.state==="preparing"||status.state==="stopped"||!status.clipId)
        return unavailable("Не подтверждён текущий WAV");
      const requested=await withTimeout(library.stopStoredClip(),5000);
      if(!requested.ok)return requested;
      const deadline=performance.now()+5000;
      let stopped=false;
      while(performance.now()<deadline){
        const remaining=Math.floor(deadline-performance.now());
        if(remaining<1)break;
        const receipt=await withNativeDeadline(readStored,Math.min(2500,remaining));
        if(performance.now()>=deadline)break;
        if(confirmedStopped(receipt)){stopped=true;break;}
        if(!receipt||receipt.clipId!==status.clipId||receipt.state==="preparing")break;
        await new Promise<void>(resolve=>setTimeout(resolve,100));
      }
      if(!stopped)return unavailable("Android не подтвердил остановку WAV");
    }
    const current=currentPhase(engine);
    if(current===undefined||current==="LIVE"||current==="PREPARING"||current==="RECOVERING")
      return transitionBusy();
    return current==="PAUSED"?withTimeout(engine.resumeSession(),12_000):
      withTimeout(engine.startLiveSession(settings),12_000);
  });
}
