import {describe,it,expect,vi} from "vitest";

// Mock only the Android bridge: verify ordering, not a fabricated audio model.
const driver=vi.hoisted(()=>({
  events: [] as string[],
  releaseStart: null as null|(()=>void),
  receipts: [] as Array<()=>void>,
  packetValues: [] as string[],
  holdPackets: false,
  hangStart: false,
  rejectStart:false,
  wrongStartToken:false,
  startTokens:[] as string[],
  cancelledStartTokens:[] as string[],
  hangCancelStart:false,
  hangStatus: false,
  releaseStatus: null as null|{serviceActive:boolean;writerActive:boolean;sessionId:number;readyForPcm:boolean;audible:boolean;startRequestId?:number},
  rejectPacket: false,
  plainPacketError: false,
  backpressure: false,
  startRequestId: 0,
  statusRequestOverride: null as number|null,
  stopListener: null as null|((event:{sessionId:number;startRequestId:number;reason?:unknown})=>void),
  deferStopListener:false,
  releaseStopListener:null as null|(()=>void),
  removeStopListenerCalls:0,
  held:false,
  holdReceiptStart:null as number|null,
  packetStarts:[] as number[],
  statusOverride:null as null|(()=>Promise<{serviceActive:boolean;writerActive:boolean;sessionId:number;readyForPcm:boolean;audible:boolean;drained?:boolean;acceptedFrames?:number;writtenFrames?:number;playedFrames?:number;retainedPause?:boolean;systemPauseRequested?:boolean;lastAudioError?:string}>),
}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({
    addListener:async(_event:string,listener:(event:{sessionId:number;startRequestId:number;reason?:unknown})=>void)=>{
      driver.stopListener=listener;
      const handle={remove:async()=>{driver.removeStopListenerCalls++;if(driver.stopListener===listener)driver.stopListener=null;}};
      if(driver.deferStopListener)await new Promise<void>(resolve=>{driver.releaseStopListener=resolve;});
      return handle;
    },
    start:({clientRequestId}:{clientRequestId:string})=>new Promise<{preparing:boolean;startRequestId:number;clientRequestId:string}>((resolve,reject)=>{
      driver.events.push("start");driver.startTokens.push(clientRequestId);
      if(driver.rejectStart){reject(Error("foreign service"));return;}
      const request=++driver.startRequestId;
      driver.releaseStart=()=>resolve({preparing:true,startRequestId:request,clientRequestId:driver.wrongStartToken?"0".repeat(32):clientRequestId});
      if(driver.hangStart)driver.releaseStart=null;
    }),
    cancelStart:async({clientRequestId}:{clientRequestId:string})=>{
      driver.cancelledStartTokens.push(clientRequestId);
      if(driver.hangCancelStart)return new Promise<never>(()=>{});
      return {requested:true};
    },
    status:()=>driver.statusOverride?driver.statusOverride():driver.hangStatus?new Promise<never>(()=>{}):
      Promise.resolve(driver.releaseStatus??{readyForPcm:true,serviceActive:true,audible:false,retainedPause:driver.held,sessionId:91,startRequestId:driver.statusRequestOverride??driver.startRequestId,lastAudioError:"",queuedChunks:0,acceptedFrames:0,writtenFrames:0,playedFrames:0,systemPauseRequested:false}),
    appendPcm:({base64,startRequestId}:{base64:string;startRequestId:number})=>{
      driver.packetValues.push(base64);driver.packetStarts.push(startRequestId);
      if(driver.plainPacketError)return Promise.reject({message:"AudioTrack: native write failed"});
      if(driver.rejectPacket)return Promise.reject(new Error("native write rejected"));
      if(driver.backpressure)return Promise.resolve({queued:false,backpressure:true});
      if(!driver.holdPackets)return Promise.resolve({queued:true});
      return new Promise<{queued:boolean}>(resolve=>{
        driver.receipts.push(()=>resolve({queued:true}));
      });
    },
    retainPause:async({sessionId,startRequestId}:{sessionId:number;startRequestId:number})=>{driver.held=true;driver.events.push("hold");return {sessionId,startRequestId:driver.holdReceiptStart??startRequestId,held:true};},
    resumeRetained:async({sessionId,startRequestId}:{sessionId:number;startRequestId:number})=>{driver.held=false;driver.events.push("resume");return {sessionId,startRequestId:driver.holdReceiptStart??startRequestId,held:false};},
    stop:async()=>{driver.held=false;driver.events.push("stop");return {requested:true};},
    retryRelease:async({sessionId,startRequestId}:{sessionId:number;startRequestId:number})=>{
      driver.events.push(`retry:${sessionId}`);
      if(driver.releaseStatus?.startRequestId!==startRequestId)return {sessionId,startRequestId,requested:false};
      driver.releaseStatus={serviceActive:false,writerActive:false,sessionId:0,readyForPcm:false,audible:false};
      return {sessionId,startRequestId,requested:true};
    },
    pause:async()=>{driver.events.push("pause");return {audible:false};},
  }),
}));
import {requestNativeAudioSink,stopNativeAudioSink,pauseNativeAudioSink,appendRealPcm,observeNativeAudioStop,confirmNativeAudioReleased,setNativeRetainedPause,authorizedNativeAudioSessionId,recoverNativeAudioRelease,drainNativeAudioSink} from "../lib/sw/native-pcm";

