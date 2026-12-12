/**
 * Bounded real-score-only sequence driver for a genuinely licensed generator.
 * This file creates no MIDI notes, placeholder music or synthetic audio.
 * At most one future score is fetched; multi-hour sessions retain no history.
 */
import type { RenderOutcome, RenderProgress } from "./verified-midi-pcm-bridge";
import {isPcmRevoked,revokedPcm} from "./pcm-admission";

/** Only an explicit preference revocation is recoverable, never an
 * arbitrary model error or a timeout that might leave native work running. */
export class MusicPreferencesChangedError extends Error {}
/** No actual inference was dispatched. Preserve the boundary's replacement
 * allowance, and wait for explicit Resume outside the model deadline. */
export class MusicDispatchDeferredError extends Error {}

export interface RealScoreSource {
  next(signal?:AbortSignal,assertDispatch?:()=>void):Promise<unknown|null>; // null = deliberate end
  /** Optional preference fence for already prepared but unplayed scores. */
  isCurrent?(score:unknown):boolean;
  /** Permit one fresh request after discarding an explicitly stale score. */
  discardStale?(score:unknown):boolean;
  retryAfterSettingsChange?(signal:AbortSignal,assertDispatch?:()=>void):Promise<unknown|null>;
}
export type SequenceProgress=Readonly<{
  completedScores:number;
  totalRenderedFrames:number;
  currentScoreFrames:number;
  currentScoreTotalFrames:number;
}>;
export type SequenceOutcome=
  | {ok:true;completedScores:number;totalFrames:number}
  | {ok:false;code:"ERROR"|"UNAVAILABLE";message:string;completedScores:number;totalFrames:number};
export type FirstSoundStage="проверка музыкального комплекта"|"подготовка модели"|"генерация нот"|"проверка и синтез музыки"|"проверка партитуры"|"синтез звука Sonivox"|"запуск звука Android";
export type SequenceOptions=Readonly<{
  /** Only the current explicit Play owner receives these stage observations. */
  onStartupStage?:(stage:FirstSoundStage)=>void;
  /** Absolute monotonic deadline of the explicit Play owner, until first verified hardware frames. */
  firstSoundDeadline?:number;
  signal?:AbortSignal;
  isCancelled?:()=>boolean;
  onProgress?:(progress:SequenceProgress)=>void;
  /** Zero disables speculative generation; a positive lead starts only after admitted PCM. */
  prefetchLeadFrames?:number;
  /** Optional resource gate for speculative work only; never blocks a boundary request. */
  canPrefetch?:()=>boolean;
  maxScores?:number;
  /** Timeout for a genuine on-device model call, including prefetch. */
  maxScoreWaitMs?:number;
  /** Bound a never-settling licensed renderer, including user Stop. */
  maxRenderWaitMs?:number;
  /** Wait outside native deadlines, only at safe producer boundaries. */
  playbackGate?:import("./retained-playback-gate").RetainedPlaybackGate;
}>;
type Fetched={kind:"score";value:unknown|null}|{kind:"failure";message:string}|{kind:"cancelled"}|{kind:"preferences-changed";message:string}|{kind:"deferred";message:string};

function prefetchAllowed(options?:SequenceOptions):boolean {
  try{return options?.playbackGate?.isOpen!==false&&options?.canPrefetch?.()!==false;}catch{return false;}
}
function cancelled(options?:SequenceOptions):boolean {
  return options?.signal?.aborted===true||options?.isCancelled?.()===true;
}
/** The hold belongs to the playback owner, but an individual fetch can
 * also be revoked. Combine both cancellation sources and legacy Stop polling
 * only while waiting; no inference budget is spent on an explicit hold. */
