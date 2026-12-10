import {withTimeout,type MusicEngine,type MusicLibrary,type Result,type SessionState} from "./engine";
import type {Settings} from "./settings";
import {withMusicSourceHandoff} from "./player-handoff";

type StoredPlayback={state:"playing"|"paused"|"stopped"|"preparing";clipId:string};
type ReadStored=()=>Promise<StoredPlayback|null>;
type PrimaryAction="pause-stored"|"resume-stored"|"pause-live"|"resume-live"|"start-live"|"check-live-or-saved"|"blocked";
export function primaryPlayerAction(state:SessionState,stored:StoredPlayback,latestClipId?:string):PrimaryAction{
  if(stored.state==="preparing"||state==="RECOVERING")return "blocked";
  if(stored.state==="playing")return "pause-stored";
  if(stored.state==="paused"&&stored.clipId)return "resume-stored";
  if(stored.state!=="stopped")return "blocked";
  if(state==="LIVE"||state==="PREPARING"||state==="HISTORY"||state==="RESERVE")return "pause-live";
  if(state==="PAUSED")return "resume-live";
  return state==="UNAVAILABLE"&&latestClipId?"check-live-or-saved":"start-live";
}
export function primaryPlayerShowsPause(action:PrimaryAction):boolean{
  return action==="pause-stored"||action==="pause-live";
}
type CommandReceipt={result:Result;label:string};
const staleSource=():CommandReceipt=>({result:{ok:false,code:"UNAVAILABLE",message:"Android не подтвердил текущее состояние WAV. Повторите команду после обновления плеера."},label:""});
function storedVacant(status:StoredPlayback|null):boolean{
  return status?.state==="stopped"&&status.clipId==="";
}
/** Keep UI deadlines longer than actual engine admission/retained-pause budgets.
 * A diagnostic fallback is allowed only after a genuine UNAVAILABLE receipt. */
export async function runPlayerPrimary(
  action:PrimaryAction,engine:MusicEngine,library:MusicLibrary,settings:Settings,
  readStored:ReadStored,storedClipId:string,latestClipId?:string,
):Promise<CommandReceipt>{
  return withMusicSourceHandoff(async():Promise<CommandReceipt>=>{
    switch(action){
      case "pause-stored":{
        const status=await readStored();
        if(!storedClipId||status?.state!=="playing"||status.clipId!==storedClipId)return staleSource();
        return {result:await withTimeout(library.pauseStoredClip()),label:"Пауза WAV"};
      }
      case "resume-stored":{
        const status=await readStored();
        if(!storedClipId||status?.state!=="paused"||status.clipId!==storedClipId)return staleSource();
        return {result:await withTimeout(library.playStoredClip(storedClipId)),label:"Продолжение WAV"};
      }
      case "pause-live":
        return {result:await withTimeout(engine.pauseSession(),25_000),label:"Пауза"};
      case "resume-live":
        if(!storedVacant(await readStored()))return staleSource();
        return {result:await withTimeout(engine.resumeSession(),12_000),label:"Продолжение сессии"};
      case "check-live-or-saved":{
        const available=await withTimeout(engine.checkAvailability(),12_000);
        if(!available.ok){
          if(available.code==="UNAVAILABLE"&&latestClipId){
            if(!storedVacant(await readStored()))return staleSource();
            return {result:await withTimeout(library.playStoredClip(latestClipId)),label:"Воспроизведение сохранённого WAV"};
          }
          return {result:available,label:"Запуск сессии"};
        }
        // Read-only availability is not audible success. Play still owns its
        // separate package admission and must never fall back on a failed start.
        if(!storedVacant(await readStored()))return staleSource();
        return {result:await withTimeout(engine.startLiveSession(settings),12_000),label:"Запуск сессии"};
      }
      case "start-live":
        if(!storedVacant(await readStored()))return staleSource();
        return {result:await withTimeout(engine.startLiveSession(settings),12_000),label:"Запуск сессии"};
      case "blocked":
        return {result:{ok:false,code:"UNAVAILABLE",message:"Дождитесь завершения текущей команды"},label:""};
    }
  },result=>({result,label:""}));
}
