/**
 * Android AudioTrack sink for GENUINE locally generated PCM buffers.
 * NOT a music generator; callers must provide actual 48kHz, stereo 16-bit PCM.
 * The existing MusicEngine remains UNAVAILABLE until the approved Fermata
 * model and a genuine licensed synthesizer stream real samples.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { Result } from "./engine";
import {revokedPcm} from "./pcm-admission";
import { pcmToBase64 } from "./pcm-base64";
import { SerialNativeOperations } from "./serial-native-operations";
import {manageNativeListener} from "./native-listener";

interface PCMPlugin {
  addListener(event:"sessionStopped",listener:(event:{sessionId:number;startRequestId:number;reason?:unknown})=>void):Promise<PluginListenerHandle>;
  start(args:{clientRequestId:string}): Promise<{preparing:boolean;startRequestId:number;clientRequestId:string}>;
  cancelStart(args:{clientRequestId:string}):Promise<{requested:boolean}>;
  appendPcm(args:{base64:string;sessionId:number;startRequestId:number}): Promise<{queued:boolean;backpressure?:boolean}>;
  pause(): Promise<{audible:boolean}>;
  retainPause(args:{sessionId:number;startRequestId:number}):Promise<{sessionId:number;startRequestId:number;held:boolean}>;
  resumeRetained(args:{sessionId:number;startRequestId:number}):Promise<{sessionId:number;startRequestId:number;held:boolean}>;
  stop(): Promise<{requested:boolean}>;
  retryRelease(args:{sessionId:number;startRequestId:number}):Promise<{sessionId:number;startRequestId:number;requested:boolean}>;
  status(): Promise<{audible:boolean;queuedChunks:number;serviceActive:boolean;readyForPcm:boolean;sessionId:number;startRequestId:number;underruns:number;lastAudioError:string;failedStartRequestId?:number;startFailure?:string;acceptedFrames?:number;writtenFrames?:number;playedFrames?:number;writerActive?:boolean;retainedPause?:boolean;systemPauseRequested?:boolean;drained?:boolean}>;
}
const native = registerPlugin<PCMPlugin>("SoundWorldPlayback");
// A process-wide PCM bridge is allowed to write only to the foreground
// Android session that the user actually started and Android confirmed.
let activeSessionId:number|null = null;
let activeStartRequestId:number|null=null;
let requestGeneration = 0;
let pendingStartupGeneration:number|null=null;
// A lost cancellation receipt is not proof that the token's START was revoked.
// Retain at most one exact token until a later read-only vacancy barrier.
let abandonedStartupToken:string|null=null;
// Coalesce only the same revoked generation's still-pending STOP. A newer
// explicit START reservation must never reuse an earlier release receipt.
let pendingStop:{generation:number;receipt:Promise<void>}|null=null;
let retainedHold=false,retainedTransition=false;
export function authorizedNativeAudioSessionId():number|null{return activeSessionId;}
export function authorizedNativeAudioStartRequestId():number|null{return activeStartRequestId;}
// Retain cancellation for the entire authorized audio session, not just
// the asynchronous START acknowledgement.
let releaseAudioAbort:(()=>void)|null=null;
function clearAudioAbort():void {
  releaseAudioAbort?.();
  releaseAudioAbort=null;
}
// Serial lifecycle ensures a delayed Android START cannot run after STOP.
const audioLifecycle = new SerialNativeOperations();
// Independent ordered PCM packets: concurrent producers must never reorder notes.
const pcmWriteQueue = new SerialNativeOperations();
const MAX_PENDING_PCM_WRITES = 8;
let pendingPcmWrites = 0;
const PCM_ACK_TIMEOUT_MS = 3000;
const AUDIO_NATIVE_CALL_MS = 3500;
class NativeCallTimeout extends Error {}
/** A broken Capacitor callback must not hold the serial audio lifecycle
 * forever. Stop is still requested natively and no PCM is re-authorized. */
