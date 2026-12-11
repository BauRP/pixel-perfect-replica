import {describe,it,expect,vi} from "vitest";
import {renderVerifiedMidiToPcm,renderContinuousVerifiedMidiToPcm} from "../lib/sw/verified-midi-pcm-bridge";
import {revokedPcm} from "../lib/sw/pcm-admission";
import {RetainedPlaybackGate} from "../lib/sw/retained-playback-gate";
const valid=()=>({durationUs:60_000_000,notes:[
  {track:0,channel:0,program:0,pitch:64,velocity:95,startUs:0,endUs:60_000_000},
]});
describe("genuine licensed MIDI synthesizer bridge (no fake production audio)",()=>{
  it("never starts rendering or buffering if genuine renderer is unavailable",async()=>{
    const render=vi.fn();
    const submit=vi.fn();
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>false,render,
    },{submit});
    expect(result.ok).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it("releases revoked synthesis before sending its first packet",async()=>{
    let current=true;
    const render=vi.fn();
    const submit=vi.fn();
    const endScore=vi.fn(async()=>{});
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,beginScore:async()=>{current=false;},endScore,render,
    },{submit},{isCurrent:()=>current});
    expect(result).toMatchObject({ok:false,code:"ERROR"});
    expect(render).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(endScore).toHaveBeenCalledTimes(1);
  });
  it("cancels obsolete in-flight preparation promptly but waits for exact cleanup before replacement",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","performance"]});
    let current=true,finishNative!:()=>void,finishCleanup!:()=>void,settled=false;
    const native=new Promise<void>(resolve=>{finishNative=resolve;});
    const cleanup=new Promise<void>(resolve=>{finishCleanup=resolve;});
    const beginScore=vi.fn(()=>native),endScore=vi.fn(()=>cleanup),render=vi.fn(),submit=vi.fn();
    try{
      const pending=renderVerifiedMidiToPcm(valid(),{
        ready:async()=>true,beginScore,endScore,render,
      },{submit},{isCurrent:()=>current}).then(result=>{settled=true;return result;});
      await vi.advanceTimersByTimeAsync(0);
      expect(beginScore).toHaveBeenCalledTimes(1);
      current=false;
      await vi.advanceTimersByTimeAsync(100);
      expect(endScore).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);
      expect(render).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
      finishNative();finishCleanup();
      expect(await pending).toEqual(revokedPcm());
      expect(render).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
    }finally{finishNative();finishCleanup();vi.useRealTimers();}
  });
  it("does not replace a revoked pending render if exact cleanup fails",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","performance"]});
    let current=true,finishNative!:()=>void;
    const native=new Promise<void>(resolve=>{finishNative=resolve;});
    const submit=vi.fn(),render=vi.fn(),endScore=vi.fn(async()=>{throw Error("cleanup failed");});
    try{
      const pending=renderVerifiedMidiToPcm(valid(),{ready:async()=>true,beginScore:()=>native,endScore,render},
        {submit},{isCurrent:()=>current});
      await vi.advanceTimersByTimeAsync(0);current=false;
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toEqual({ok:false,code:"ERROR",message:"cleanup failed"});
      expect(endScore).toHaveBeenCalledTimes(1);expect(render).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
    }finally{finishNative();vi.useRealTimers();}
  });
  it("keeps Stop authoritative if preferences change during native preparation",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","performance"]});
    let current=true,stopped=false,finishNative!:()=>void;
    const native=new Promise<void>(resolve=>{finishNative=resolve;});
    const endScore=vi.fn(async()=>{}),render=vi.fn(),submit=vi.fn();
    try{
      const pending=renderVerifiedMidiToPcm(valid(),{ready:async()=>true,beginScore:()=>native,endScore,render},
        {submit},{isCurrent:()=>current,isCancelled:()=>stopped});
      await vi.advanceTimersByTimeAsync(0);current=false;stopped=true;
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(endScore).toHaveBeenCalledTimes(1);expect(submit).not.toHaveBeenCalled();
    }finally{finishNative();vi.useRealTimers();}
  });
  it("rejects revocation during the first native PCM read",async()=>{
    let current=true;
    const submit=vi.fn();
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>{current=false;return new Uint8Array(x.frameCount*4);},
    },{submit},{isCurrent:()=>current});
    expect(result).toMatchObject({ok:false,code:"ERROR"});
    expect(submit).not.toHaveBeenCalled();
  });
  it("passes the first packet admission to asynchronous sink setup",async()=>{
    let current=true;
    const actualSubmit=vi.fn();
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async(bytes,admit)=>{
      await Promise.resolve();current=false;
      if(admit&&!admit())return {ok:false,code:"ERROR",message:"revoked"};
      actualSubmit(bytes);return {ok:true,value:bytes.length};
    }},{isCurrent:()=>current});
    expect(result).toMatchObject({ok:false,code:"ERROR"});
    expect(actualSubmit).not.toHaveBeenCalled();
  });
  it("does not interrupt an already admitted musical score on settings change",async()=>{
    let current=true,packets=0;
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async(bytes,admit)=>{
      if(admit&&!admit())return {ok:false,code:"ERROR",message:"revoked"};
      packets++;current=false;return {ok:true,value:bytes.length};
    }},{isCurrent:()=>current});
    expect(result).toEqual({ok:true,frames:2_880_000});
    expect(packets).toBe(240);
  });
  it("rejects a valid-sized PCM receipt arriving after the monotonic render deadline",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const submit=vi.fn(),endScore=vi.fn(async()=>{});
    try{
      const result=await renderVerifiedMidiToPcm(valid(),{
        ready:async()=>true,beginScore:async()=>{},endScore,
        render:async x=>{now=12001;return new Uint8Array(x.frameCount*4);},
      },{submit});
      expect(result).toMatchObject({ok:false,code:"ERROR"});
      expect(submit).not.toHaveBeenCalled();
      expect(endScore).toHaveBeenCalledTimes(1);
    }finally{clock.mockRestore();}
  });
  it("does not report a final packet as delivered after cancellation inside submission",async()=>{
    let cancelled=false;
    const progress=vi.fn();
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async bytes=>{cancelled=true;return {ok:true,value:bytes.byteLength};}},
    {isCancelled:()=>cancelled,onProgress:progress});
    expect(result).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(progress).not.toHaveBeenCalled();
  });
  it("rejects truncated renderer PCM before touching output",async()=>{
    const submit=vi.fn();
    const outcome=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async()=>new Uint8Array(4),
    },{submit});
    expect(outcome.ok).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });
  it("delivers verified events only once and stops without extra rendering",async()=>{
    const calls:{fromFrame:number;frameCount:number;events:number}[]=[];
    let cancelled=false;
    const outcome=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,
      render:async x=>{
        calls.push({fromFrame:x.fromFrame,frameCount:x.frameCount,events:x.events.length});
        return new Uint8Array(x.frameCount*4);
      },
    },{submit:async bytes=>{
      cancelled=true;
      return {ok:true,value:bytes.byteLength};
    }},{isCancelled:()=>cancelled});
    expect(outcome.ok).toBe(false);
    expect(calls).toEqual([{fromFrame:0,frameCount:12000,events:1}]);
  });
  it("delivers note-offs exactly at the terminal 60-second boundary",async()=>{
    let lastEventTypes:string[]=[];
    let chunks=0;
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,
      render:async x=>{
        chunks++;
        if(x.fromFrame+x.frameCount===2_880_000)
          lastEventTypes=x.events.map(e=>e.kind);
        return new Uint8Array(x.frameCount*4);
      },
    },{submit:async bytes=>({ok:true,value:bytes.byteLength})});
    expect(result).toEqual({ok:true,frames:2_880_000});
    expect(chunks).toBe(240);
    expect(lastEventTypes).toContain("noteOff");
  });
  it("stops waiting when a renderer never resolves and user cancels",async()=>{
    vi.useFakeTimers();
    try {
      let cancelled=false;
      const submit=vi.fn();
      const running=renderVerifiedMidiToPcm(valid(),{
        ready:async()=>true,render:async()=>new Promise<Uint8Array>(()=>{}),
      },{submit},{isCancelled:()=>cancelled});
      await vi.advanceTimersByTimeAsync(0);
      cancelled=true;
      await vi.advanceTimersByTimeAsync(150);
      expect(await running).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(submit).not.toHaveBeenCalled();
    } finally {vi.useRealTimers();}
  });
  it("does not confirm score completion when native synthesis release fails",async()=>{
    const endScore=vi.fn(async()=>{throw new Error("native release failed");});
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,beginScore:async()=>{},endScore,
      render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async bytes=>({ok:true,value:bytes.length})});
    expect(result).toEqual({ok:false,code:"ERROR",message:"native release failed"});
    expect(endScore).toHaveBeenCalledTimes(1);
  });
  it("preserves the original render error if native cleanup also fails",async()=>{
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,beginScore:async()=>{},
      endScore:async()=>{throw new Error("native release failed");},
      render:async()=>new Uint8Array(4),
    },{submit:vi.fn()});
    expect(result).toEqual({ok:false,code:"ERROR",message:"Синтезатор вернул неполный PCM"});
  });
  it("does not count a partial native PCM submission as completed",async()=>{
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async()=>({ok:true,value:4})});
    expect(result.ok).toBe(false);
  });
});