// The real bridge serializes lifecycle calls across multiple microtasks.
// Wait until the native mock actually receives START, not a fixed one-tick guess.
async function waitForNativeStart(count:number):Promise<void>{
  for(let tick=0;tick<80 && driver.events.filter(x=>x==="start").length<count;tick++){
    await Promise.resolve();
  }
  expect(driver.events.filter(x=>x==="start").length).toBe(count);
}

describe("Android real PCM lifecycle ordering",()=>{
  it("retains the authorized session on explicit pause and resumes without another START",async()=>{
    driver.events.length=0;driver.packetValues.length=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    try{
      const id=authorizedNativeAudioSessionId();
      expect(await setNativeRetainedPause(true)).toMatchObject({ok:true});
      expect(authorizedNativeAudioSessionId()).toBe(id);
      expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:false});
      expect(driver.packetValues).toHaveLength(0);
      expect(await setNativeRetainedPause(false)).toMatchObject({ok:true});
      expect(authorizedNativeAudioSessionId()).toBe(id);
      expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:true});
      expect(driver.events).toEqual(["start","hold","resume"]);
    }finally{await stopNativeAudioSink();}
  });
  it("rejects a retained hold receipt from a different Android START with the same session ID",async()=>{
    driver.events.length=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    try{
      driver.statusRequestOverride=driver.startRequestId+1;
      expect(await setNativeRetainedPause(true)).toMatchObject({ok:false,code:"ERROR"});
      expect(authorizedNativeAudioSessionId()).toBeNull();
      expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:false});
    }finally{driver.statusRequestOverride=null;await stopNativeAudioSink();}
  });
  it("requires the Android service and hardware writer both to release ownership",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.releaseStatus={serviceActive:false,writerActive:true,sessionId:0,readyForPcm:false,audible:false};
      const pending=confirmNativeAudioReleased();
      await vi.advanceTimersByTimeAsync(200);
      driver.releaseStatus={...driver.releaseStatus,writerActive:false};
      await vi.advanceTimersByTimeAsync(200);
      expect(await pending).toMatchObject({ok:true});
      driver.releaseStatus={...driver.releaseStatus,serviceActive:true};
      const blocked=confirmNativeAudioReleased();
      await vi.advanceTimersByTimeAsync(4200);
      expect(await blocked).toMatchObject({ok:false,code:"TIMEOUT"});
    }finally{driver.releaseStatus=null;vi.useRealTimers();}
  });
  it("cancels vacancy polling before accepting a late empty service receipt",async()=>{
    let current=true;
    let complete!:()=>void;
    driver.statusOverride=()=>new Promise(resolve=>{
      complete=()=>resolve({serviceActive:false,writerActive:false,sessionId:0,readyForPcm:false,audible:false});
    });
    try{
      const checking=confirmNativeAudioReleased(()=>current);
      for(let tick=0;tick<20&&!complete;tick++)await Promise.resolve();
      expect(complete).toBeTypeOf("function");
      current=false;complete();
      expect(await checking).toMatchObject({ok:false,code:"UNAVAILABLE"});
    }finally{driver.statusOverride=null;}
  });
  it("rejects a final drain receipt belonging to an older start with the same session number",async()=>{
    driver.events.length=0;
    try{
      const first=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
      expect((await first).ok).toBe(true);
      let complete!:()=>void;
      driver.statusOverride=()=>new Promise(resolve=>{
        complete=()=>resolve({serviceActive:true,writerActive:true,sessionId:91,readyForPcm:true,audible:false,drained:true,
          acceptedFrames:100,writtenFrames:100,playedFrames:100,retainedPause:false,systemPauseRequested:false,lastAudioError:""});
      });
      const draining=drainNativeAudioSink(100,()=>false);
      for(let tick=0;tick<20&&!complete;tick++)await Promise.resolve();
      expect(complete).toBeTypeOf("function");
      driver.statusOverride=null;
      await stopNativeAudioSink();
      const next=requestNativeAudioSink();await waitForNativeStart(2);driver.releaseStart?.();
      expect((await next).ok).toBe(true);
      complete();
      expect(await draining).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(authorizedNativeAudioSessionId()).toBe(91);
    }finally{driver.statusOverride=null;await stopNativeAudioSink();}
  });
  it("recovers only the recorded abandoned session and never issues global STOP",async()=>{
    await stopNativeAudioSink();
    driver.events.length=0;
    try{
      driver.releaseStatus={serviceActive:true,writerActive:true,sessionId:91,startRequestId:77,readyForPcm:true,audible:false};
      expect(await recoverNativeAudioRelease(91,77)).toMatchObject({ok:true});
      expect(driver.events).toEqual(["retry:91"]);
    }finally{driver.releaseStatus=null;}
  });
  it("never retries release of a different START even when the numeric session matches",async()=>{
    await stopNativeAudioSink();driver.events.length=0;
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.releaseStatus={serviceActive:true,writerActive:true,sessionId:91,startRequestId:78,readyForPcm:true,audible:false};
      const pending=recoverNativeAudioRelease(91,77);
      await vi.advanceTimersByTimeAsync(4500);
      expect(await pending).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(driver.events).toEqual([]);
      const unidentified=recoverNativeAudioRelease(91,null);
      await vi.advanceTimersByTimeAsync(4500);
      expect(await unidentified).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(driver.events).toEqual([]);
    }finally{driver.releaseStatus=null;vi.useRealTimers();}
  });
  it("does not stop an unfamiliar session or retry release after cancellation",async()=>{
    await stopNativeAudioSink();driver.events.length=0;
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.releaseStatus={serviceActive:true,writerActive:true,sessionId:92,readyForPcm:true,audible:true};
      const pending=recoverNativeAudioRelease(91,77);
      await vi.advanceTimersByTimeAsync(4500);
      expect(await pending).toMatchObject({ok:false,code:"TIMEOUT"});
      const abort=new AbortController();abort.abort();
      expect(await recoverNativeAudioRelease(92,77,abort.signal)).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(driver.events).toEqual([]);
    }finally{driver.releaseStatus=null;vi.useRealTimers();}
  });
  it("keeps PCM and Stop independent of a delayed native event registration",async()=>{
    driver.events.length=0;driver.deferStopListener=true;driver.removeStopListenerCalls=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    const stopped=vi.fn();
    const remove=observeNativeAudioStop(stopped);
    try{
      expect(typeof remove).toBe("function");
      const stale=driver.stopListener;
      expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:true});
      remove();remove();
      stale?.({sessionId:91,startRequestId:driver.startRequestId});
      expect(stopped).not.toHaveBeenCalled();
      await stopNativeAudioSink();
      expect(driver.events).toContain("stop");
      driver.releaseStopListener?.();
      for(let i=0;i<12;i++)await Promise.resolve();
      expect(driver.removeStopListenerCalls).toBe(1);
      expect(driver.stopListener).toBeNull();
    }finally{remove();driver.releaseStopListener?.();driver.deferStopListener=false;await stopNativeAudioSink();}
  });
  it("revokes the producer on its own native stop event, not stale or repeated events",async()=>{
    driver.events.length=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    const stopped=vi.fn();
    const remove=observeNativeAudioStop(stopped);
    await Promise.resolve();
    try{
      driver.stopListener?.({sessionId:90,startRequestId:driver.startRequestId});
      expect(stopped).not.toHaveBeenCalled();
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
      driver.stopListener?.({sessionId:91,startRequestId:driver.startRequestId});
      driver.stopListener?.({sessionId:91,startRequestId:driver.startRequestId});
      expect(stopped).toHaveBeenCalledTimes(1);
      expect(stopped).toHaveBeenCalledWith(91,"Android остановил аудиовыход");
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
    }finally{await remove();await stopNativeAudioSink();}
    expect(driver.stopListener).toBeNull();
  });
  it("revokes the current session when native PCM rejects a write",async()=>{
    driver.events.length=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    driver.rejectPacket=true;
    try{
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
      for(let i=0;i<10;i++)await Promise.resolve();
      expect(driver.events).toContain("stop");
    }finally{driver.rejectPacket=false;await stopNativeAudioSink();}
  });
  it("stops rather than leaving an active session after exhausted backpressure",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.events.length=0;driver.packetValues.length=0;
      const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
      expect((await start).ok).toBe(true);
      driver.backpressure=true;
      const writing=appendRealPcm(new Uint8Array(4));
      await vi.advanceTimersByTimeAsync(8999);
      expect(authorizedNativeAudioSessionId()).toBe(91);
      expect(driver.events).not.toContain("stop");
      await vi.advanceTimersByTimeAsync(1);
      expect(await writing).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(driver.packetValues).toHaveLength(90);
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
      expect(driver.events).toContain("stop");
    }finally{driver.backpressure=false;await stopNativeAudioSink();vi.useRealTimers();}
  });
  it("rejects a late positive PCM receipt even before its timer callback",async()=>{
    driver.events.length=0;driver.receipts.length=0;driver.holdPackets=true;
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    try{
      const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
      expect((await start).ok).toBe(true);
      const writing=appendRealPcm(new Uint8Array(4));
      for(let tick=0;tick<20&&!driver.receipts.length;tick++)await Promise.resolve();
      expect(driver.receipts).toHaveLength(1);
      now=3001;
      driver.receipts.shift()?.();
      expect(await writing).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(authorizedNativeAudioSessionId()).toBeNull();
    }finally{clock.mockRestore();driver.holdPackets=false;await stopNativeAudioSink();}
  });
  it("does not admit an old packet acknowledgement when a new START reuses the session number",async()=>{
    driver.events.length=0;driver.receipts.length=0;driver.holdPackets=true;
    try{
      const first=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
      expect((await first).ok).toBe(true);
      const old=appendRealPcm(new Uint8Array(4));
      for(let tick=0;tick<20&&!driver.receipts.length;tick++)await Promise.resolve();
      expect(driver.receipts).toHaveLength(1);
      await stopNativeAudioSink();
      const second=requestNativeAudioSink();await waitForNativeStart(2);driver.releaseStart?.();
      expect((await second).ok).toBe(true);
      driver.receipts.shift()?.();
      expect(await old).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(authorizedNativeAudioSessionId()).toBe(91);
      driver.holdPackets=false;
      expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:true});
      expect(driver.events).toEqual(["start","stop","start"]);
    }finally{driver.holdPackets=false;await stopNativeAudioSink();}
  });
  it("STOP is not trapped behind an unresponsive Android start callback",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.events.length=0;
      driver.hangStart=true;
      const starting=requestNativeAudioSink();
      for(let i=0;i<6;i++)await Promise.resolve();
      const stopping=stopNativeAudioSink();
      await vi.advanceTimersByTimeAsync(4000);
      expect((await starting).ok).toBe(false);
      await stopping;
      expect(driver.events).toContain("stop");
    }finally{driver.hangStart=false;vi.useRealTimers();}
  });
  it("STOP also recovers from a never-resolved status callback",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.events.length=0;
      driver.hangStatus=true;
      const starting=requestNativeAudioSink();
      for(let i=0;i<6;i++)await Promise.resolve();
      driver.releaseStart?.();
      for(let i=0;i<6;i++)await Promise.resolve();
      const stopping=stopNativeAudioSink();
      await vi.advanceTimersByTimeAsync(2500);
      expect((await starting).ok).toBe(false);
      await stopping;
      expect(driver.events).toContain("stop");
    }finally{driver.hangStatus=false;vi.useRealTimers();}
  });
  it("holds concurrent genuine PCM packets in order, copying each payload",async()=>{
    driver.events.length=0;driver.packetValues.length=0;
    driver.receipts.length=0;driver.holdPackets=true;
    const start=requestNativeAudioSink();
    await waitForNativeStart(1);
    driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    const firstBytes=new Uint8Array([1,0,1,0]);
    const first=appendRealPcm(firstBytes);
    firstBytes[0]=9;
    const second=appendRealPcm(new Uint8Array([2,0,2,0]));
    await Promise.resolve();await Promise.resolve();
    expect(driver.packetValues).toHaveLength(1);
    driver.receipts.shift()?.();
    expect((await first).ok).toBe(true);
    // Drain the second native packet only after the first acknowledgement.
    for(let tick=0;tick<8 && driver.receipts.length===0;tick++) await Promise.resolve();
    expect(driver.packetValues).toHaveLength(2);
    driver.receipts.shift()?.();
    expect((await second).ok).toBe(true);
    expect(driver.packetValues[0]).not.toBe(driver.packetValues[1]);
    driver.holdPackets=false;
    await stopNativeAudioSink();
  });
  it("refuses excessive concurrent PCM without allocating an unbounded queue",async()=>{
    driver.events.length=0;
    driver.packetValues.length=0;driver.receipts.length=0;driver.holdPackets=true;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    const tasks=Array.from({length:8},()=>appendRealPcm(new Uint8Array(4)));
    const ninth=await appendRealPcm(new Uint8Array(4));
    expect(ninth.ok).toBe(false);
    for(let i=0;i<8;i++){
      for(let tick=0;tick<12 && driver.receipts.length===0;tick++)await Promise.resolve();
      driver.receipts.shift()?.();
    }
    expect((await Promise.all(tasks)).every(x=>x.ok)).toBe(true);
    driver.holdPackets=false;await stopNativeAudioSink();
  });
  it("never accepts a ready service from a previous Android start request",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.events.length=0;
      driver.statusRequestOverride=driver.startRequestId;
      const starting=requestNativeAudioSink();
      await waitForNativeStart(1);
      driver.releaseStart?.();
      await vi.advanceTimersByTimeAsync(5000);
      expect((await starting).ok).toBe(false);
      expect(driver.events).not.toContain("stop");
      expect(driver.cancelledStartTokens.at(-1)).toBe(driver.startTokens.at(-1));
      expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
    }finally{driver.statusRequestOverride=null;await stopNativeAudioSink();vi.useRealTimers();}
  });
  it("does not dispatch START when Stop wins the native dispatch microtask",async()=>{
    await stopNativeAudioSink();driver.events.length=0;
    const controller=new AbortController();
    const starting=requestNativeAudioSink(controller.signal);
    await Promise.resolve();
    controller.abort();
    expect(await starting).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.events).not.toContain("start");
    await stopNativeAudioSink();
    expect(authorizedNativeAudioSessionId()).toBeNull();
  });
  it("does not dispatch a retained Hold after Stop revokes the queued command",async()=>{
    await stopNativeAudioSink();driver.events.length=0;
    const starting=requestNativeAudioSink();
    await waitForNativeStart(1);driver.releaseStart?.();
    expect(await starting).toMatchObject({ok:true});
    const holding=setNativeRetainedPause(true);
    await Promise.resolve();
    const stopping=stopNativeAudioSink();
    expect(await holding).toMatchObject({ok:false,code:"UNAVAILABLE"});
    await stopping;
    expect(driver.events).not.toContain("hold");
    expect(authorizedNativeAudioSessionId()).toBeNull();
  });
  it("aborts an in-flight START without authorizing late PCM",async()=>{
    driver.events.length=0;
    const controller=new AbortController();
    const starting=requestNativeAudioSink(controller.signal);
    await waitForNativeStart(1);
    controller.abort();
    driver.releaseStart?.();
    expect((await starting).ok).toBe(false);
    await stopNativeAudioSink();
    expect(driver.events).toContain("stop");
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
  });
  it("retains an unanswered cancellation token until exact vacancy, without a global STOP",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      driver.events.length=0;driver.hangStart=true;driver.hangCancelStart=true;
      const before=driver.cancelledStartTokens.length;
      const starting=requestNativeAudioSink();
      await waitForNativeStart(1);
      await vi.advanceTimersByTimeAsync(7100);
      expect(await starting).toMatchObject({ok:false,code:"TIMEOUT"});
      const token=driver.startTokens.at(-1);
      expect(driver.cancelledStartTokens.slice(before)).toEqual([token]);
      expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"UNAVAILABLE"});
      driver.hangStart=false;
      driver.releaseStatus={serviceActive:false,writerActive:false,sessionId:0,readyForPcm:false,audible:false};
      const unanswered=confirmNativeAudioReleased();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await unanswered).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"UNAVAILABLE"});
      driver.hangCancelStart=false;
      driver.releaseStatus={serviceActive:true,writerActive:true,sessionId:91,startRequestId:driver.startRequestId,readyForPcm:true,audible:false};
      const blocked=confirmNativeAudioReleased();
      await vi.advanceTimersByTimeAsync(4100);
      expect(await blocked).toMatchObject({ok:false,code:"TIMEOUT"});
      expect(driver.cancelledStartTokens.slice(before)).toEqual([token,token,token]);
      expect(driver.events).toEqual(["start"]);
      driver.releaseStatus={serviceActive:false,writerActive:false,sessionId:0,readyForPcm:false,audible:false};
      expect(await confirmNativeAudioReleased()).toMatchObject({ok:true});
      expect(driver.cancelledStartTokens.slice(before)).toEqual([token,token,token,token]);
      driver.releaseStatus=null;
      const next=requestNativeAudioSink();await waitForNativeStart(2);driver.releaseStart?.();
      expect(await next).toMatchObject({ok:true});
    }finally{
      driver.hangStart=false;driver.hangCancelStart=false;driver.releaseStatus=null;
      await stopNativeAudioSink();vi.useRealTimers();
    }
  });
  it("cancels the acknowledged startup token while the first status read is pending",async()=>{
    driver.events.length=0;
    const before=driver.cancelledStartTokens.length;
    const controller=new AbortController();
    let complete!:()=>void;
    driver.statusOverride=()=>new Promise(resolve=>{
      complete=()=>resolve({serviceActive:true,writerActive:false,sessionId:91,readyForPcm:true,audible:false});
    });
    try{
      const starting=requestNativeAudioSink(controller.signal);
      await waitForNativeStart(1);driver.releaseStart?.();
      for(let i=0;i<30&&!complete;i++)await Promise.resolve();
      expect(complete).toBeTypeOf("function");
      controller.abort();
      for(let i=0;i<10;i++)await Promise.resolve();
      expect(driver.cancelledStartTokens.slice(before)).toEqual([driver.startTokens.at(-1)]);
      expect(driver.events).not.toContain("stop");
      complete();expect(await starting).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(driver.cancelledStartTokens.length).toBe(before+1);
      expect(authorizedNativeAudioSessionId()).toBeNull();
    }finally{complete?.();driver.statusOverride=null;await stopNativeAudioSink();}
  });
  it("revokes PCM immediately when the signal aborts after successful START",async()=>{
    driver.events.length=0;
    const controller=new AbortController();
    const starting=requestNativeAudioSink(controller.signal);
    await waitForNativeStart(1);driver.releaseStart?.();
    expect((await starting).ok).toBe(true);
    controller.abort();
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
    for(let i=0;i<20&&!driver.events.includes("stop");i++)await Promise.resolve();
    expect(driver.events).toContain("stop");
    await stopNativeAudioSink();
  });
  it("releases an old signal on explicit STOP before the next request",async()=>{
    driver.events.length=0;
    const controller=new AbortController();
    const first=requestNativeAudioSink(controller.signal);
    await waitForNativeStart(1);driver.releaseStart?.();
    expect((await first).ok).toBe(true);
    await stopNativeAudioSink();
    const next=requestNativeAudioSink();
    await waitForNativeStart(2);driver.releaseStart?.();
    expect((await next).ok).toBe(true);
    controller.abort();
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
    expect(driver.events).toEqual(["start","stop","start"]);
    await stopNativeAudioSink();
  });
  it("refuses a second START without losing the current owner's cancellation",async()=>{
    driver.events.length=0;
    const controller=new AbortController();
    const first=requestNativeAudioSink(controller.signal);
    await waitForNativeStart(1);driver.releaseStart?.();
    expect((await first).ok).toBe(true);
    expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
    expect(driver.events).toEqual(["start"]);
    controller.abort();
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
    await stopNativeAudioSink();
  });
  it("a late START cannot resurrect audio after STOP",async()=>{
    driver.events.length=0;
    const starting=requestNativeAudioSink();
    await waitForNativeStart(1);
    expect(driver.events).toEqual(["start"]);
    const stopping=stopNativeAudioSink();
    expect(driver.events).toEqual(["start"]);
    driver.releaseStart?.();
    const result=await starting;
    expect(result.ok).toBe(false);
    await stopping;
    expect(driver.events).toEqual(["start","stop"]);
  });
  it("a late START cannot overtake PAUSE or a new START",async()=>{
    driver.events.length=0;
    const starting=requestNativeAudioSink();
    await waitForNativeStart(1);
    const paused=pauseNativeAudioSink();
    const next=requestNativeAudioSink();
    driver.releaseStart?.();
    expect((await starting).ok).toBe(false);
    await paused;
    // The second START happens strictly after native PAUSE.
    await waitForNativeStart(2);
    expect(driver.events).toEqual(["start","pause","start"]);
    driver.releaseStart?.();
    expect((await next).ok).toBe(true);
    await stopNativeAudioSink();
    expect(driver.events.at(-1)).toBe("stop");
  });
});