async function boundedNativeCall<T>(action:()=>Promise<T>,timeoutMs=AUDIO_NATIVE_CALL_MS):Promise<T>{
  const expires=performance.now()+timeoutMs;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const deadline=new Promise<never>((_resolve,reject)=>{
    timer=setTimeout(()=>reject(new NativeCallTimeout("Android не ответил на аудиокоманду")),timeoutMs);
  });
  try{
    const result=await Promise.race([Promise.resolve().then(()=>{
      if(performance.now()>=expires)throw new NativeCallTimeout("Android не ответил на аудиокоманду");
      return action();
    }),deadline]);
    if(performance.now()>=expires)throw new NativeCallTimeout("Android не ответил на аудиокоманду");
    return result;
  }
  finally{if(timer!==undefined)clearTimeout(timer);}
}
export function matchingPcmSession(active:number|null,requested:number):boolean {
  return active !== null && Number.isSafeInteger(requested) &&
    requested > 0 && active === requested;
}
/** Capacitor errors may be plain objects, not Error instances. */
function audioErrorMessage(error:unknown):string{
  if(error instanceof Error)return error.message;
  if(typeof error==="string"&&error.trim())return error;
  const message=error&&typeof error==="object"?(error as {message?:unknown}).message:undefined;
  return typeof message==="string"&&message.trim()&&message.length<=500?message:"Ошибка аудиовыхода Android";
}
const unavailable = (msg:string):{ok:false;code:"UNAVAILABLE";message:string} => ({ok:false,code:"UNAVAILABLE",message:msg});
/** Subscribe only to the currently authorized native session. Registration
 * and removal are optional observation, not audio admission or release.
 * Return the disposal owner immediately even if Capacitor never settles. */
export function observeNativeAudioStop(onStop:(id:number,reason:string)=>void):()=>void{
  const id=activeSessionId,start=activeStartRequestId;
  if(id===null||start===null||Capacitor.getPlatform()!=="android")throw new Error("Нет аудиосеанса");
  let closed=false;
  let delivered=false;
  const generation=requestGeneration;
  const dispose=manageNativeListener(()=>native.addListener("sessionStopped",event=>{
    if(closed||delivered||generation!==requestGeneration||
       !matchingPcmSession(id,event?.sessionId)||activeSessionId!==id||
       event?.startRequestId!==start||activeStartRequestId!==start)return;
    delivered=true;
    activeSessionId=null;activeStartRequestId=null;retainedHold=retainedTransition=false;
    clearAudioAbort();
    try{onStop(id,typeof event.reason==="string"&&event.reason.trim()?event.reason:"Android остановил аудиовыход");}catch{/* A callback cannot break the native bridge. */}
  }));
  return ()=>{
    if(closed)return;
    closed=true;dispose();
  };
}
export async function currentAudioSinkStatus(timeoutMs=1500) {
  if(Capacitor.getPlatform()!=="android"||!Number.isFinite(timeoutMs)||timeoutMs<=0) return null;
  try {return await boundedNativeCall(()=>native.status(),Math.min(timeoutMs,1500));}catch{return null;}
}

/** A numeric session ID alone is not proof of the same Android START. */
export function matchesAuthorizedNativeAudioStatus(status:Awaited<ReturnType<typeof currentAudioSinkStatus>>):boolean{
  return status!==null&&matchingPcmSession(activeSessionId,status.sessionId)&&
    activeStartRequestId!==null&&status.startRequestId===activeStartRequestId;
}

/** New Play authorizes only an empty, active, matching, healthy audio sink. */
export function confirmedNativeAudioStart(status:Awaited<ReturnType<typeof currentAudioSinkStatus>>,startRequestId:number):boolean{
  return !!status&&Number.isSafeInteger(startRequestId)&&startRequestId>0&&
    status.startRequestId===startRequestId && status.readyForPcm===true&&
    status.serviceActive===true&&Number.isSafeInteger(status.sessionId)&&status.sessionId>0&&
    status.lastAudioError===""&&status.audible===false&&status.retainedPause===false&&
    status.systemPauseRequested===false&&status.queuedChunks===0&&
    status.acceptedFrames===0&&status.writtenFrames===0&&status.playedFrames===0;
}

/** A failure receipt remains diagnostic only and must match this exact START. */
export function nativeStartFailure(status:{failedStartRequestId?:number;startFailure?:string}|null,request:number):string|null{
  return Number.isSafeInteger(request)&&request>0&&status?.failedStartRequestId===request&&
    typeof status.startFailure==="string"&&status.startFailure.trim()?status.startFailure:null;
}

/**
 * The caller must start this ONLY after a user-initiated Play action and model validation.
 * It returns PREPARING, not LIVE. Only status().audible confirms AudioTrack writes.
 */