async function waitForOpenGate(options?:SequenceOptions,extra?:AbortSignal):Promise<boolean>{
  const gate=options?.playbackGate;
  if(cancelled(options)||extra?.aborted)return false;
  if(!gate||gate.isOpen)return true;
  const abort=new AbortController();
  const stop=()=>abort.abort();
  let poll:ReturnType<typeof setInterval>|undefined;
  options?.signal?.addEventListener("abort",stop,{once:true});
  extra?.addEventListener("abort",stop,{once:true});
  try{
    if(cancelled(options)||extra?.aborted)stop();
    if(options?.isCancelled)poll=setInterval(()=>{if(cancelled(options))stop();},100);
    while(!gate.isOpen)await gate.waitOpen(abort.signal);
    return !abort.signal.aborted&&!cancelled(options)&&!extra?.aborted;
  }catch{return false;}
  finally{
    if(poll!==undefined)clearInterval(poll);
    options?.signal?.removeEventListener("abort",stop);
    extra?.removeEventListener("abort",stop);
  }
}
/** Every local model call is bounded even if the native inference engine
 * never resolves or ignores AbortSignal. Never substitute fake notes. */
async function fetchScore(source:RealScoreSource,options?:SequenceOptions,prefetchAbort?:AbortSignal,retry=false):Promise<Fetched>{
  for(;;){
    const result=await fetchScoreOnce(source,options,prefetchAbort,retry);
    if(result.kind!=="deferred"||prefetchAbort||!options?.playbackGate)return result;
    // A mandatory request deferred before actual dispatch spends no model
    // retry allowance. Resume explicitly, then use the latest settings.
    if(!await waitForOpenGate(options))return {kind:"cancelled"};
  }
}
async function fetchScoreOnce(source:RealScoreSource,options?:SequenceOptions,prefetchAbort?:AbortSignal,retry=false):Promise<Fetched>{
  // A Pause can begin after scheduling prefetch but before its dispatch.
  // Wait before allocating the native deadline, not after starting inference.
  await Promise.resolve();
  const gate=options?.playbackGate;
  if(cancelled(options)||prefetchAbort?.aborted)return {kind:"cancelled"};
  if(gate&&!gate.isOpen){
    // A speculative request has no owner yet. Drop it at once instead of
    // holding an obsolete speculative slot until Resume; the mandatory
    // boundary request will wait for the gate independently.
    if(prefetchAbort)return {kind:"deferred",message:"Предварительная генерация отложена"};
    if(!await waitForOpenGate(options))return {kind:"cancelled"};
    return fetchScoreOnce(source,options,prefetchAbort,retry);
  }
  // Resource permission belongs to actual speculative dispatch, not the
  // previous progress callback. A skipped speculation is NOT a failed score.
  if(prefetchAbort){
    const permitted=prefetchAllowed(options);
    if(cancelled(options)||prefetchAbort.aborted)return {kind:"cancelled"};
    if(!permitted||gate?.isOpen===false)
      return {kind:"deferred",message:"Предварительная генерация отложена"};
  }
  const deadlineMs=options?.maxScoreWaitMs??120_000;
  const deadline=performance.now()+deadlineMs;
  return new Promise<Fetched>(resolve=>{
    const controller=new AbortController();
    let finished=false;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let polling:ReturnType<typeof setInterval>|undefined;
    const finish=(result:Fetched)=>{
      if(finished)return;
      finished=true;
      if(timeout!==undefined)clearTimeout(timeout);
      if(polling!==undefined)clearInterval(polling);
      options?.signal?.removeEventListener("abort",onAbort);
      prefetchAbort?.removeEventListener("abort",onAbort);
      if(result.kind!=="score")controller.abort();
      resolve(result);
    };
    const onAbort=()=>finish({kind:"cancelled"});
    if(cancelled(options)||prefetchAbort?.aborted===true){finish({kind:"cancelled"});return;}
    options?.signal?.addEventListener("abort",onAbort,{once:true});
    prefetchAbort?.addEventListener("abort",onAbort,{once:true});
    const expire=()=>{
      if(cancelled(options)||prefetchAbort?.aborted){onAbort();return;}
      finish({kind:"failure",message:"Модель не ответила за установленное время"});
    };
    const receiptAllowed=()=>{
      if(finished)return false;
      if(cancelled(options)||prefetchAbort?.aborted===true){onAbort();return false;}
      if(performance.now()>=deadline){expire();return false;}
      return true;
    };
    timeout=setTimeout(expire,deadlineMs);
    if(options?.isCancelled)polling=setInterval(()=>{if(cancelled(options))onAbort();},100);
    // The source can wait for the revoked native operation to settle and
    // queue its own microtasks. Recheck permission at that actual dispatch,
    // not just when scheduling the source. Once admitted, its result may
    // settle during a hold, but cannot enter PCM before explicit resume.
    const assertDispatch=()=>{
      if(!receiptAllowed())throw Error("Музыкальный поток остановлен или просрочен");
      const permitted=prefetchAbort?prefetchAllowed(options):gate?.isOpen!==false;
      if(!receiptAllowed())throw Error("Музыкальный поток остановлен или просрочен");
      if(!permitted||gate?.isOpen===false)
        throw new MusicDispatchDeferredError("Генерация отложена до доступной границы");
    };
    void (async()=>{
      if(!receiptAllowed())return null;
      if(retry&&source.retryAfterSettingsChange)return source.retryAfterSettingsChange(controller.signal,assertDispatch);
      return source.next(controller.signal,assertDispatch);
    })().then(
      value=>{if(receiptAllowed())finish({kind:"score",value});},
      error=>{if(receiptAllowed())finish(error instanceof MusicDispatchDeferredError
        ?{kind:"deferred",message:error.message}
        :error instanceof MusicPreferencesChangedError
        ?{kind:"preferences-changed",message:error.message}
        :{kind:"failure",message:error instanceof Error?error.message:"Ошибка получения MIDI"});},
    );
  });
}