it("ignores delayed native termination from a different START with the same session ID",async()=>{
  driver.events.length=0;
  const first=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();expect((await first).ok).toBe(true);
  const oldStart=driver.startRequestId;await stopNativeAudioSink();
  const second=requestNativeAudioSink();await waitForNativeStart(2);driver.releaseStart?.();expect((await second).ok).toBe(true);
  const stopped=vi.fn(),remove=await observeNativeAudioStop(stopped);
  try{
    driver.stopListener?.({sessionId:91,startRequestId:oldStart});
    expect(stopped).not.toHaveBeenCalled();
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
    expect(driver.packetStarts.at(-1)).toBe(driver.startRequestId);
    driver.stopListener?.({sessionId:91,startRequestId:driver.startRequestId});
    expect(stopped).toHaveBeenCalledTimes(1);
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(false);
  }finally{await remove();await stopNativeAudioSink();}
});
it("rejects a retained command receipt with the wrong START despite matching status",async()=>{
  driver.events.length=0;driver.held=false;
  const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();expect((await start).ok).toBe(true);
  try{
    driver.holdReceiptStart=driver.startRequestId+1;
    expect((await setNativeRetainedPause(true)).ok).toBe(false);
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{driver.holdReceiptStart=null;await stopNativeAudioSink();}
});

it("does not globally stop an unfamiliar native service when START is refused",async()=>{
  await stopNativeAudioSink();driver.events.length=0;driver.rejectStart=true;
  try{
    expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"ERROR"});
    expect(driver.events).toEqual(["start"]);
    expect(driver.cancelledStartTokens.at(-1)).toBe(driver.startTokens.at(-1));
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{driver.rejectStart=false;await stopNativeAudioSink();}
});
it("rejects a START receipt belonging to a different client token",async()=>{
  await stopNativeAudioSink();driver.events.length=0;driver.wrongStartToken=true;
  try{
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect(await start).toMatchObject({ok:false,code:"ERROR"});
    expect(driver.events).toEqual(["start"]);
    expect(driver.cancelledStartTokens.at(-1)).toBe(driver.startTokens.at(-1));
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{driver.wrongStartToken=false;await stopNativeAudioSink();}
});
it("cancels only the dispatched token on Stop during an unconfirmed START",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  const owner=new AbortController();
  try{
    const start=requestNativeAudioSink(owner.signal);await waitForNativeStart(1);
    const token=driver.startTokens.at(-1);
    owner.abort();driver.releaseStart?.();
    expect(await start).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.events).toEqual(["start"]);
    expect(driver.cancelledStartTokens.at(-1)).toBe(token);
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{await stopNativeAudioSink();}
});

