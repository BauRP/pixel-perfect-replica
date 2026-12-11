/**
 * Receives ONLY genuine locally generated audio (never microphone samples).
 * Producer must be explicitly authorized and backed by a running model.
 * AudioTrack output and WAV persistence are independent; disk failure
 * stops claiming to have stored a segment.
 */
import type { ClipMeta, Result } from "./engine";
import type { Settings } from "./settings";
import {isPcmRevoked,revokedPcm} from "./pcm-admission";
import {publishCommittedMusic} from "./music-catalog-refresh";

export const PCM_BYTES_PER_SECOND = 48000 * 2 * 2;
export const PCM_SEGMENT_BYTES = PCM_BYTES_PER_SECOND * 120;
export const PCM_MINIMUM_SAVE_BYTES = PCM_BYTES_PER_SECOND * 60; // user requirement: never publish 11s as finished music
export const PCM_TRANSFER_BYTES = 48000; // quarter-second chunks (bridge size bound)

export type AudioSink = {
  append(chunk: Uint8Array, admit?:()=>boolean): Promise<Result<"queued">>;
  /** Stop the real output, not just WAV persistence, on failure or user stop. */
  stop?(): Promise<void>;
};
export type ClipStore = {
  begin(settings: Settings, genres: string[]): Promise<Result<string>>;
  append(id: string, chunk: Uint8Array): Promise<Result<number>>;
  finish(id: string, conditionedGenres?:string[]): Promise<Result<ClipMeta>>;
  abort(id: string): Promise<void>;
  /** If finish succeeds only AFTER a timeout, remove its unintended WAV. */
  discardFinished?(id: string): Promise<void>;
};
type DispatchStatus = "idle" | "streaming" | "error" | "stopped";

export class GeneratedPcmSession {
  private state: DispatchStatus = "idle";
  private id: string | null = null;
  private bytes = 0;
  private readonly clipGenres=new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private stopRequested = false;
  // A failed terminal drain revokes outstanding writer receipts. Ordinary
  // Stop still lets an already accepted packet finish before closing its WAV.
  private invalidated = false;
  private sinkStop: Promise<void> | null = null;
  private sinkStopReceipt:Promise<Result<void>>|null=null;
  private lastFailure: string | null = null;
  private completed = 0;
  private pending = 0;
  private readonly maxPending = 8;
  private stopInFlight: Promise<Result<void>> | null = null;
  private readonly operationTimeoutMs = 12000;

  constructor(private readonly sink: AudioSink, private readonly store: ClipStore,
    private readonly settings: Settings, private readonly genres: string[],
    private readonly onCommitted?:()=>void) {}

  get status() { return { state: this.state, bytesInCurrentClip: this.bytes,
    completedClips: this.completed, pendingPackets: this.pending, error: this.lastFailure }; }

  /**
   * Only after verified first PCM exists and this Play owns Android output,
   * start the empty WAV transaction while the caller confirms the sink.
   * The serial chain owns it through Stop; no audio or catalog entry is
   * created here. A late begin is cleaned by openIfNeeded's existing guard.
   */
  prepareFirstPacket(pcm:Uint8Array,admit?:()=>boolean):Promise<Result<void>>{
    if(!(pcm instanceof Uint8Array)||pcm.length===0||pcm.length%4!==0||
       pcm.length>PCM_TRANSFER_BYTES*16)
      return Promise.resolve({ok:false,code:"ERROR",message:"Неверный PCM кадр"});
    if(this.stopRequested||this.invalidated||this.state==="error")
      return Promise.resolve({ok:false,code:"UNAVAILABLE",message:"Поток остановлен"});
    const work=this.chain.then(async():Promise<Result<void>>=>{
      if(this.stopRequested||this.invalidated||this.state==="error")
        return {ok:false,code:"UNAVAILABLE",message:"Поток остановлен"};
      if(admit&&!admit())return revokedPcm();
      const opened=await this.openIfNeeded();
      if(!opened.ok)return opened;
      if(this.stopRequested||this.invalidated)
        return {ok:false,code:"UNAVAILABLE",message:"Поток остановлен"};
      if(admit&&!admit())return revokedPcm();
      return {ok:true,value:undefined};
    }).catch((error:unknown):Result<void>=>({ok:false,code:"ERROR",
      message:error instanceof Error?error.message:"Ошибка открытия WAV"}));
    this.chain=work.then(()=>undefined,()=>undefined);
    return work;
  }

