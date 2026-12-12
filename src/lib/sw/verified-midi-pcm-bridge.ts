/**
 * Bounded bridge from VERIFIED decoded MIDI to a future real, locally bundled
 * Apache-licensed native synthesizer. This class does NOT make sounds and
 * cannot initialize a synth or use an arbitrary ringtone/fake backing track.
 * Exactly one 48 kHz stereo PCM packet is accepted for each rendered range.
 */
import type { MidiScheduledEvent } from "./decoded-midi-events";
import { midiEventFrame, scheduleDecodedMidiNotes } from "./decoded-midi-events";
import {readPreparedFermataSchedule} from "./fermata-prepared-midi";
import { PCM_TRANSFER_BYTES } from "./generated-pcm-session";
import type { Result } from "./engine";
import {isPcmRevoked,revokedPcm,type PcmRevoked} from "./pcm-admission";
import { streamRealMidiScores, type RealScoreSource, type SequenceOptions, type SequenceOutcome } from "./continuous-midi-scores";

export interface VerifiedMidiRenderer {
  /** Must be backed by an opened, real licensed native soundbank/synth. */
  ready():Promise<boolean>;
  beginScore?(score:unknown,totalFrames:number):Promise<void>;
  endScore?():Promise<void>;
  /** Render precisely frameCount genuine stereo PCM frames from actual notes. */
  render(input:{
    readonly fromFrame:number;
    readonly frameCount:number;
    readonly events:readonly MidiScheduledEvent[];
  }):Promise<Uint8Array>;
}
export interface RealPcmConsumer {
  /** Composite native consumers can declare a bounded queue/storage budget.
   * The enclosing score and first-sound deadlines remain authoritative. */
  readonly submitTimeoutMs?:number;
  /** Recheck packet cancellation after asynchronous sink setup/queueing;
   * preference revocation applies only to the first packet of a score. */
  submit(bytes:Uint8Array,admit?:()=>boolean,score?:unknown):Promise<Result<number>>;
  /** Emergency stop for errors/cancelled generation; not after normal playback. */
  stop?():Promise<Result<void>>;
}

export type RenderProgress = Readonly<{renderedFrames:number;totalFrames:number}>;
export type RenderOutcome =
  | {ok:true;frames:number}
  | PcmRevoked
  | {ok:false;code:"UNAVAILABLE"|"ERROR";message:string};

const FRAMES_PER_CHUNK=PCM_TRANSFER_BYTES/4; // 250ms, 48k stereo 16-bit
const RATE=48000;
const MIDI_EXTERNAL_DEADLINE_MS=12000;
class MidiPreparationRevoked extends Error {}
/** Bounds external native calls; late results are never enqueued after cancel. */
async function awaitMidiExternal<T>(
  action:()=>Promise<T>, isCancelled?:()=>boolean, timeoutMs=MIDI_EXTERNAL_DEADLINE_MS,
  isPreparationRevoked?:()=>boolean,
  timeoutMessage="Синтезатор не ответил вовремя",
):Promise<T> {
  if(isCancelled?.())throw new Error("Рендер музыки остановлен");
  const expires=performance.now()+timeoutMs;
  const assertCurrent=()=>{
    if(isCancelled?.())throw new Error("Рендер музыки остановлен");
    if(performance.now()>=expires)throw new Error(timeoutMessage);
  };
  let timer:ReturnType<typeof setTimeout>|undefined;
  let poll:ReturnType<typeof setInterval>|undefined;
  const guard=new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>reject(new Error(timeoutMessage)),timeoutMs);
    if(isCancelled||isPreparationRevoked)poll=setInterval(()=>{
      try{
        // Stop and the original deadline take precedence over a settings
        // revision. Only an in-flight, zero-delivery preparation is revocable.
        assertCurrent();
        if(isPreparationRevoked?.())reject(new MidiPreparationRevoked("Настройки музыки изменились"));
      }catch(error){reject(error);}
    },100);
  });
  try{
    const value=await Promise.race([Promise.resolve().then(()=>{assertCurrent();return action();}),guard]);
    assertCurrent();
    return value;
  }
  finally{
    if(timer!==undefined)clearTimeout(timer);
    if(poll!==undefined)clearInterval(poll);
  }
}

/** Cancel a lease wait without closing somebody else's retained gate. A
 * sequence timeout or legacy Stop can revoke this renderer independently. */