it("rejects a duplicate Play while the original native START is pending",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  const owner=new AbortController();
  try{
    const first=requestNativeAudioSink(owner.signal);await waitForNativeStart(1);
    expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.events).toEqual(["start"]);
    driver.releaseStart?.();expect(await first).toMatchObject({ok:true});
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
    owner.abort();expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{driver.releaseStart?.();await stopNativeAudioSink();}
});
it("releases the pending Play guard after a failed startup so an explicit retry can run",async()=>{
  await stopNativeAudioSink();driver.events.length=0;driver.rejectStart=true;
  try{
    expect(await requestNativeAudioSink()).toMatchObject({ok:false,code:"ERROR"});
    driver.rejectStart=false;
    const next=requestNativeAudioSink();await waitForNativeStart(2);driver.releaseStart?.();
    expect(await next).toMatchObject({ok:true});
    expect((await appendRealPcm(new Uint8Array(4))).ok).toBe(true);
  }finally{driver.rejectStart=false;driver.releaseStart?.();await stopNativeAudioSink();}
});


it("does not send a PCM packet when its admission callback synchronously stops the session",async()=>{
  driver.events.length=0;driver.packetValues.length=0;
  const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
  expect((await start).ok).toBe(true);
  let stopping:Promise<void>|undefined;
  try{
    const result=await appendRealPcm(new Uint8Array(4),()=>{
      stopping=stopNativeAudioSink();return true;
    });
    expect(result).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.packetValues).toHaveLength(0);
    await stopping;
  }finally{await stopNativeAudioSink();}
});
it("includes time spent waiting behind older PCM packets in the original deadline",async()=>{
  driver.events.length=0;driver.packetValues.length=0;driver.receipts.length=0;driver.holdPackets=true;
  let now=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  try{
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    const packets=Array.from({length:5},()=>appendRealPcm(new Uint8Array(4)));
    for(let index=0;index<3;index++){
      for(let tick=0;tick<40&&!driver.receipts.length;tick++)await Promise.resolve();
      expect(driver.receipts).toHaveLength(1);
      now=(index+1)*2500;
      driver.receipts.shift()?.();
      expect(await packets[index]).toMatchObject({ok:true});
    }
    for(let tick=0;tick<40&&!driver.receipts.length;tick++)await Promise.resolve();
    expect(driver.receipts).toHaveLength(1);
    now=9001;driver.receipts.shift()?.();
    expect(await packets[3]).toMatchObject({ok:false,code:"TIMEOUT"});
    expect(await packets[4]).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.packetValues).toHaveLength(4);
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{clock.mockRestore();driver.holdPackets=false;driver.receipts.length=0;await stopNativeAudioSink();}
});

