import type {Result} from "./engine";
import {waitForPreviousSensorCleanup} from "./optional-sensor-start";

export type RetainedPlaybackControls=Readonly<{pause():Promise<Result>;resume():Promise<Result>}>;
const ok=():Result=>({ok:true,value:undefined});
const unavailable=(message:string):Result=>({ok:false,code:"UNAVAILABLE",message});
type Phase="open"|"pausing"|"held"|"resuming"|"closed";

/** One producer, one packet lease, one explicitly confirmed retained pause.
 * Native/WAV calls keep their own real deadlines. Only a confirmed hold is
 * excluded from the outer render deadline. No packet is retried on uncertainty. */
export class RetainedPlaybackGate {
  private phase:Phase="open";
  private readonly closure=new AbortController();
  private phaseVersion=0;
  private setPhase(next:Phase){this.phase=next;this.phaseVersion++;}
  get stableState():Readonly<{phase:"open"|"held";version:number}>|null{
    return this.phase==="open"||this.phase==="held"?{phase:this.phase,version:this.phaseVersion}:null;
  }
  private busy=false;
  private accepting=true;
  private waiters=new Set<()=>void>();
  private heldAt:number|null=null;
  private heldTotal=0;
  private holdTimer:ReturnType<typeof setTimeout>|undefined;
  constructor(private readonly signal:AbortSignal,
    private readonly nativeHold:(held:boolean)=>Promise<Result>,
    private readonly suspendCapture:()=>Promise<void>,
    private readonly resumeCapture:()=>void,
    private readonly fatal:()=>void,
    private readonly now:()=>number=()=>performance.now()){
    if(signal.aborted)this.close();
    else signal.addEventListener("abort",this.close,{once:true});
  }
  get isOpen(){return this.phase==="open";}
  private canCommitPause(){return this.accepting&&this.phase==="pausing"&&!this.signal.aborted;}
  get pauseMilliseconds(){return this.heldTotal+(this.heldAt===null?0:Math.max(0,this.now()-this.heldAt));}
  private notify(){for(const wake of [...this.waiters])wake();}
  private change(signal?:AbortSignal,timeoutMs?:number):Promise<void>{
    if(this.signal.aborted||signal?.aborted||this.phase==="closed")
      return Promise.reject(Error("Музыкальный поток остановлен"));
    return new Promise<void>((resolve,reject)=>{
      let timer:ReturnType<typeof setTimeout>|undefined;
      const cleanup=()=>{
        this.waiters.delete(wake);
        this.signal.removeEventListener("abort",abort);
        signal?.removeEventListener("abort",abort);
        if(timer!==undefined)clearTimeout(timer);
      };
      const wake=()=>{cleanup();resolve();};
      const abort=()=>{cleanup();reject(Error("Музыкальный поток остановлен"));};
      this.waiters.add(wake);
      this.signal.addEventListener("abort",abort,{once:true});
      signal?.addEventListener("abort",abort,{once:true});
      if(timeoutMs!==undefined)timer=setTimeout(()=>{cleanup();reject(Error("PCM не освободил границу пакета"));},timeoutMs);
      if(this.signal.aborted||signal?.aborted)abort();
    });
  }
  async waitOpen(signal?:AbortSignal):Promise<void>{
    while(this.phase!=="open"){
      if(this.phase==="closed"||this.signal.aborted||signal?.aborted)throw Error("Музыкальный поток остановлен");
      await this.change(signal);
    }
    if(this.signal.aborted||signal?.aborted)throw Error("Музыкальный поток остановлен");
  }
  async enter(signal?:AbortSignal):Promise<()=>void>{
    for(;;){
      await this.waitOpen(signal);
      // A pause or caller-specific Stop can win after promise settlement.
      if(this.signal.aborted||signal?.aborted)throw Error("Музыкальный поток остановлен");
      if(this.phase!=="open")continue;
      if(!this.accepting)throw Error("Музыкальный поток завершён");
      if(this.busy){await this.change(signal);continue;}
      this.busy=true;
      let released=false;
      return ()=>{if(!released){released=true;this.busy=false;this.notify();}};
    }
  }
  /** Final drain owns the last packet boundary and cannot be paused halfway. */
  async finishProducing():Promise<void>{
    for(;;){
      await this.waitOpen();
      if(this.phase!=="open")continue;
      if(this.busy){await this.change();continue;}
      this.accepting=false;
      this.notify();
      return;
    }
  }
  private endHold(){
    if(this.holdTimer!==undefined)clearTimeout(this.holdTimer);
    this.holdTimer=undefined;
    if(this.heldAt!==null){this.heldTotal+=Math.max(0,this.now()-this.heldAt);this.heldAt=null;}
  }
  close=()=>{
    if(this.phase==="closed")return;
    this.endHold();this.setPhase("closed");this.accepting=false;
    this.closure.abort();
    this.signal.removeEventListener("abort",this.close);
    this.notify();
  };
  // A terminal Stop/expiry revokes an outstanding transition immediately.
  // Native/capture cleanup still owns its real operation and is not retried.
  // Late rejection is observed by Promise.race, never by a new owner.
  private async duringTransition<T>(operation:()=>Promise<T>):Promise<T>{
    const signal=this.closure.signal;
    if(signal.aborted)throw Error("Музыкальный поток остановлен");
    let detach=()=>{};
    const closed=new Promise<never>((_,reject)=>{
      const abort=()=>reject(Error("Музыкальный поток остановлен"));
      signal.addEventListener("abort",abort,{once:true});
      detach=()=>signal.removeEventListener("abort",abort);
      if(signal.aborted)abort();
    });
    try{
      return await Promise.race([Promise.resolve().then(()=>{
        if(signal.aborted)throw Error("Музыкальный поток остановлен");
        return operation();
      }),closed]);
    }finally{detach();}
  }
  private failed(error:unknown):Result{
    this.close();
    this.fatal();
    return {ok:false,code:"ERROR",message:error instanceof Error?error.message:"Ошибка сохранённой паузы"};
  }
  pause=async():Promise<Result>=>{
    if(!this.accepting||this.phase!=="open"||this.signal.aborted)
      return unavailable("Музыкальный поток не готов к паузе");
    this.setPhase("pausing");
    try{
      const deadline=this.now()+15000;
      // Privacy revocation must not wait for PCM/WAV or a vendor Hold.
      // Both operations have separate existing deadlines and one owner.
      const releaseSensors=this.duringTransition(()=>waitForPreviousSensorCleanup(this.suspendCapture,this.closure.signal));
      const holdAudio=async():Promise<Result>=>{
        while(this.busy){
          const remaining=deadline-this.now();
          if(remaining<=0)throw Error("PCM не освободил границу пакета");
          await this.change(undefined,remaining);
          if(this.signal.aborted)throw Error("Музыкальный поток остановлен");
        }
        if(!this.canCommitPause())return unavailable("Музыкальный поток остановлен");
        if(this.now()>=deadline)throw Error("PCM не освободил границу пакета");
        const result=await this.duringTransition(()=>{
          if(this.now()>=deadline)throw Error("PCM не освободил границу пакета");
          return this.nativeHold(true);
        });
        if(!this.canCommitPause())return unavailable("Музыкальный поток остановлен");
        if(!result.ok)throw Error(result.message);
        this.heldAt=this.now();
        // The Android writer enforces the same upper bound independently.
        this.holdTimer=setTimeout(()=>{this.close();this.fatal();},120000);
        return result;
      };
      // Attach both rejection handlers immediately. A failed sensor release
      // aborts the audio transition; a failed Hold revokes the sensor wait.
      const [released,result]=await Promise.all([releaseSensors,holdAudio()]);
      if(!released||!result.ok||!this.canCommitPause())return unavailable("Музыкальный поток остановлен");
      if(this.holdExpired())throw Error("Срок сохранённой паузы истёк");
      this.setPhase("held");
      return ok();
    }catch(error){return this.closure.signal.aborted?unavailable("Музыкальный поток остановлен"):this.failed(error);}
  };
  private holdExpired(){return this.heldAt===null||this.now()-this.heldAt>=120000;}
  resume=async():Promise<Result>=>{
    if(this.phase!=="held"||this.signal.aborted)return unavailable("Нет сохранённой паузы");
    this.setPhase("resuming");
    try{
      if(this.holdExpired())throw Error("Срок сохранённой паузы истёк");
      const result=await this.duringTransition(()=>{
        if(this.holdExpired())throw Error("Срок сохранённой паузы истёк");
        return this.nativeHold(false);
      });
      if(this.signal.aborted||!this.accepting)return unavailable("Музыкальный поток остановлен");
      if(!result.ok)throw Error(result.message);
      if(this.holdExpired())throw Error("Срок сохранённой паузы истёк");
      this.endHold();
      this.setPhase("open");
      this.notify();
      // Optional capture is not part of native playback admission. A
      // synchronous capture adapter failure must not tear down real audio.
      try{this.resumeCapture();}catch{/* continue without sensor evidence */}
      return ok();
    }catch(error){return this.closure.signal.aborted?unavailable("Музыкальный поток остановлен"):this.failed(error);}
  };
}