export function requestNativeAudioSink(signal?:AbortSignal,admit?:()=>boolean):Promise<Result<"preparing">> {
  if(Capacitor.getPlatform()!=="android") return Promise.resolve(unavailable("Аудиослужба доступна только на Android"));
  if(signal?.aborted)return Promise.resolve(unavailable("Музыкальная сессия уже остановлена"));
  if(retainedHold||retainedTransition)return Promise.resolve(unavailable("Сначала завершите сохранённую паузу"));
  if(activeSessionId!==null||pendingStartupGeneration!==null)
    return Promise.resolve(unavailable("Предыдущий аудиосеанс ещё активен или запускается"));
  if(abandonedStartupToken!==null)return Promise.resolve(unavailable("Сначала подтвердите освобождение предыдущего запуска"));
  const clientRequestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
  clearAudioAbort();
  const generation = ++requestGeneration;
  pendingStartupGeneration=generation;
  activeSessionId=null;activeStartRequestId=null;retainedHold=retainedTransition=false;
  // Unconfirmed startup owns only its token, not an arbitrary service.
  let dispatched=false,confirmed=false,admissionRevoked=false,startAcknowledged=false;
  const current=()=>generation===requestGeneration&&!signal?.aborted;
  let cancellation:Promise<void>|undefined;
  const cancelStartup=async()=>{
    if(dispatched){
      cancellation??=boundedNativeCall(()=>native.cancelStart({clientRequestId})).then(receipt=>{
        if(receipt?.requested!==true)abandonedStartupToken=clientRequestId;
      },()=>{abandonedStartupToken=clientRequestId;});
      await cancellation;
    }
  };
  const abortStart=()=>{
    if(generation===requestGeneration&&confirmed)void stopNativeAudioSink().catch(()=>undefined);
    else if(generation===requestGeneration&&startAcknowledged)void cancelStartup();
    // Once Android acknowledges START, token cancellation can run immediately
    // during a delayed read-only status. Before that, ordered cleanup owns it.
  };
  const release=()=>signal?.removeEventListener("abort",abortStart);
  if(signal){
    releaseAudioAbort=release;
    signal.addEventListener("abort",abortStart,{once:true});
  }
  const work=audioLifecycle.enqueue(async ():Promise<Result<"preparing">> => {
    if(!current())
      return unavailable("Музыкальная сессия уже остановлена");
    // An older START can lose its cancellation while this request waits
    // behind a queued explicit Stop. Recheck at actual dispatch.
    if(abandonedStartupToken!==null)
      return unavailable("Сначала подтвердите освобождение предыдущего запуска");
    try {
    const receipt=await boundedNativeCall(()=>{
      if(!current())throw Error("Музыкальная сессия уже остановлена");
      // The render may expire or its first score may become stale while
      // waiting in the serial lifecycle queue. No native START in that case.
      if(admit&&!admit()){
        admissionRevoked=true;
        throw Error("Первая порция PCM отозвана до запуска");
      }
      // An admission callback can synchronously revoke this audio owner.
      if(!current())throw Error("Музыкальная сессия уже остановлена");
      dispatched=true;
      return native.start({clientRequestId});
    });
    if(!current())return unavailable("Музыкальная сессия уже остановлена");
    if(receipt?.preparing!==true||receipt.clientRequestId!==clientRequestId||!Number.isSafeInteger(receipt.startRequestId)||receipt.startRequestId<=0)
      throw new Error("Android не подтвердил команду запуска");
    startAcknowledged=true;
    const startRequestId=receipt.startRequestId;
    // ContextCompat.startForegroundService only REQUESTS startup; Android
    // invokes onStartCommand later. Do not send music to an unready service.
    const statusDeadline=performance.now()+4500;
    while(performance.now()<statusDeadline) {
      const remaining=statusDeadline-performance.now();
      if(remaining<=0)break;
      const status=await currentAudioSinkStatus(Math.min(1200,remaining));
      if(!current())
        return unavailable("Музыкальная сессия уже остановлена");
      if(performance.now()>=statusDeadline)break;
      if(status&&confirmedNativeAudioStart(status,startRequestId)) {
        if(!current())return unavailable("Музыкальная сессия уже остановлена");
        activeSessionId=status.sessionId;
        activeStartRequestId=startRequestId;
        confirmed=true;
        return {ok:true,value:"preparing"};
      }
      const startupFailure=nativeStartFailure(status,startRequestId);
      if(startupFailure)return {ok:false,code:"ERROR",message:startupFailure};
      if(status?.startRequestId===startRequestId&&status.lastAudioError)
        return {ok:false,code:"ERROR",message:status.lastAudioError};
      await new Promise<void>(resolve=>setTimeout(resolve,Math.min(100,Math.max(0,statusDeadline-performance.now()))));
    }
    return {ok:false,code:"TIMEOUT",message:"Android не подготовил аудиослужбу за 4,5 секунды"};
    } catch(e){
      if(!current())return unavailable("Музыкальная сессия уже остановлена");
      if(admissionRevoked&&!dispatched)return revokedPcm();
      return {ok:false,code:e instanceof NativeCallTimeout?"TIMEOUT":"ERROR",message:audioErrorMessage(e)};
    }finally{
      // A lost/negative receipt never authorizes a global STOP.
      if(!confirmed)await cancelStartup();
    }
  });
  if(signal?.aborted)abortStart();
  // Successful START retains its listener until the session is revoked.
  const releaseIfCurrent=()=>{
    if(releaseAudioAbort===release)clearAudioAbort();
    else release();
  };
  return work.then(result=>{
    if(!result.ok||!current())releaseIfCurrent();
    // Stop may win between the native startup receipt and the public Play
    // acknowledgement. Never return PREPARING for a revoked owner.
    return result.ok&&!current()?unavailable("Музыкальная сессия уже остановлена"):result;
  },error=>{releaseIfCurrent();throw error;}).finally(()=>{
    if(pendingStartupGeneration===generation)pendingStartupGeneration=null;
  });
}
/** Never count a bridge resolution without affirmative Android queue receipt. */
export function positivePcmAcknowledgment(result:{queued?:boolean}|null|undefined):boolean {
  return result?.queued === true;
}
export function retryablePcmBackpressure(
  result:{queued?:boolean;backpressure?:boolean}|null|undefined,
):boolean {
  return result?.queued === false && result.backpressure === true;
}
export function validatePcmChunk(pcm:Uint8Array):boolean {
  return pcm.length>0 && pcm.length<=192000 && pcm.length%4===0;
}
type QueueReceipt={queued:boolean;backpressure?:boolean};
/** An unknown native acknowledgement must NEVER be retried: Android might
 * already have queued the packet. Cancel the session instead of duplicating sound.
 */