it("revokes first-packet admission in the native START dispatch without acquiring or cancelling a foreign service",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  const cancelledBefore=driver.cancelledStartTokens.length;
  let allowed=true;
  try{
    const start=requestNativeAudioSink(undefined,()=>allowed);
    allowed=false;
    expect(await start).toMatchObject({ok:false,code:"ERROR",preferencesRevoked:true});
    expect(driver.events).toEqual([]);
    expect(driver.cancelledStartTokens).toHaveLength(cancelledBefore);
    expect(authorizedNativeAudioSessionId()).toBeNull();
    const next=requestNativeAudioSink();
    await waitForNativeStart(1);driver.releaseStart?.();
    expect(await next).toMatchObject({ok:true});
  }finally{driver.releaseStart?.();await stopNativeAudioSink();}
});

it("does not dispatch START when first-packet admission synchronously stops its owner",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  let stopping:Promise<void>|undefined;
  try{
    const result=await requestNativeAudioSink(undefined,()=>{
      stopping=stopNativeAudioSink();return true;
    });
    expect(result).toMatchObject({ok:false,code:"UNAVAILABLE"});
    await stopping;
    expect(driver.events).toEqual(["stop"]);
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{await stopNativeAudioSink();}
});

it("does not recover an abandoned audio owner while a new START reservation is pending",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  try{
    driver.releaseStatus={serviceActive:true,writerActive:true,sessionId:91,startRequestId:77,readyForPcm:true,audible:false};
    const starting=requestNativeAudioSink();
    await waitForNativeStart(1);
    expect(await recoverNativeAudioRelease(91,77)).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.events).toEqual(["start"]);
    driver.releaseStatus=null;
    driver.releaseStart?.();
    expect(await starting).toMatchObject({ok:true});
  }finally{driver.releaseStatus=null;driver.releaseStart?.();await stopNativeAudioSink();}
});