describe("genuine consecutive MIDI scores",()=>{
  it("sends 2 complete model scores, 120 seconds of verified PCM",async()=>{
    let fetched=0,rendered=0;
    const result=await renderContinuousVerifiedMidiToPcm({
      next:async()=>++fetched<=2?valid():null,
    },{
      ready:async()=>true,
      render:async input=>{rendered++;return new Uint8Array(input.frameCount*4);},
    },{submit:async bytes=>({ok:true,value:bytes.length})});
    expect(result).toEqual({ok:true,completedScores:2,totalFrames:5_760_000});
    expect(rendered).toBe(480);
    expect(fetched).toBe(3);
  });
  it("refuses invalid second scores and stops the native sink on error",async()=>{
    let fetched=0;
    const stop=vi.fn(async()=>({ok:true as const,value:undefined}));
    const result=await renderContinuousVerifiedMidiToPcm({
      next:async()=>++fetched===1?valid():{durationUs:11_000_000,notes:[]},
    },{
      ready:async()=>true,render:async input=>new Uint8Array(input.frameCount*4),
    },{submit:async bytes=>({ok:true,value:bytes.length}),stop});
    expect(result).toMatchObject({ok:false,completedScores:1});
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("late preference recovery after native cleanup",()=>{
  it("renders a fresh score after zero-delivery revocation without stopping output",async()=>{
    let revision=1,requests=0,packets=0;
    const first=valid(),second=valid();
    const endScore=vi.fn(async()=>{});
    const stop=vi.fn(async()=>({ok:true as const,value:undefined}));
    const result=await renderContinuousVerifiedMidiToPcm({
      next:async()=>++requests===1?first:second,
      isCurrent:s=>s===second||revision===1,
      discardStale:s=>s===first&&revision===2,
    },{
      ready:async()=>true,beginScore:async()=>{},endScore,
      render:async x=>new Uint8Array(x.frameCount*4),
    },{
      submit:async(bytes)=>{
        if(revision===1){revision=2;return revokedPcm();}
        packets++;return {ok:true,value:bytes.length};
      },stop,
    },{maxScores:1});
    expect(result).toEqual({ok:true,completedScores:1,totalFrames:2_880_000});
    expect(requests).toBe(2);expect(packets).toBe(240);
    expect(endScore).toHaveBeenCalledTimes(2);expect(stop).not.toHaveBeenCalled();
  });
  it("never recovers if revoked native renderer release fails",async()=>{
    let current=true;
    const next=vi.fn(async()=>valid());
    const result=await renderContinuousVerifiedMidiToPcm({next,isCurrent:()=>current,discardStale:()=>true},{
      ready:async()=>true,beginScore:async()=>{current=false;},
      endScore:async()=>{throw Error("release failed");},render:vi.fn(),
    },{submit:vi.fn()},{maxScores:1});
    expect(result).toMatchObject({ok:false,message:"release failed"});
    expect(next).toHaveBeenCalledTimes(1);
  });
});


it("does not acquire a synthesizer for a score revoked in the dispatch microtask",async()=>{
  let current=true,checks=0;
  const beginScore=vi.fn(async()=>{}),endScore=vi.fn(async()=>{}),render=vi.fn(),submit=vi.fn();
  const result=await renderVerifiedMidiToPcm(valid(),{ready:async()=>true,beginScore,endScore,render},{submit},{
    isCurrent:()=>{
      if(++checks===1)void Promise.resolve().then(()=>{current=false;});
      return current;
    },
  });
  expect(result).toEqual(revokedPcm());
  expect(beginScore).not.toHaveBeenCalled();expect(endScore).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
});
it("does not release an unacquired synthesizer when Stop wins the begin dispatch",async()=>{
  let stopped=false;
  const beginScore=vi.fn(async()=>{}),endScore=vi.fn(async()=>{}),render=vi.fn(),submit=vi.fn();
  const result=await renderVerifiedMidiToPcm(valid(),{ready:async()=>true,beginScore,endScore,render},{submit},{
    isCurrent:()=>{void Promise.resolve().then(()=>{stopped=true;});return true;},
    isCancelled:()=>stopped,
  });
  expect(result).toMatchObject({ok:false,code:"UNAVAILABLE"});
  expect(beginScore).not.toHaveBeenCalled();expect(endScore).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();
});

it("releases an acquired synth when renderer Stop wins a held packet wait",async()=>{
  vi.useFakeTimers();const owner=new AbortController();let stopped=false;
  const gate=new RetainedPlaybackGate(owner.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>owner.abort());
  const beginScore=vi.fn(async()=>{}),endScore=vi.fn(async()=>{});
  const render=vi.fn(async(x:{frameCount:number})=>new Uint8Array(x.frameCount*4));
  let pause:ReturnType<typeof gate.pause>|undefined;
  try{
    const pending=renderVerifiedMidiToPcm(valid(),{ready:async()=>true,beginScore,endScore,render},{submit:async bytes=>({ok:true,value:bytes.length})},{
      playbackGate:gate,isCancelled:()=>stopped,onProgress:()=>{pause=gate.pause();},
    });
    await vi.advanceTimersByTimeAsync(0);expect(pause).toBeDefined();
    expect(await pause).toMatchObject({ok:true});expect(render).toHaveBeenCalledTimes(1);
    stopped=true;await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(endScore).toHaveBeenCalledTimes(1);expect(gate.stableState?.phase).toBe("held");
    expect(await gate.resume()).toMatchObject({ok:true});expect(render).toHaveBeenCalledTimes(1);
  }finally{gate.close();vi.useRealTimers();}
});


it("stops the real sink when a preference boundary throws after one completed score",async()=>{
  const first=valid(),second=valid();
  let requests=0;
  const stop=vi.fn(async()=>({ok:true as const,value:undefined}));
  const result=await renderContinuousVerifiedMidiToPcm({
    next:async()=>++requests===1?first:second,
    isCurrent:score=>{if(score===second)throw Error("preference source unavailable");return true;},
  },{
    ready:async()=>true,render:async input=>new Uint8Array(input.frameCount*4),
  },{submit:async bytes=>({ok:true,value:bytes.length}),stop},{maxScores:2,prefetchLeadFrames:0});
  expect(result).toMatchObject({ok:false,code:"ERROR",completedScores:1,totalFrames:2_880_000});
  expect(stop).toHaveBeenCalledTimes(1);
});

it("fences a queued later PCM packet at the sequence deadline without revoking earlier accepted PCM",async()=>{
  let now=0,attempted=0,accepted=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  const stop=vi.fn(async()=>({ok:true as const,value:undefined}));
  try{
    const result=await renderContinuousVerifiedMidiToPcm({next:async()=>valid()},{
      ready:async()=>true,
      render:async input=>new Uint8Array(input.frameCount*4),
    },{
      submit:async(bytes,admit)=>{
        attempted++;
        if(attempted===2)now=1001;
        if(admit&&!admit())return revokedPcm();
        accepted++;
        return {ok:true,value:bytes.byteLength};
      },stop,
    },{maxScores:1,maxRenderWaitMs:1000,prefetchLeadFrames:0});
    expect(result).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0});
    expect(attempted).toBe(2);
    expect(accepted).toBe(1);
    expect(stop).toHaveBeenCalledTimes(1);
  }finally{clock.mockRestore();}
});


it("carries the exact score identity on every admitted PCM packet, including the final packet",async()=>{
  const score=valid();let packets=0;
  const result=await renderVerifiedMidiToPcm(score,{
    ready:async()=>true,render:async input=>new Uint8Array(input.frameCount*4),
  },{submit:async(bytes,_admit,origin)=>{
    expect(origin).toBe(score);packets++;
    return {ok:true,value:bytes.length};
  }});
  expect(result).toMatchObject({ok:true,frames:2_880_000});
  expect(packets).toBe(240);
});


it("allows a bounded composite consumer receipt beyond the single native-call timeout",async()=>{
  let now=0,packets=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  try{
    const outcome=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submitTimeoutMs:72_000,submit:async(bytes,admit)=>{
      if(packets===0)now+=13_000;
      expect(admit?.()).toBe(true);packets++;
      return {ok:true,value:bytes.length};
    }});
    expect(outcome).toEqual({ok:true,frames:2_880_000});
    expect(packets).toBe(240);
  }finally{clock.mockRestore();}
});

