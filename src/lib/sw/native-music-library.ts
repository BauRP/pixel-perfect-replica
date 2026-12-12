/**
 * Real generated audio files only. The native store receives 48kHz stereo PCM,
 * never copies microphone samples, and never invents a clip before WAV is complete.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { registerAdapters, type Adapters, type ClipMeta, type Result } from "./engine";
import { getSettingsSnapshot, type Settings } from "./settings";
import { pcmToBase64 } from "./pcm-base64";
import { manageNativeListener } from "./native-listener";
import { withNativeDeadline, NativeCallDeadlineExceeded } from "./native-call-deadline";
import { confirmedFinishedClip } from "./clip-verification";
interface LibraryPlugin {
  beginClip(args:{id:string;genreIdsJson:string;instrumentIdsJson:string;mood:number;speed:number}):Promise<{id:string}>;
  appendPcm(args:{id:string;base64:string}):Promise<{bytesWritten:number}>;
  finishClip(args:{id:string;genreIdsJson?:string}):Promise<{clip:ClipMeta}>;
  abortClip(args:{id:string}):Promise<{id:string;released:boolean;aborted:boolean}>;
  list(args:{filter:"recent"|"favorites"|"exports"|"journey"}):Promise<{items:ClipMeta[]}>;
  favorite(args:{id:string;value:boolean}):Promise<{updated:boolean}>;
  export(args:{id:string}):Promise<{uri:string}>;
  deleteTemporary(args:{id:string}):Promise<{deleted:boolean}>;
  recover():Promise<{recovered:number}>;
  playClip(args:{id:string;resumeAfterCall:boolean}):Promise<{requested:boolean;id:string}>;
  pauseClip():Promise<{state:string}>;
  seekClip(args:{id:string;positionMs:number}):Promise<{requested:boolean}>;
  stopClip():Promise<{state:string}>;
  playbackStatus():Promise<{state:"playing"|"paused"|"stopped"|"preparing";clipId:string;lastError?:string;actualOutput?:string;actualOutputType?:string;positionMs?:number;durationMs?:number}>;
  addListener(event:"clipPlayback",callback:(data:{state:"playing"|"paused"|"stopped"|"preparing";clipId:string;error?:string})=>void):Promise<PluginListenerHandle>;
}
const native=registerPlugin<LibraryPlugin>("SoundWorldMusicLibrary");
const error=(e:unknown):{ok:false;code:"ERROR";message:string}=>{
  const detail=e&&typeof e==="object"?(e as {message?:unknown}).message:e;
  return {ok:false,code:"ERROR",message:typeof detail==="string"&&detail.trim()&&detail.length<=500?detail:"Ошибка музыкального хранилища Android"};
};
const unavailable=(msg:string):{ok:false;code:"UNAVAILABLE";message:string}=>({ok:false,code:"UNAVAILABLE",message:msg});
export const nativeMusicLibraryAvailable=()=>Capacitor.getPlatform()==="android";
export function validNativeRecordingId(id:unknown):id is string {
  return typeof id==="string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
}
export async function currentStoredPlayback(){
  if(!nativeMusicLibraryAvailable())return null;
  // A lost Android/WebView callback must not pin Settings/History/Player
  // polling forever. This bounds the UI wait, not the actual MediaPlayer.
  try{return await withNativeDeadline(()=>native.playbackStatus(),2500);}catch{return null;}
}
// Keep exactly one current recording identity across failed native replies.
// Only an explicitly abandoned owner can be recovered by the next begin.
type RecordingOwner={id:string;phase:"opening"|"active"|"abandoned"};
let recordingOwner:RecordingOwner|null=null;
let beginInProgress=false;
async function releaseOwnedRecording(owner:RecordingOwner):Promise<void>{
  if(recordingOwner!==owner)return;
  owner.phase="abandoned";
  const id=owner.id;
  const receipt=await withNativeDeadline(()=>native.abortClip({id}),1000);
  if(receipt?.id!==id||receipt.released!==true)
    throw Error("Android не подтвердил освобождение записи WAV");
  if(recordingOwner===owner)recordingOwner=null;
}
/** Only the approved, genuinely running instrumental model may begin this transaction. */
export async function beginGenuineClip(settings:Settings,genreIds:string[]):Promise<Result<string>> {
  if(!nativeMusicLibraryAvailable())return unavailable("Только Android");
  if(beginInProgress)return unavailable("Запуск WAV уже выполняется");
  if(recordingOwner!==null&&recordingOwner.phase!=="abandoned")
    return unavailable("Другой музыкальный фрагмент ещё записывается");
  beginInProgress=true;
  try{
  const previous=recordingOwner;
  if(previous!==null){
    try{await releaseOwnedRecording(previous);}
    catch(e){return error(e);}
  }
  // Choose the exact recording ID before dispatch. Leave room for
  // recovery and exact abort within the outer PCM owner's 12s budget.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]!&15)|64;bytes[8]=(bytes[8]!&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
  const owner:RecordingOwner={id,phase:"opening"};
  recordingOwner=owner;
  const abortUnknownBegin=()=>releaseOwnedRecording(owner).catch(()=>undefined);
  try {
    const r=await withNativeDeadline(()=>native.beginClip({id,mood:settings.mood,speed:settings.speed,genreIdsJson:JSON.stringify(genreIds),instrumentIdsJson:JSON.stringify(settings.favoriteInstrumentIds)}),previous===null?10000:9000);
    if(r?.id!==id){
      await abortUnknownBegin();
      return {ok:false,code:"ERROR",message:"Android вернул неверный ID новой записи"};
    }
    if(recordingOwner!==owner||owner.phase!=="opening")return unavailable("Запуск WAV отозван");
    owner.phase="active";
    return {ok:true,value:id};
  }
  catch(e){
    if(e instanceof NativeCallDeadlineExceeded)await abortUnknownBegin();
    else if(recordingOwner===owner&&owner.phase==="opening")recordingOwner=null;
    return error(e);
  }
  }finally{beginInProgress=false;}
}
/** PCM belongs to the actual generator output; never pass ambient microphone buffers. */
export async function appendGenuineClipPcm(id:string,pcm:Uint8Array):Promise<Result<number>> {
  if(!nativeMusicLibraryAvailable())return unavailable("Только Android");
  if(!pcm.length || pcm.length%4!==0 || pcm.length>192000)return {ok:false,code:"ERROR",message:"Недопустимый размер PCM"};
  try {const r=await native.appendPcm({id,base64:pcmToBase64(pcm)});return {ok:true,value:r.bytesWritten};}
  catch(e){return error(e);}
}
export async function finishGenuineClip(id:string,conditionedGenres?:string[]):Promise<Result<ClipMeta>> {
  if(!nativeMusicLibraryAvailable())return unavailable("Только Android");
  try {
    const genres=conditionedGenres===undefined?undefined:[...conditionedGenres];
    const r=await native.finishClip({id,...(genres===undefined?{}:{genreIdsJson:JSON.stringify(genres)})});
    if(!confirmedFinishedClip(r.clip,id)||
       (genres!==undefined&&(r.clip.genreIds.length!==genres.length||!genres.every((genre,i)=>r.clip.genreIds[i]===genre))))
      return {ok:false,code:"ERROR",message:"Android вернул неверные данные завершённого WAV"};
    if(recordingOwner?.id===id)recordingOwner=null;
    return {ok:true,value:r.clip};
  }
  catch(e){return error(e);}
}
export async function abortGenuineClip(id:string):Promise<void> {
  if(!nativeMusicLibraryAvailable())return;
  const owner=recordingOwner;
  // Late cleanup must never invalidate a newer recording.
  if(owner?.id!==id)return;
  await releaseOwnedRecording(owner);
}
/** Remove a completed WAV if Android confirms its finish too late.
 * A partial-file abort cannot remove an already committed WAV index entry. */