/** A hung native renderer cannot keep user Stop or the sequence queue waiting
 * indefinitely. This releases only the JavaScript wait; native code must still
 * implement cancellation on its own. Late progress callbacks are ignored. */
async function awaitRenderWithCancel(
  work:(receiptAllowed:()=>boolean)=>Promise<RenderOutcome>, options:SequenceOptions|undefined,
  onCancelled:()=>void,
):Promise<RenderOutcome> {
  const deadline=options?.maxRenderWaitMs??180_000;
  return new Promise<RenderOutcome>(resolve=>{
    let finished=false;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let poll:ReturnType<typeof setInterval>|undefined;
    const finish=(result:RenderOutcome)=>{
      if(finished)return;
      finished=true;
      if(timer!==undefined)clearTimeout(timer);
      if(poll!==undefined)clearInterval(poll);
      options?.signal?.removeEventListener("abort",stop);
      resolve(result);
    };
    const stop=()=>{
      onCancelled();
      finish({ok:false,code:"UNAVAILABLE",message:"Рендер остановлен пользователем"});
    };
    if(cancelled(options)){stop();return;}
    options?.signal?.addEventListener("abort",stop,{once:true});
    if(options?.isCancelled)poll=setInterval(()=>{if(cancelled(options))stop();},100);
    const expire=()=>{
      if(cancelled(options)){stop();return;}
      onCancelled();
      finish({ok:false,code:"ERROR",message:"Рендер музыки не ответил вовремя"});
    };
    const gate=options?.playbackGate;
    const start=performance.now(),heldBefore=gate?.pauseMilliseconds??0;
    const remainingTime=()=>deadline-(performance.now()-start-((gate?.pauseMilliseconds??0)-heldBefore));
    const receiptAllowed=()=>{
      if(finished)return false;
      if(cancelled(options)){stop();return false;}
      if(remainingTime()<=0){expire();return false;}
      return true;
    };
    if(gate){
      const check=()=>{
        const remaining=remainingTime();
        if(remaining<=0)expire();
        else timer=setTimeout(check,Math.min(remaining,250));
      };
      timer=setTimeout(check,Math.min(deadline,250));
    }else timer=setTimeout(expire,deadline);
    void Promise.resolve().then(()=>{
      if(!receiptAllowed())return null;
      return work(receiptAllowed);
    }).then(value=>{
      if(receiptAllowed())finish(value??{ok:false,code:"ERROR",message:"Рендер не вернул результат"});
    },error=>{
      if(receiptAllowed()) {
        onCancelled();
        finish({ok:false,code:"ERROR",message:error instanceof Error?error.message:"Ошибка рендера"});
      }
    });
  });
}