async function acquirePlaybackLease(gate:SequenceOptions["playbackGate"],isCancelled?:()=>boolean):Promise<(()=>void)|undefined>{
  if(isCancelled?.())throw Error("Рендер музыки остановлен");
  if(!gate)return undefined;
  if(!isCancelled)return gate.enter();
  const abort=new AbortController();
  const poll=setInterval(()=>{if(isCancelled())abort.abort();},100);
  try{
    const release=await gate.enter(abort.signal);
    if(isCancelled()){release();throw Error("Рендер музыки остановлен");}
    return release;
  }finally{clearInterval(poll);}
}

/** A caller may stop at any chunk boundary; no hidden background work. */
export async function renderVerifiedMidiToPcm(
  score:unknown,
  renderer:VerifiedMidiRenderer,
  consumer:RealPcmConsumer,
  options?:{isCancelled?:()=>boolean;onProgress?:(progress:RenderProgress)=>void;isCurrent?:()=>boolean;playbackGate?:SequenceOptions["playbackGate"];onBeginSynthesis?:()=>void},
):Promise<RenderOutcome> {
  const submitTimeout=consumer.submitTimeoutMs??MIDI_EXTERNAL_DEADLINE_MS;
  if(!Number.isSafeInteger(submitTimeout)||submitTimeout<1||submitTimeout>72_000)
    return {ok:false,code:"ERROR",message:"Неверный срок передачи PCM"};
  // Adaptive Fermata already serialized the exact immutable score. Reuse
  // that same event ordering; unfamiliar inputs still undergo full validation.
  const schedule=readPreparedFermataSchedule(score)??scheduleDecodedMidiNotes(score);
  if(!schedule.ok)return {ok:false,code:"ERROR",message:schedule.reason};
  let beginAttempted=false;
  const render=async():Promise<RenderOutcome>=>{
  try {
    // Admission of a new native score is also a producer operation. A pause
    // must not race native preparation (which can take much longer than a packet).
    const releasePreparation=await acquirePlaybackLease(options?.playbackGate,options?.isCancelled);
    let total:number;
    try{
    if(!(await awaitMidiExternal(()=>renderer.ready(),options?.isCancelled)))
      return {ok:false,code:"UNAVAILABLE",message:"Нет готового настоящего MIDI-синтезатора"};
    const frames=midiEventFrame(schedule.durationUs,RATE);
    if(frames===null||frames<=0)
      return {ok:false,code:"ERROR",message:"Некорректная длительность MIDI"};
    total=frames;
    if(options?.isCurrent?.()===false)
      return revokedPcm();
    if(renderer.beginScore){
      const began=await awaitMidiExternal(async()=>{
        // A settings revision may change in the dispatch microtask. Do not
        // acquire native synth ownership or render an already revoked score.
        if(options?.isCurrent?.()===false)return false;
        options?.onBeginSynthesis?.();
        if(options?.isCancelled?.())throw Error("Рендер музыки остановлен");
        if(options?.isCurrent?.()===false)return false;
        beginAttempted=true;
        await renderer.beginScore!(score,total);
        return true;
      },options?.isCancelled,120_000,
        renderer.endScore?()=>beginAttempted&&options?.isCurrent?.()===false:undefined);
      if(!began)return revokedPcm();
    }
    // A real native renderer can take time to prepare the entire score.
    // A revoked score must not send even its first audio packet.
    if(options?.isCurrent?.()===false)
      return revokedPcm();
    }finally{releasePreparation?.();}
    let cursor=0,position=0;
    while(position<total) {
      // Retain the lease through rendering, native receipt and WAV persistence.
      // The next packet is not prepared until a confirmed resume.
      const release=await acquirePlaybackLease(options?.playbackGate,options?.isCancelled);
      try{
      if(options?.isCancelled?.())
        return {ok:false,code:"UNAVAILABLE",message:"Рендер музыки остановлен"};
      if(position===0&&options?.isCurrent?.()===false)return revokedPcm();
      const frameCount=Math.min(FRAMES_PER_CHUNK,total-position);
      const until=position+frameCount;
      const chunkEvents:MidiScheduledEvent[]=[];
      while(cursor<schedule.events.length) {
        const event=schedule.events[cursor]!;
        const frame=midiEventFrame(event.atUs,RATE);
        if(frame===null)return {ok:false,code:"ERROR",message:"Неверный момент MIDI-события"};
        // Note-offs exactly at the END of the final score must still reach
        // the real native synth to release its voices. For intermediate chunk
        // edges, events belong to the following chunk instead.
        if(frame>until || (frame===until && until!==total))break;
        // Exact event time is retained so native synthesis can set sample
        // offsets; no note is duplicated at the next packet boundary.
        chunkEvents.push(event);
        cursor++;
      }
      const pcm=await awaitMidiExternal(
        ()=>renderer.render({fromFrame:position,frameCount,events:chunkEvents}),
        options?.isCancelled,
      );
      if(!(pcm instanceof Uint8Array)||pcm.byteLength!==frameCount*4)
        return {ok:false,code:"ERROR",message:"Синтезатор вернул неполный PCM"};
      if(options?.isCancelled?.())
        return {ok:false,code:"UNAVAILABLE",message:"Рендер музыки остановлен"};
      // Every new packet carries its render cancellation fence through the
      // asynchronous native queue. Only the first also checks preferences.
      // Capture the boundary, not the mutable cursor, for a late callback.
      const firstPacket=position===0;
      const submitDeadline=performance.now()+submitTimeout;
      let submissionOpen=true;
      const admit=()=>submissionOpen&&performance.now()<submitDeadline&&
        !options?.isCancelled?.()&&(!firstPacket||options?.isCurrent?.()!==false);
      const accepted=await awaitMidiExternal(()=>{
        if(!admit())return Promise.resolve(revokedPcm());
        return consumer.submit(pcm,admit,score);
      },options?.isCancelled,submitTimeout,undefined,"Передача PCM не подтверждена вовремя")
        .finally(()=>{submissionOpen=false;});
      if(performance.now()>=submitDeadline)
        return {ok:false,code:"ERROR",message:"Передача PCM не подтверждена вовремя"};
      if(!accepted.ok){
        if(position===0&&isPcmRevoked(accepted))return accepted;
        return {ok:false,code:"ERROR",message:accepted.message};
      }
      if(accepted.value!==pcm.byteLength)
        return {ok:false,code:"ERROR",message:"Передана неполная порция настоящего PCM"};
      position=until;
      options?.onProgress?.({renderedFrames:position,totalFrames:total});
      }finally{release?.();}
    }
    return {ok:true,frames:total};
  }catch(e){
    const cancelled=options?.isCancelled?.()===true;
    // Only the explicit polling receipt is eligible for replacement.
    // A native rejection/timeout is still a failure, even if settings changed.
    if(!cancelled&&e instanceof MidiPreparationRevoked)return revokedPcm();
    return {ok:false,code:cancelled?"UNAVAILABLE":"ERROR",
      message:e instanceof Error?e.message:"Ошибка MIDI-рендера"};
  }
  };
  const outcome=await render();
  if(renderer.endScore&&beginAttempted){
    try{await awaitMidiExternal(()=>renderer.endScore!());}
    catch(error){
      // A completed PCM range is not a completed score if native ownership
      // cannot be released. Stop the sequence rather than start another score.
      if(outcome.ok||isPcmRevoked(outcome))return {ok:false,code:"ERROR",
        message:error instanceof Error?error.message:"Не удалось освободить музыкальный синтезатор"};
    }
  }
  // No retry receipt if a stateful renderer did not confirm release.
  if(isPcmRevoked(outcome)&&beginAttempted&&!renderer.endScore)
    return {ok:false,code:"ERROR",message:"Не подтверждено освобождение музыкального синтезатора"};
  return outcome;
}

/** Schedule consecutive authentic 60–120s MIDI scores without retaining all
 * of them in memory. This does NOT generate music by itself. */
export async function renderContinuousVerifiedMidiToPcm(
  source:RealScoreSource, renderer:VerifiedMidiRenderer, consumer:RealPcmConsumer,
  options?:SequenceOptions,
):Promise<SequenceOutcome> {
  let finished=false;
  const result=await streamRealMidiScores(source,(score,onProgress,isRenderCancelled)=>
    renderVerifiedMidiToPcm(score,renderer,consumer,{
      isCancelled:()=>finished||isRenderCancelled()||options?.signal?.aborted===true||options?.isCancelled?.()===true,
      onProgress,
      isCurrent:()=>source.isCurrent?.(score)!==false,
      onBeginSynthesis:()=>options?.onStartupStage?.("синтез звука Sonivox"),
      ...(options?.playbackGate?{playbackGate:options.playbackGate}:{}),
    }),options);
  finished=true;
  if(!result.ok&&consumer.stop){
    try{await awaitMidiExternal(()=>consumer.stop!());}
    catch{/* Preserve original cause; do not hold Stop forever. */}
  }
  return result;
}