  /**
   * Serialize every packet, preserving playback order and 120s WAV boundaries.
   * The returned Promise resolves only after actual queue/storage acknowledgement.
   */
  submit(pcm: Uint8Array, admit?:()=>boolean, conditionedGenre?:string, onQueued?:()=>void): Promise<Result<number>> {
    if(conditionedGenre!==undefined&&!/^g(0[1-9]|1[0-5])-s0[1-9]$/.test(conditionedGenre))
      return Promise.resolve({ok:false,code:"ERROR",message:"Некорректный жанр партитуры"});
    if (this.stopRequested || this.state === "error") return Promise.resolve({
      ok:false, code:"UNAVAILABLE", message:"Поток остановлен",
    });
    if (!(pcm instanceof Uint8Array) || pcm.length === 0 || pcm.length % 4 !== 0 ||
      pcm.length > PCM_TRANSFER_BYTES * 16) {
      return Promise.resolve({ok:false,code:"ERROR",message:"Неверный PCM кадр"});
    }
    if (this.pending >= this.maxPending) return Promise.resolve({
      ok:false,code:"UNAVAILABLE",message:"Очередь генератора переполнена",
    });
    this.pending++;
    // Copy immediately so a model reusing its output buffer cannot corrupt queued samples.
    const owned = pcm.slice();
    const next = this.chain.then(()=>this.process(owned,admit,conditionedGenre,onQueued)).finally(()=>{this.pending--;});
    this.chain = next.then(()=>undefined,()=>undefined);
    return next;
  }

  /**
   * A hung native callback must not keep the producer queue occupied forever.
   * A timed-out write is treated as fatal; a late native completion is never
   * counted as a finished frame or used to resume playback.
   */
  private async bounded<T>(operation:Promise<Result<T>>):Promise<Result<T>> {
    const expires=performance.now()+this.operationTimeoutMs;
    const timeout=():Result<T>=>({ok:false,code:"TIMEOUT",message:"Аудиомодуль не ответил вовремя"});
    let timer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<Result<T>>(resolve=>{
      timer=setTimeout(()=>resolve(timeout()),this.operationTimeoutMs);
    });
    try{
      const result=await Promise.race([operation,deadline]);
      return performance.now()>=expires?timeout():result;
    }
    catch(e){return {ok:false,code:"ERROR",
      message:e instanceof Error?e.message:"Ошибка нативного аудиомодуля"};}
    finally{if(timer!==undefined)clearTimeout(timer);}
  }

  private async openIfNeeded(): Promise<Result<void>> {
    if (this.id !== null) return {ok:true,value:undefined};
    const opening = this.store.begin(this.settings, this.genres);
    const started = await this.bounded(opening);
    if (!started.ok || this.invalidated) {
      // An Android begin callback can arrive after its deadline. Abort any
      // recording created too late instead of leaving an orphan WAV behind.
      void opening.then((late) => {
        if (late.ok) return this.bestEffortCleanup(() => this.store.abort(late.value));
        return undefined;
      }, () => undefined);
      return started.ok?{ok:false,code:"UNAVAILABLE",message:"Запись отозвана"}:started;
    }
    this.id = started.value;
    this.bytes = 0;
    this.clipGenres.clear();
    this.state = "streaming";
    return {ok:true,value:undefined};
  }

  private async finishIfOpen(): Promise<Result<void>> {
    if (this.id === null) return {ok:true,value:undefined};
    const id = this.id;
    if (this.bytes < PCM_MINIMUM_SAVE_BYTES) {
      // A stopped stream under 60s is not a complete instrumental track.
      // Even if the native module is called independently it has the same
      // minimum-length gate. Do not leave a partial WAV in History.
      const result = await this.bounded(
        Promise.resolve().then(()=>this.store.abort(id)).then(
          ():Result => ({ok:true,value:undefined}),
          (e):Result => ({ok:false,code:"ERROR",message:e instanceof Error?e.message:"Ошибка удаления короткого WAV"}),
        ),
      );
      if(!result.ok)return result;
      this.id = null;
      this.bytes = 0;
      return {ok:true,value:undefined};
    }
    // The native disk writer is serial, but a commit can complete after our
    // timeout. Abort handles only an OPEN recording, not an already committed
    // WAV, so register a separate cleanup for a late successful finish.
    const genres=[...this.clipGenres];
    const finishing = Promise.resolve().then(() => genres.length?this.store.finish(id,genres):this.store.finish(id));
    const finished = await this.bounded(finishing);
    if (!finished.ok || this.invalidated) {
      if (this.store.discardFinished) {
        void finishing.then((late) => {
          if (late.ok) return this.bestEffortCleanup(() => this.store.discardFinished!(id));
          return undefined;
        }, () => undefined);
      }
      return finished.ok?{ok:false,code:"UNAVAILABLE",message:"Запись отозвана"}:finished;
    }
    this.completed++;
    this.id = null;
    this.bytes = 0;
    // Only a successful, non-revoked finish may invalidate the real catalog.
    // Screen callbacks never participate in the storage transaction.
    try{this.onCommitted?.();}catch{/* observer isolation */}
    return {ok:true,value:undefined};
  }