it("shares concurrent Stop requests without allowing an older receipt to revoke a new Play",async()=>{
  await stopNativeAudioSink();driver.events.length=0;
  const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
  expect((await start).ok).toBe(true);
  const first=stopNativeAudioSink(),duplicate=stopNativeAudioSink();
  expect(duplicate).toBe(first);
  const next=requestNativeAudioSink();
  await waitForNativeStart(2);driver.releaseStart?.();
  expect(await next).toMatchObject({ok:true});
  await Promise.all([first,duplicate]);
  expect(driver.events).toEqual(["start","stop","start"]);
  expect(authorizedNativeAudioSessionId()).toBe(91);
  await stopNativeAudioSink();
  expect(driver.events).toEqual(["start","stop","start","stop"]);
});


it("recovers explicit queue backpressure beyond the former 2.4s cutoff without restarting audio",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","performance"]});
  try{
    driver.events.length=0;driver.packetValues.length=0;
    const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
    expect((await start).ok).toBe(true);
    driver.backpressure=true;
    const writing=appendRealPcm(new Uint8Array(4));
    await vi.advanceTimersByTimeAsync(3100);
    expect(driver.events).not.toContain("stop");
    driver.backpressure=false;
    await vi.advanceTimersByTimeAsync(100);
    expect(await writing).toEqual({ok:true,value:"queued"});
    expect(authorizedNativeAudioSessionId()).toBe(91);
    expect(driver.events).toEqual(["start"]);
  }finally{driver.backpressure=false;await stopNativeAudioSink();vi.useRealTimers();}
});