async function boundedPcmReceipt(request:()=>Promise<QueueReceipt>,timeoutMs:number):Promise<QueueReceipt|null> {
  const expires=performance.now()+timeoutMs;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const deadline=new Promise<null>(resolve=>{
    timer=setTimeout(()=>resolve(null),timeoutMs);
  });
  try{
    const receipt=await Promise.race([request(),deadline]);
    return performance.now()>=expires?null:receipt;
  }
  finally{if(timer!==undefined)clearTimeout(timer);}
}

export async function appendRealPcm(pcm:Uint8Array,admit?:()=>boolean):Promise<Result<"queued">> {
  if(Capacitor.getPlatform()!=="android") return unavailable("Аудиовывод Android недоступен");
  if(!validatePcmChunk(pcm))return {ok:false,code:"ERROR",message:"Неверный размер или формат PCM"};
  // Capture session and payload BEFORE waiting; a reusable model buffer may be overwritten.
  const sessionId=activeSessionId,startRequestId=activeStartRequestId,generation=requestGeneration;
  const current=()=>generation===requestGeneration&&matchingPcmSession(activeSessionId,sessionId??0)&&activeStartRequestId===startRequestId;
  if(sessionId===null||startRequestId===null)return unavailable("Нет подтверждённой музыкальной аудиосессии");
  if(retainedHold||retainedTransition)return unavailable("PCM приостановлен");
  if(pendingPcmWrites>=MAX_PENDING_PCM_WRITES)
    return unavailable("Очередь настоящего PCM заполнена");
  // Include queue residence in the original packet budget. A slow older
  // packet must not grant every queued successor another nine seconds.
  const packetDeadline=performance.now()+9000;
  const encoded=pcmToBase64(pcm);
  pendingPcmWrites++;
  try {
    return await pcmWriteQueue.enqueue(async():Promise<Result<"queued">>=>{
      try {
        // A negative, explicit backpressure is the ONLY retryable outcome.
        // Queue residence and backpressure retries share the original deadline.
        for(;;){
          if(!current())
            return unavailable("Музыкальная сессия сменилась во время передачи PCM");
          // Revalidate immediately before the actual native dispatch. A
          // previous negative backpressure receipt did not accept any bytes.
          if(admit&&!admit())return revokedPcm();
          // The admission callback is external and may synchronously Stop.
          // Recheck ownership after it returns, before touching Android.
          if(!current())return unavailable("Музыкальная сессия остановлена до передачи PCM");
          const remaining=packetDeadline-performance.now();
          if(remaining<=0){
            if(current())void stopNativeAudioSink().catch(()=>undefined);
            return {ok:false,code:"TIMEOUT",message:"Исчерпан срок передачи PCM"};
          }
          const acknowledgment=await boundedPcmReceipt(()=>native.appendPcm({base64:encoded,sessionId,startRequestId}),Math.min(PCM_ACK_TIMEOUT_MS,remaining));
          if(!current())
            return unavailable("Музыкальная сессия остановлена до подтверждения PCM");
          if(acknowledgment===null||performance.now()>=packetDeadline){
            // A late successful callback is ambiguous. Stop the native session,
            // rather than risking a duplicated packet or a silent frozen writer.
            void stopNativeAudioSink().catch(()=>undefined);
            return {ok:false,code:"TIMEOUT",message:"Android не подтвердил PCM за 3 секунды"};
          }
          if(positivePcmAcknowledgment(acknowledgment))
            return {ok:true,value:"queued"};
          if(!retryablePcmBackpressure(acknowledgment)){
            if(current())void stopNativeAudioSink().catch(()=>undefined);
            return {ok:false,code:"ERROR",message:"Android не подтвердил приём PCM"};
          }
          // A full queue has accepted nothing. Use the remaining original
          // nine-second budget, not an independent 2.4s attempt ceiling.
          await new Promise<void>(resolve=>setTimeout(resolve,Math.min(100,Math.max(0,packetDeadline-performance.now()))));
        }
      }catch(e){
        if(current())void stopNativeAudioSink().catch(()=>undefined);
        return {ok:false,code:"ERROR",message:audioErrorMessage(e)};
      }
    });
  }finally{pendingPcmWrites--;}
}
/** Future producer must quiesce before using the retained pause; never
 * reinterpret this receipt as LIVE or use the terminal pause as resume. */