export async function discardGenuineFinishedClip(id:string):Promise<void> {
  if(!nativeMusicLibraryAvailable())throw new Error("Нативное хранилище недоступно");
  const result=await native.deleteTemporary({id});
  if(result.deleted!==true)throw new Error("Android не подтвердил очистку поздней WAV");
}
export function installNativeMusicLibraryAdapter():void {
  if(!nativeMusicLibraryAvailable())return;
  const library:Adapters["library"]={
    listLastThreeCompleted:async()=>{try {const x=await native.list({filter:"recent"});return {ok:true,value:x.items};}catch(e){return error(e);}},
    listFavorites:async()=>{try {const x=await native.list({filter:"favorites"});return {ok:true,value:x.items};}catch(e){return error(e);}},
    listExports:async()=>{try {const x=await native.list({filter:"exports"});return {ok:true,value:x.items};}catch(e){return error(e);}},
    listJourney:async()=>{try {const x=await native.list({filter:"journey"});return {ok:true,value:x.items};}catch(e){return error(e);}},
    markFavorite:async(id,value)=>{try {const x=await native.favorite({id,value});return x.updated===true?{ok:true,value:undefined}:unavailable("Android не подтвердил избранное");}catch(e){return error(e);}},
    exportRealAudio:async(id)=>{try {const x=await native.export({id});return typeof x.uri==="string"&&x.uri.length>0?{ok:true,value:{uri:x.uri}}:unavailable("Android не подтвердил экспорт");}catch(e){return error(e);}},
    deleteTemporary:async(id)=>{try {const x=await native.deleteTemporary({id});return x.deleted===true?{ok:true,value:undefined}:unavailable("Android не подтвердил удаление временной записи");}catch(e){return error(e);}},
    recoverLocalMetadata:async()=>{try {await native.recover();return {ok:true,value:undefined};}catch(e){return error(e);}},
    playStoredClip:async(id)=>{try {const x=await native.playClip({id,resumeAfterCall:getSettingsSnapshot().afterCallAutoResume});return x.requested===true&&x.id===id?{ok:true,value:undefined}:unavailable("Android не подтвердил запуск WAV");}catch(e){return error(e);}},
    pauseStoredClip:async()=>{try {const x=await native.pauseClip();return x.state==="requested"||x.state==="stopped"?{ok:true,value:undefined}:unavailable("Android не подтвердил запрос паузы WAV");}catch(e){return error(e);}},
    seekStoredClip:async(id,positionMs)=>{
      if(!Number.isFinite(positionMs) || positionMs<0 || positionMs>120500)
        return {ok:false,code:"ERROR",message:"Недопустимая позиция WAV"};
      try {const x=await native.seekClip({id,positionMs:Math.round(positionMs)});return x.requested===true?{ok:true,value:undefined}:unavailable("Android не подтвердил перемотку WAV");}
      catch(e){return error(e);}
    },
    stopStoredClip:async()=>{try {const x=await native.stopClip();return x.state==="requested"||x.state==="stopped"?{ok:true,value:undefined}:unavailable("Android не подтвердил запрос остановки WAV");}catch(e){return error(e);}},
    observeStoredPlayback:cb=>{
      let closed=false;
      const unsubscribe=manageNativeListener(()=>native.addListener("clipPlayback",e=>{if(!closed)cb(e)}));
      return ()=>{closed=true;unsubscribe();};
    },
  };
  registerAdapters({library});
}