it("preserves the exact native AudioTrack failure from a matching stop event",async()=>{
  driver.events.length=0;
  const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
  expect((await start).ok).toBe(true);
  const stopped=vi.fn(),remove=observeNativeAudioStop(stopped);
  await Promise.resolve();
  try{
    driver.stopListener?.({sessionId:91,startRequestId:driver.startRequestId+1,reason:"stale error"});
    expect(stopped).not.toHaveBeenCalled();
    driver.stopListener?.({sessionId:91,startRequestId:driver.startRequestId,reason:"AudioTrack не инициализирован"});
    expect(stopped).toHaveBeenCalledExactlyOnceWith(91,"AudioTrack не инициализирован");
    expect(authorizedNativeAudioSessionId()).toBeNull();
  }finally{remove();await stopNativeAudioSink();}
});


it("preserves a plain Capacitor rejection instead of [object Object] and revokes the exact sink",async()=>{
  driver.events.length=0;
  const start=requestNativeAudioSink();await waitForNativeStart(1);driver.releaseStart?.();
  expect((await start).ok).toBe(true);
  driver.plainPacketError=true;
  try{
    expect(await appendRealPcm(new Uint8Array(4))).toEqual({ok:false,code:"ERROR",message:"AudioTrack: native write failed"});
    expect(authorizedNativeAudioSessionId()).toBeNull();
    expect(await appendRealPcm(new Uint8Array(4))).toMatchObject({ok:false});
  }finally{driver.plainPacketError=false;await stopNativeAudioSink();}
});