export function setNativeRetainedPause(held:boolean):Promise<Result<void>>{
  const id=activeSessionId,startRequestId=activeStartRequestId,generation=requestGeneration;
  if(Capacitor.getPlatform()!=="android"||id===null||startRequestId===null||retainedTransition||pendingPcmWrites!==0||retainedHold===held)
    return Promise.resolve(unavailable("Музыкальный поток не готов к сохранённой паузе"));
  retainedTransition=true;
  const current=()=>generation===requestGeneration&&matchingPcmSession(activeSessionId,id)&&activeStartRequestId===startRequestId;
  return audioLifecycle.enqueue(async():Promise<Result<void>>=>{
    try{
      if(!current())return unavailable("Музыкальная сессия сменилась");
      const receipt=await boundedNativeCall(()=>{
        if(!current())throw Error("Музыкальная сессия сменилась");
        return held?native.retainPause({sessionId:id,startRequestId}):native.resumeRetained({sessionId:id,startRequestId});
      });
      if(!current())return unavailable("Музыкальная сессия сменилась");
      const status=await currentAudioSinkStatus();
      if(!current())return unavailable("Музыкальная сессия сменилась");
      if(receipt?.sessionId!==id||receipt.startRequestId!==startRequestId||receipt.held!==held||!status||!matchesAuthorizedNativeAudioStatus(status)||status.sessionId!==id||
         status.serviceActive!==true||status.readyForPcm!==true||status.retainedPause!==held||status.lastAudioError||
         (held&&status.audible!==false))throw Error("Android не подтвердил сохранённую паузу");
      retainedHold=held;
      return {ok:true,value:undefined};
    }catch(error){
      if(!current())return unavailable("Музыкальная сессия сменилась");
      // Unknown acknowledgement must not leave a producer able to emit PCM.
      if(current())void stopNativeAudioSink().catch(()=>undefined);
      return {ok:false,code:"ERROR",message:audioErrorMessage(error)};
    }finally{if(current())retainedTransition=false;}
  });
}
export function pauseNativeAudioSink():Promise<void>{
  // Revoke immediately; the native pause must run AFTER an in-flight START.
  activeSessionId=null;activeStartRequestId=null;retainedHold=retainedTransition=false;
  clearAudioAbort();
  requestGeneration++;
  pendingStartupGeneration=null;
  if(Capacitor.getPlatform()!=="android")return Promise.resolve();
  return audioLifecycle.enqueue(async()=>{await boundedNativeCall(()=>native.pause());});
}
export function confirmedAudioStop(response:{requested?:boolean}|null|undefined):boolean {
  return response?.requested === true;
}
export function stopNativeAudioSink():Promise<void>{
  if(pendingStop?.generation===requestGeneration)return pendingStop.receipt;
  // Invalidate packets now; serialize Android STOP after every pending START.
  activeSessionId=null;activeStartRequestId=null;retainedHold=retainedTransition=false;
  clearAudioAbort();
  requestGeneration++;
  pendingStartupGeneration=null;
  if(Capacitor.getPlatform()!=="android")return Promise.resolve();
  const generation=requestGeneration;
  const receipt=audioLifecycle.enqueue(async()=>{
    const response=await boundedNativeCall(()=>native.stop());
    if(!confirmedAudioStop(response))throw new Error("Android не подтвердил остановку аудиослужбы");
  });
  const owner={generation,receipt};
  pendingStop=owner;
  void receipt.finally(()=>{if(pendingStop===owner)pendingStop=null;}).catch(()=>{});
  return receipt;
}