  private async process(pcm:Uint8Array,admit?:()=>boolean,conditionedGenre?:string,onQueued?:()=>void):Promise<Result<number>> {
    if (this.state === "error") return {ok:false,code:"ERROR",message:this.lastFailure ?? "Ошибка потока"};
    let processed = 0;
    try {
      while(processed < pcm.length) {
        if(this.stopRequested)return {ok:false,code:"UNAVAILABLE",message:"Поток остановлен"};
        // Only the first packet of a new score is subject to preference
        // revocation. Once a packet is admitted, its remaining bytes must
        // not be truncated or duplicated by another settings update.
        if(processed===0&&admit&&!admit())
          return revokedPcm();
        const opened = await this.openIfNeeded();
        if(!opened.ok) return this.fail(opened.message);
        const length = Math.min(PCM_TRANSFER_BYTES, pcm.length-processed, PCM_SEGMENT_BYTES-this.bytes);
        const part = pcm.subarray(processed,processed+length);
        // Output is queued before the persisted WAV bytes. Never claim audible here.
        if(this.stopRequested)return {ok:false,code:"UNAVAILABLE",message:"Поток остановлен"};
        if(processed===0&&admit&&!admit())
          return revokedPcm();
        const pushed = await this.bounded(this.sink.append(part,processed===0?admit:undefined));
        if(this.invalidated)return {ok:false,code:"UNAVAILABLE",message:"Поток отозван"};
        if(!pushed.ok){
          // An explicit negative admission before any bytes were accepted
          // preserves the previous recording and the live audio sink.
          if(processed===0&&admit&&isPcmRevoked(pushed))return pushed;
          return this.fail(pushed.message);
        }
        if(this.id===null)
          return {ok:false,code:"UNAVAILABLE",message:"Поток остановлен после ошибки"};
        // Queue acknowledgement is not audible or persisted evidence.
        // Let the owner request its independent hardware observation now,
        // without waiting on disk. An already accepted packet still owns
        // its WAV write, even if an observer synchronously requests Stop.
        if(processed===0&&!this.stopRequested&&pushed.value==="queued"){
          try{onQueued?.();}catch{/* optional observation cannot break persistence */}
        }
        const written = await this.bounded(this.store.append(this.id,part));
        if(this.invalidated)return {ok:false,code:"UNAVAILABLE",message:"Запись отозвана"};
        if(!written.ok) return this.fail(written.message);
        // Android returns total persisted PCM bytes for THIS recording.
        // A missing/duplicated/partial acknowledgement must never be counted
        // toward the 60-second minimum or treated as complete music.
        if (!Number.isSafeInteger(written.value) ||
            written.value !== this.bytes + length)
          return this.fail("Android подтвердил неверную длину сохранённого WAV");
        this.bytes += length;
        // Revoked or unacknowledged packets cannot influence favorite guidance.
        if(conditionedGenre!==undefined)this.clipGenres.add(conditionedGenre);
        processed += length;
        if(this.bytes === PCM_SEGMENT_BYTES) {
          const ended = await this.finishIfOpen();
          if(!ended.ok) return this.fail(ended.message);
        }
      }
      return {ok:true,value:processed};
    } catch(e) {
      return this.fail(e instanceof Error?e.message:"Ошибка передачи аудио");
    }
  }

  private async bestEffortCleanup(op: () => Promise<unknown>): Promise<void> {
    // A second broken native callback must not make failure handling hang forever.
    const result = Promise.resolve().then(op).then(
      ():Result => ({ok:true,value:undefined}),
      ():Result => ({ok:false,code:"ERROR",message:"Ошибка очистки аудиопотока"}),
    );
    await this.bounded(result);
  }

  private stopSinkOnce():Promise<void>{
    this.sinkStop??=Promise.resolve().then(()=>this.sink.stop?.());
    return this.sinkStop;
  }