/** renderOne must validate the score and render only genuine licensed PCM. */
export async function streamRealMidiScores(
  source:RealScoreSource,
  renderOne:(score:unknown,onProgress:(p:RenderProgress)=>void,isRenderCancelled:()=>boolean)=>Promise<RenderOutcome>,
  options?:SequenceOptions,
):Promise<SequenceOutcome> {
  const maxScores=options?.maxScores??10_000;
  const lead=options?.prefetchLeadFrames??60*48000;
  const maxWait=options?.maxScoreWaitMs??120_000;
  const renderWait=options?.maxRenderWaitMs??180_000;
  if(!Number.isSafeInteger(maxScores)||maxScores<1||maxScores>10_000||
     !Number.isSafeInteger(lead)||lead<0||lead>120*48000||
     !Number.isSafeInteger(maxWait)||maxWait<1000||maxWait>300_000||
     !Number.isSafeInteger(renderWait)||renderWait<1000||renderWait>300_000)
    return {ok:false,code:"ERROR",message:"Неверные ограничения музыкального потока",completedScores:0,totalFrames:0};
  let totalFrames=0,completedScores=0;
  const fail=(code:"ERROR"|"UNAVAILABLE",message:string):SequenceOutcome=>
    ({ok:false,code,message,completedScores,totalFrames});
  try{
  let next=await fetchScore(source,options);
  let replaced=false;
  const waitForBoundary=()=>waitForOpenGate(options);
  while(completedScores<maxScores){
    // A prefetched score may settle while paused. Do not consume the one
    // replacement allowance or interpret an end receipt until explicit resume.
    if(options?.playbackGate&&!options.playbackGate.isOpen&&!await waitForBoundary())
      return fail("UNAVAILABLE","Музыкальный поток остановлен");
    if(cancelled(options)||next.kind==="cancelled")return fail("UNAVAILABLE","Музыкальный поток остановлен");
    if(!replaced&&next.kind==="preferences-changed"&&source.retryAfterSettingsChange){
      replaced=true;
      // Wait for the revoked native call to settle, then request current
      // preferences once, within the existing fetch timeout and Stop signal.
      next=await fetchScore(source,options,undefined,true);
      // A replacement can also settle during a later retained hold.
      if(options?.playbackGate&&!options.playbackGate.isOpen&&!await waitForBoundary())
        return fail("UNAVAILABLE","Музыкальный поток остановлен");
      if(cancelled(options)||next.kind==="cancelled")return fail("UNAVAILABLE","Музыкальный поток остановлен");
    }
    if(next.kind==="failure"||next.kind==="preferences-changed"||next.kind==="deferred")return fail("ERROR",next.message);
    if(next.value===null)return !replaced&&completedScores>0?{ok:true,completedScores,totalFrames}:
      fail("UNAVAILABLE","Генератор не предоставил настоящую композицию");
    // A model response can have arrived before a later explicit user change.
    // Replace at most once at this boundary; never replay a revoked score,
    // retry a native failure, or loop on rapidly changing preferences.
    if(source.isCurrent?.(next.value)===false){
      if(replaced||source.discardStale?.(next.value)!==true)
        return fail("ERROR","Настройки изменились: подготовленная композиция отклонена");
      replaced=true;
      next=await fetchScore(source,options);
      // A replacement can also settle during a later retained hold.
      if(options?.playbackGate&&!options.playbackGate.isOpen&&!await waitForBoundary())
        return fail("UNAVAILABLE","Музыкальный поток остановлен");
      if(cancelled(options)||next.kind==="cancelled")return fail("UNAVAILABLE","Музыкальный поток остановлен");
      if(next.kind==="failure"||next.kind==="preferences-changed"||next.kind==="deferred")return fail("ERROR",next.message);
      if(next.value===null||source.isCurrent?.(next.value)===false)
        return fail("ERROR","Не получена актуальная композиция после изменения настроек");
    }
    const score=next.value;
    let prefetched:Promise<Fetched>|null=null,lastFrame=0,lastTotal=0;
    let prefetchAbort:AbortController|null=null;
    let progressOpen=true;
    const cancelUnusedPrefetch=()=>{
      progressOpen=false;
      prefetchAbort?.abort();
    };
    let renderResult:RenderOutcome;
    try{
      renderResult=await awaitRenderWithCancel(receiptAllowed=>{
        // Recheck at the actual renderer dispatch, not only before its queued microtask.
        if(source.isCurrent?.(score)===false)
          return Promise.resolve(revokedPcm());
        return renderOne(score,p=>{
        if(!progressOpen||!receiptAllowed())throw new Error("Позднее событие завершённого MIDI-рендера");
        if(!Number.isSafeInteger(p.renderedFrames)||!Number.isSafeInteger(p.totalFrames)||
           p.renderedFrames<lastFrame||p.renderedFrames>p.totalFrames||
           p.totalFrames<1||(lastTotal!==0&&p.totalFrames!==lastTotal))
          throw new Error("Синтезатор сообщил неверное продвижение по MIDI");
        lastFrame=p.renderedFrames;lastTotal=p.totalFrames;
        options?.onProgress?.({completedScores,totalRenderedFrames:totalFrames+p.renderedFrames,
          currentScoreFrames:p.renderedFrames,currentScoreTotalFrames:p.totalFrames});
        // A synchronous observer may Stop or consume the remaining deadline.
        if(!receiptAllowed())throw new Error("Музыкальный поток остановлен или просрочен");
        // A zero-frame callback is not an audio admission. Starting work here
        // could block the single permitted stale-score replacement and waste inference.
        if(lead>0&&p.renderedFrames>0&&!prefetched&&completedScores+1<maxScores&&
           p.totalFrames-p.renderedFrames<=lead&&!cancelled(options)&&prefetchAllowed(options)){
          prefetchAbort=new AbortController();
          prefetched=fetchScore(source,options,prefetchAbort.signal);
        }
        // The renderer's own native dispatches must see this exact render
        // deadline and revocation, not wait for the outer sequence to settle.
        },()=>!progressOpen||!receiptAllowed());
      }, options, cancelUnusedPrefetch);
    }catch(e){
      cancelUnusedPrefetch();
      return fail("ERROR",e instanceof Error?e.message:"Ошибка потока MIDI");
    }
    progressOpen=false;
    if(cancelled(options)){
      cancelUnusedPrefetch();
      return fail("UNAVAILABLE","Музыкальный поток остановлен");
    }
    if(!renderResult.ok){
      cancelUnusedPrefetch();
      // Only a confirmed zero-delivery revocation after renderer cleanup
      // may consume the same single replacement allowance for this boundary.
      if(!replaced&&lastFrame===0&&!prefetched&&isPcmRevoked(renderResult)&&
         source.discardStale?.(score)===true){
        replaced=true;
        next=await fetchScore(source,options,undefined,Boolean(source.retryAfterSettingsChange));
        // A replacement can also settle during a later retained hold.
        if(options?.playbackGate&&!options.playbackGate.isOpen&&!await waitForBoundary())
          return fail("UNAVAILABLE","Музыкальный поток остановлен");
        if(next.kind==="score"&&next.value===null)
          return fail("ERROR","Не получена актуальная композиция после изменения настроек");
        continue;
      }
      return fail(renderResult.code,renderResult.message);
    }
    if(!Number.isSafeInteger(renderResult.frames)||renderResult.frames<1||
       (lastTotal>0&&(lastFrame!==lastTotal||lastTotal!==renderResult.frames))){
      cancelUnusedPrefetch();
      return fail("ERROR","Подтверждена неверная длительность музыкального фрагмента");
    }
    totalFrames+=renderResult.frames;completedScores++;replaced=false;
    if(completedScores>=maxScores){
      cancelUnusedPrefetch();
      return {ok:true,completedScores,totalFrames};
    }
    next=await (prefetched??fetchScore(source,options));
    // A resource-deferred speculation never consumed a native request or
    // a preference replacement allowance. Fetch normally at the boundary.
    if(next.kind==="deferred")next=await fetchScore(source,options);
  }
  return {ok:true,completedScores,totalFrames};
  }catch(error){
    // Preference/admission callbacks can throw outside the renderer's
    // guarded promise. Return a typed terminal outcome with the exact
    // completed prefix so the continuous PCM owner always stops its sink.
    return fail(options?.signal?.aborted?"UNAVAILABLE":"ERROR",
      error instanceof Error?error.message:"Ошибка музыкального потока");
  }
}