it("revokes a delayed packet before dispatch and rejects its late receipt",async()=>{
  let now=0,lateAdmission:(()=>boolean)|undefined;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  const progress=vi.fn();
  try{
    const result=await renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submit:async(bytes,admit)=>{
      lateAdmission=admit;now=12_001;
      expect(admit?.()).toBe(false);
      return {ok:true,value:bytes.length};
    }},{onProgress:progress});
    expect(result).toEqual({ok:false,code:"ERROR",message:"Передача PCM не подтверждена вовремя"});
    expect(lateAdmission?.()).toBe(false);expect(progress).not.toHaveBeenCalled();
  }finally{clock.mockRestore();}
});

it("revokes a hanging composite packet on Stop without waiting for its longer budget",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","performance"]});
  let stopped=false,admission:(()=>boolean)|undefined,finish!:(result:{ok:true;value:number})=>void;
  const progress=vi.fn();
  try{
    const pending=renderVerifiedMidiToPcm(valid(),{
      ready:async()=>true,render:async x=>new Uint8Array(x.frameCount*4),
    },{submitTimeoutMs:72_000,submit:(_bytes,admit)=>{
      admission=admit;return new Promise(resolve=>{finish=resolve;});
    }},{isCancelled:()=>stopped,onProgress:progress});
    await vi.advanceTimersByTimeAsync(0);expect(admission?.()).toBe(true);
    stopped=true;await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(admission?.()).toBe(false);finish({ok:true,value:48000});
    await vi.advanceTimersByTimeAsync(0);expect(progress).not.toHaveBeenCalled();
  }finally{vi.useRealTimers();}
});