  /** One bounded native output release, shared by Stop and writer failure.
   * Start it before waiting for an accepted packet or final WAV commit. */
  private releaseOutput():Promise<Result<void>>{
    if(!this.sink.stop)return Promise.resolve({ok:true,value:undefined});
    return this.sinkStopReceipt??=this.bounded(this.stopSinkOnce().then(
      ():Result => ({ok:true,value:undefined}),
      (e):Result => ({ok:false,code:"ERROR",message:e instanceof Error?e.message:"Ошибка остановки звука"}),
    ));
  }

  private async fail(message:string):Promise<Result<number>> {
    if(this.state==="error"||this.invalidated)
      return {ok:false,code:"ERROR",message:this.lastFailure??message};
    this.state = "error";
    this.lastFailure = message;
    const current = this.id;
    this.id = null;
    this.bytes = 0;
    // Stop queued real audio even if writing its WAV has failed.
    await Promise.all([
      ...(this.sink.stop ? [this.releaseOutput()] : []),
      ...(current !== null ? [this.bestEffortCleanup(()=>this.store.abort(current))] : []),
    ]);
    return {ok:false,code:"ERROR",message};
  }

  stop():Promise<Result<void>> {
    if(this.stopInFlight) return this.stopInFlight;
    this.stopRequested = true;
    // Stop audible output immediately. WAV finalization still waits for an
    // already accepted packet's actual storage receipt, never invented bytes.
    const output=this.releaseOutput();
    this.stopInFlight=(async()=>{
      // A stalled native write must never leave Stop waiting without limit.
      const drained=await this.bounded(this.chain.then(():Result<void>=>({ok:true,value:undefined})));
      if(!drained.ok) {
        // A failed queue drain must never publish an incomplete WAV.
        this.invalidated=true;
        this.state="error";
        this.lastFailure=drained.message;
        const incomplete=this.id;
        this.id=null;
        this.bytes=0;
        await Promise.all([
          ...(this.sink.stop?[this.releaseOutput()]:[]),
          ...(incomplete!==null?[this.bestEffortCleanup(()=>this.store.abort(incomplete))]:[]),
        ]);
        return drained;
      }
      if(this.state === "error"){
        await output;
        return {ok:false,code:"ERROR",message:this.lastFailure??"Ошибка"};
      }
      try {
        const result = await this.finishIfOpen();
        if(!result.ok) {
          this.state="error";this.lastFailure=result.message;
          const unfinished = this.id;
          this.id = null;
          this.bytes = 0;
          await Promise.all([
            ...(this.sink.stop ? [this.releaseOutput()] : []),
            ...(unfinished !== null ? [this.bestEffortCleanup(()=>this.store.abort(unfinished))] : []),
          ]);
          return result;
        }
        const stopResult=await output;
        if(!stopResult.ok){
          this.state="error";this.lastFailure=stopResult.message;
          return stopResult;
        }
        this.state = "stopped";
        return {ok:true,value:undefined};
      }catch(e){
        await output;
        this.state = "error";
        this.lastFailure=e instanceof Error?e.message:"Ошибка завершения";
        return {ok:false,code:"ERROR",message:this.lastFailure};
      }
    })();
    return this.stopInFlight;
  }
}

/** Real-PCM-only handoff to Android native AudioTrack and 120-second WAV storage.
 * The caller must explicitly start an actual model and request the audio sink.
 * Creating this object does not open a microphone, play tones or create files.
 */
export function createNativeGeneratedPcmSession(settings:Settings,genres:string[]) {
  // Load the native adapters only at the first real operation. An import
  // failure then belongs to that operation, not an orphan rejected promise
  // while the model is still preparing or Play has already been cancelled.
  let outputPromise:Promise<typeof import("./native-pcm")>|undefined;
  let libraryPromise:Promise<typeof import("./native-music-library")>|undefined;
  const output=()=>outputPromise??=import("./native-pcm");
  const library=()=>libraryPromise??=import("./native-music-library");
  const sink:AudioSink={
    append:async(bytes,admit)=>{
      const x=await output();
      return x.appendRealPcm(bytes,admit);
    },
    stop:async()=> (await output()).stopNativeAudioSink(),
  };
  const store:ClipStore={
    begin:async(s,g)=> (await library()).beginGenuineClip(s,g),
    append:async(id,bytes)=> (await library()).appendGenuineClipPcm(id,bytes),
    finish:async(id,genres)=> (await library()).finishGenuineClip(id,genres),
    abort:async(id)=> (await library()).abortGenuineClip(id),
    discardFinished:async(id)=> (await library()).discardGenuineFinishedClip(id),
  };
  return new GeneratedPcmSession(sink,store,settings,genres,publishCommittedMusic);
}