/** Only a matching native session with internally consistent counters is evidence of position. */
export function confirmedPlaybackFrames(status:Awaited<ReturnType<typeof currentAudioSinkStatus>>,id:number):number|null{
  if(!status||status.sessionId!==id||!Number.isSafeInteger(id)||id<=0||status.serviceActive!==true||status.readyForPcm!==true||status.lastAudioError)return null;
  const {playedFrames:played,writtenFrames:written,acceptedFrames:accepted}=status;
  if(typeof played!=="number"||typeof written!=="number"||typeof accepted!=="number"||
     !Number.isSafeInteger(played)||!Number.isSafeInteger(written)||!Number.isSafeInteger(accepted)||
     played<0||played>written||written>accepted)return null;
  return played;
}

/** Stable current-session samples must not regress or claim audible zero frames. */
export function validPlaybackObservation(played:number|null,previous:number,audible:boolean):boolean{
  return played!==null&&Number.isSafeInteger(played)&&Number.isSafeInteger(previous)&&
    previous>=0&&played>=previous&&(audible===false||(audible===true&&played>0));
}

/** STOP acknowledgement is a request, not proof that the old writer has released AudioTrack. */
export async function confirmNativeAudioReleased(stillCurrent:()=>boolean=()=>true):Promise<Result<void>>{
  if(Capacitor.getPlatform()!=="android")return unavailable("Нет Android аудиослужбы");
  const deadline=performance.now()+4000;
  const token=abandonedStartupToken,generation=requestGeneration;
  const ownsRecovery=()=>stillCurrent()&&generation===requestGeneration&&
    activeSessionId===null&&pendingStartupGeneration===null&&abandonedStartupToken===token;
  if(token!==null){
    if(!ownsRecovery())return unavailable("Восстановление запуска отменено");
    // A retry is token-scoped, never a global STOP. Its receipt is not vacancy.
    const answered=await boundedNativeCall(()=>{
      if(!ownsRecovery())throw Error("Восстановление запуска отменено");
      return native.cancelStart({clientRequestId:token});
    },1000).then(receipt=>typeof receipt?.requested==="boolean",()=>false);
    if(!ownsRecovery())return unavailable("Восстановление запуска отменено");
    // A vacant snapshot alone cannot exclude an undelivered reservation
    // if this scoped cancellation also went unanswered. Keep the token.
    if(!answered)return {ok:false,code:"TIMEOUT",message:"Android не подтвердил отмену предыдущего запуска"};
  }
  do{
    if(!stillCurrent())return unavailable("Ожидание освобождения аудиовыхода отменено");
    const remaining=deadline-performance.now();
    if(remaining<=0)break;
    const status=await currentAudioSinkStatus(remaining);
    if(!stillCurrent())return unavailable("Ожидание освобождения аудиовыхода отменено");
    if(performance.now()>=deadline)break;
    if(status!==null&&status.serviceActive===false&&status.writerActive===false&&status.sessionId===0&&
       status.readyForPcm===false&&status.audible===false){
      if(token!==null){
        if(!ownsRecovery())return unavailable("Восстановление запуска отменено");
        abandonedStartupToken=null;
      }
      return {ok:true,value:undefined};
    }
    await new Promise<void>(resolve=>setTimeout(resolve,Math.min(100,Math.max(0,deadline-performance.now()))));
  }while(performance.now()<deadline);
  return {ok:false,code:"TIMEOUT",message:"Android не подтвердил освобождение аудиовыхода"};
}

/** A subsequent explicit Play can recover an identified abandoned service.
 * Revalidate inside Android too: a stale status must not stop a newer owner.
 * No unknown session is ever adopted or globally stopped by this recovery. */
export async function recoverNativeAudioRelease(expectedSession:number|null,expectedStart:number|null,signal?:AbortSignal):Promise<Result<void>>{
  const generation=requestGeneration;
  // A pending START owns the lifecycle even before it has an active ID.
  // Recovery is not permitted to compete with that startup's reservation.
  const current=()=>!signal?.aborted&&generation===requestGeneration&&activeSessionId===null&&pendingStartupGeneration===null;
  if(!current())return unavailable("Аудиосеанс изменился");
  if(expectedSession!==null&&Number.isSafeInteger(expectedSession)&&expectedSession>0&&
     expectedStart!==null&&Number.isSafeInteger(expectedStart)&&expectedStart>0){
    const status=await currentAudioSinkStatus();
    if(!current())return unavailable("Аудиосеанс изменился");
    if(status?.serviceActive===true&&status.sessionId===expectedSession&&status.startRequestId===expectedStart){
      await audioLifecycle.enqueue(async()=>{
        if(!current())return;
        // Receipt is not release proof; even a late/rejected reply is followed
        // by the same strict service/writer barrier.
        await boundedNativeCall(()=>{
          if(!current())throw Error("Аудиосеанс изменился");
          return native.retryRelease({sessionId:expectedSession,startRequestId:expectedStart});
        }).catch(()=>undefined);
      });
    }
  }
  if(!current())return unavailable("Аудиосеанс изменился");
  const released=await confirmNativeAudioReleased(current);
  return current()?released:unavailable("Аудиосеанс изменился");
}

/** A drain receipt needs matching, complete hardware counters as well as the flag. */
export function confirmedAudioDrain(status:Awaited<ReturnType<typeof currentAudioSinkStatus>>,
  id:number,expectedFrames:number):boolean{
  return Number.isSafeInteger(expectedFrames)&&expectedFrames>0&&status?.drained===true&&
    status.retainedPause===false&&status.systemPauseRequested!==true&&status.acceptedFrames===expectedFrames&&
    status.writtenFrames===expectedFrames&&confirmedPlaybackFrames(status,id)===expectedFrames;
}

/** Wait for genuine frames already queued to finish playing, without
 * inserting silence or treating a queue receipt as audible completion.
 * A user Stop or focus loss invalidates the session immediately. */
export async function drainNativeAudioSink(expectedFrames:number,cancelled:()=>boolean):Promise<Result<void>>{
  const id=activeSessionId,generation=requestGeneration;
  const current=()=>generation===requestGeneration&&matchingPcmSession(activeSessionId,id??0)&&!cancelled();
  if(id===null||!Number.isSafeInteger(expectedFrames)||expectedFrames<1)
    return unavailable("Нет подтверждённой сессии для завершения звука");
  const deadline=performance.now()+15000;
  while(performance.now()<deadline){
    if(!current())return unavailable("Воспроизведение прервано");
    const status=await currentAudioSinkStatus(deadline-performance.now());
    if(!current())return unavailable("Воспроизведение прервано");
    if(performance.now()>=deadline)break;
    if(!status||!matchesAuthorizedNativeAudioStatus(status)||status.sessionId!==id||!status.serviceActive||status.lastAudioError)
      return {ok:false,code:"ERROR",message:status?.lastAudioError||"Аудиосессия потеряна"};
    if(!status.readyForPcm)return unavailable("Android остановил аудиосеанс");
    if(confirmedAudioDrain(status,id,expectedFrames))
      return {ok:true,value:undefined};
    await new Promise<void>(resolve=>setTimeout(resolve,100));
  }
  return {ok:false,code:"TIMEOUT",message:"Android не подтвердил завершение последних звуковых кадров"};
}
