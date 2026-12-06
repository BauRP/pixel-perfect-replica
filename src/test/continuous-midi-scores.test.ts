import {describe,it,expect,vi} from "vitest";
import {MusicDispatchDeferredError,MusicPreferencesChangedError,streamRealMidiScores} from "../lib/sw/continuous-midi-scores";
import {revokedPcm} from "../lib/sw/pcm-admission";
import {RetainedPlaybackGate} from "../lib/sw/retained-playback-gate";
describe("bounded MIDI composition sequence",()=>{
  it("abandons the next model request when current rendering fails",async()=>{
    let requests=0,aborted=false;
    const result=await streamRealMidiScores({
      next:async signal=>{
        requests++;
        if(requests===1)return {genuineScore:true};
        return new Promise<null>(resolve=>{
          if(signal?.aborted){aborted=true;resolve(null);}
          else signal?.addEventListener("abort",()=>{aborted=true;resolve(null);},{once:true});
        });
      },
    },async(_score,onProgress)=>{
      onProgress({renderedFrames:48_000,totalFrames:48_000});
      await Promise.resolve();
      return {ok:false,code:"ERROR",message:"Actual renderer failed"};
    });
    expect(result).toMatchObject({ok:false,code:"ERROR",completedScores:0});
    expect(requests).toBe(2);
    expect(aborted).toBe(true);
  });
  it("does not launch another request when render progress arrives after completion",async()=>{
    let requests=0;
    const out=await streamRealMidiScores({
      next:async()=>++requests===1?{genuineScore:true}:null,
    },async(_score,onProgress)=>{
      onProgress({renderedFrames:2_880_000,totalFrames:2_880_000});
      return {ok:false,code:"ERROR",message:"Generator stopped"};
    });
    expect(out.ok).toBe(false);
    expect(requests).toBeLessThanOrEqual(2);
  });
  it("streams two hours without a two-hour buffer",async()=>{
    let index=0,completed=0;const frames=60*48000;
    const result=await streamRealMidiScores({
      next:async()=>++index<=120?{id:index}:null,
    },async(score,progress)=>{
      completed++;
      expect((score as {id:number}).id).toBe(completed);
      progress({renderedFrames:frames-11*48000,totalFrames:frames});
      progress({renderedFrames:frames,totalFrames:frames});
      return {ok:true,frames};
    },{maxScores:120});
    expect(result).toEqual({ok:true,completedScores:120,totalFrames:120*frames});
    expect(index).toBe(120);
  });
  it("abort cancels an unresolved model request",async()=>{
    const controller=new AbortController(),render=vi.fn();
    const pending=streamRealMidiScores({next:async()=>new Promise<null>(()=>{})},render,{signal:controller.signal});
    controller.abort();
    await expect(pending).resolves.toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(render).not.toHaveBeenCalled();
  });
  it("does not invent an empty composition",async()=>{
    const render=vi.fn();
    await expect(streamRealMidiScores({next:async()=>null},render))
      .resolves.toMatchObject({ok:false,completedScores:0});
    expect(render).not.toHaveBeenCalled();
  });
  it("rejects broken progress reported by synth",async()=>{
    await expect(streamRealMidiScores({next:async()=>({any:true})},
      async(_score,onProgress)=>{onProgress({renderedFrames:200,totalFrames:100});return {ok:true,frames:100};}))
      .resolves.toMatchObject({ok:false,code:"ERROR"});
  });
});

describe("genuine model lifecycle deadlines",()=>{
  it("does not hang when native MNN never answers",async()=>{
    vi.useFakeTimers();
    try{
      let aborted=false;
      const task=streamRealMidiScores({next:async(signal)=>new Promise<null>(()=>{
        signal?.addEventListener("abort",()=>{aborted=true;});
      })},async()=>({ok:true,frames:1}),{maxScoreWaitMs:1000});
      await vi.advanceTimersByTimeAsync(1001);
      expect(await task).toMatchObject({ok:false,code:"ERROR",completedScores:0});
      expect(aborted).toBe(true);
    }finally{vi.useRealTimers();}
  });
  it("responds to manual stop even when only isCancelled exists",async()=>{
    vi.useFakeTimers();
    try{
      let stopped=false;
      const task=streamRealMidiScores({next:async()=>new Promise<null>(()=>{})},
        async()=>({ok:true,frames:1}),{maxScoreWaitMs:1000,isCancelled:()=>stopped});
      await vi.advanceTimersByTimeAsync(20);
      stopped=true;
      await vi.advanceTimersByTimeAsync(120);
      expect(await task).toMatchObject({ok:false,code:"UNAVAILABLE"});
    }finally{vi.useRealTimers();}
  });
  it("stops a hanging native renderer promptly without fake completed music",async()=>{
    vi.useFakeTimers();
    try {
      const controller=new AbortController();
      const realRender=vi.fn(async()=>new Promise<never>(()=>{}));
      const task=streamRealMidiScores({next:async()=>({real:true})},
        realRender,{signal:controller.signal,maxRenderWaitMs:1000,maxScores:1});
      await vi.advanceTimersByTimeAsync(50);
      controller.abort();
      await vi.advanceTimersByTimeAsync(1);
      expect(await task).toMatchObject({ok:false,code:"UNAVAILABLE",completedScores:0});
      expect(realRender).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it("bounds a never-resolving renderer without falsely confirming WAV output",async()=>{
    vi.useFakeTimers();
    try {
      const task=streamRealMidiScores({next:async()=>({real:true})},
        async()=>new Promise<never>(()=>{}),
        {maxRenderWaitMs:1000,maxScores:1});
      await vi.advanceTimersByTimeAsync(1010);
      expect(await task).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0});
    }finally{vi.useRealTimers();}
  });
  it("rejects a model receipt after the monotonic deadline even if its timer has not run",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    try{
      const render=vi.fn(async()=>({ok:true as const,frames:1}));
      const task=streamRealMidiScores({next:async()=>{now=1001;return {real:true};}},
        render,{maxScoreWaitMs:1000,maxScores:1});
      expect(await task).toMatchObject({ok:false,code:"ERROR",completedScores:0});
      expect(render).not.toHaveBeenCalled();
    }finally{clock.mockRestore();}
  });
  it("rejects a renderer success after the monotonic deadline without counting a completed score",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    try{
      const task=streamRealMidiScores({next:async()=>({real:true})},
        async()=>{now=1001;return {ok:true,frames:1};},
        {maxRenderWaitMs:1000,maxScores:1});
      expect(await task).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0});
    }finally{clock.mockRestore();}
  });
  it("rejects invalid render deadlines before invoking audio",async()=>{
    const next=vi.fn(async()=>({real:true}));
    const out=await streamRealMidiScores({next},
      async()=>({ok:true,frames:1}),{maxRenderWaitMs:0});
    expect(out).toMatchObject({ok:false,code:"ERROR",completedScores:0});
    expect(next).not.toHaveBeenCalled();
  });
  it("rejects invalid deadlines before calling the model",async()=>{
    const next=vi.fn(async()=>null);
    expect(await streamRealMidiScores({next},async()=>({ok:true,frames:1}),{maxScoreWaitMs:0}))
      .toMatchObject({ok:false,code:"ERROR"});
    expect(next).not.toHaveBeenCalled();
  });
});

describe("prepared music preference admission",()=>{
  it("replaces a stale prefetched score once without replaying it",async()=>{
    let revision=1,requests=0;
    const played:number[]=[];
    let ready:()=>void=()=>{};
    const prefetched=new Promise<void>(resolve=>{ready=resolve;});
    const src={
      next:async()=>{const score={id:++requests,revision};if(requests===2)ready();return score;},
      isCurrent:(v:unknown)=>(v as {revision:number}).revision===revision,
      discardStale:vi.fn(()=>true),
    };
    const out=await streamRealMidiScores(src,async(value,progress)=>{
      const id=(value as {id:number}).id;played.push(id);
      progress({renderedFrames:1,totalFrames:1});
      if(id===1){await prefetched;revision=2;}
      return {ok:true,frames:1};
    },{maxScores:2});
    expect(out).toMatchObject({ok:true,completedScores:2});
    expect(played).toEqual([1,3]);
    expect(src.discardStale).toHaveBeenCalledTimes(1);
    expect(requests).toBe(3);
  });
  it("fails closed after one stale replacement without rendering or looping",async()=>{
    const next=vi.fn(async()=>({id:1}));
    const render=vi.fn(async()=>({ok:true as const,frames:1}));
    const out=await streamRealMidiScores({next,isCurrent:()=>false,discardStale:()=>true},render);
    expect(out).toMatchObject({ok:false,completedScores:0});
    expect(next).toHaveBeenCalledTimes(2);
    expect(render).not.toHaveBeenCalled();
  });
  it("checks again at actual render dispatch",async()=>{
    let checks=0;
    const render=vi.fn(async()=>({ok:true as const,frames:1}));
    const out=await streamRealMidiScores({next:async()=>({id:1}),isCurrent:()=>++checks===1},render);
    expect(out).toMatchObject({ok:false,completedScores:0});
    expect(render).not.toHaveBeenCalled();
  });
});

describe("explicit preference recovery",()=>{
  it("never retries ordinary model failures",async()=>{
    const retryAfterSettingsChange=vi.fn(async()=>({id:2}));
    const result=await streamRealMidiScores({next:async()=>{throw Error("native error");},retryAfterSettingsChange},
      async()=>({ok:true,frames:1}),{maxScores:1});
    expect(result).toMatchObject({ok:false,code:"ERROR"});
    expect(retryAfterSettingsChange).not.toHaveBeenCalled();
  });
  it("does not loop on repeated preference revocations",async()=>{
    const stale=async()=>{throw new MusicPreferencesChangedError("Настройки изменились");};
    const retryAfterSettingsChange=vi.fn(stale);
    const render=vi.fn(async()=>({ok:true as const,frames:1}));
    const result=await streamRealMidiScores({next:stale,retryAfterSettingsChange},render,{maxScores:1});
    expect(result).toMatchObject({ok:false,code:"ERROR"});
    expect(retryAfterSettingsChange).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
  });
});

it("shares one replacement allowance across late and early preference revocations",async()=>{
  const next=vi.fn(async()=>({id:1}));
  const render=vi.fn(async()=>revokedPcm());
  const result=await streamRealMidiScores({next,discardStale:()=>true},render,{maxScores:1});
  expect(result).toMatchObject({ok:false,completedScores:0});
  expect(next).toHaveBeenCalledTimes(2);expect(render).toHaveBeenCalledTimes(2);
});
it("does not retry a late negative receipt after any admitted frames",async()=>{
  const next=vi.fn(async()=>({id:1}));
  const result=await streamRealMidiScores({next,discardStale:()=>true},async(_s,progress)=>{
    progress({renderedFrames:1,totalFrames:2});return revokedPcm();
  },{maxScores:1});
  expect(result).toMatchObject({ok:false,completedScores:0});
  expect(next).toHaveBeenCalledTimes(1);
});

it("does not prefetch at zero admitted frames and can replace a revoked score",async()=>{
  let requests=0;
  const played:number[]=[];
  const source={next:async()=>({id:++requests}),discardStale:()=>true};
  const result=await streamRealMidiScores(source,async(score,progress)=>{
    const id=(score as {id:number}).id;
    progress({renderedFrames:0,totalFrames:2});
    await Promise.resolve();
    if(id===1){expect(requests).toBe(1);return revokedPcm();}
    played.push(id);
    progress({renderedFrames:2,totalFrames:2});
    return {ok:true,frames:2};
  },{maxScores:2});
  expect(result).toMatchObject({ok:true,completedScores:2,totalFrames:4});
  expect(played).toEqual([2,3]);
  expect(requests).toBe(3);
});
it("disables speculative model calls when the lead is zero",async()=>{
  const next=vi.fn(async()=>({id:1}));
  const result=await streamRealMidiScores({next},async(_score,progress)=>{
    progress({renderedFrames:2,totalFrames:2});
    await Promise.resolve();await Promise.resolve();
    expect(next).toHaveBeenCalledTimes(1);
    return {ok:false,code:"ERROR",message:"renderer cleanup failed"};
  },{prefetchLeadFrames:0,maxScores:2});
  expect(result).toMatchObject({ok:false,completedScores:0});
  expect(next).toHaveBeenCalledTimes(1);
});

it("defers speculation under resource pressure but requests the next score at the boundary",async()=>{
  const next=vi.fn(async()=>({id:1}));
  let renders=0;
  const result=await streamRealMidiScores({next},async(_score,progress)=>{
    renders++;
    progress({renderedFrames:1,totalFrames:1});
    await Promise.resolve();await Promise.resolve();
    expect(next).toHaveBeenCalledTimes(renders);
    return {ok:true,frames:1};
  },{maxScores:2,canPrefetch:()=>false});
  expect(result).toMatchObject({ok:true,completedScores:2});
  expect(next).toHaveBeenCalledTimes(2);
});
it("can resume speculation within the same score after resource pressure clears",async()=>{
  let permitted=false;
  const next=vi.fn(async()=>({id:1}));
  const result=await streamRealMidiScores({next},async(_score,progress)=>{
    progress({renderedFrames:1,totalFrames:2});
    await Promise.resolve();await Promise.resolve();
    if(next.mock.calls.length===1){
      permitted=true;
      progress({renderedFrames:2,totalFrames:2});
      await Promise.resolve();await Promise.resolve();
      expect(next).toHaveBeenCalledTimes(2);
    }else progress({renderedFrames:2,totalFrames:2});
    return {ok:true,frames:2};
  },{maxScores:2,canPrefetch:()=>permitted});
  expect(result).toMatchObject({ok:true,completedScores:2});
});

it("defers a stale prefetched score until explicit resume and replaces it with the latest settings",async()=>{
  const abort=new AbortController();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
  let revision=1,requests=0;
  let prefetched!:()=>void;
  const ready=new Promise<void>(resolve=>{prefetched=resolve;});
  let paused!:()=>void;
  const holding=new Promise<void>(resolve=>{paused=resolve;});
  const played:number[]=[];
  const discard=vi.fn(()=>true);
  const source={next:async()=>{const score={id:++requests,revision};if(requests===2)prefetched();return score;},
    isCurrent:(score:unknown)=>(score as {revision:number}).revision===revision,discardStale:discard};
  const result=streamRealMidiScores(source,async(score,progress)=>{
    const id=(score as {id:number}).id;
    played.push(id);progress({renderedFrames:1,totalFrames:1});
    if(id===1){
      await ready;expect(await gate.pause()).toMatchObject({ok:true});
      revision=2;paused();
    }
    return {ok:true,frames:1};
  },{signal:abort.signal,playbackGate:gate,maxScores:2});
  try{
    await holding;
    for(let i=0;i<10;i++)await Promise.resolve();
    expect(discard).not.toHaveBeenCalled();expect(requests).toBe(2);
    revision=3;
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(await result).toMatchObject({ok:true,completedScores:2});
    expect(played).toEqual([1,3]);expect(discard).toHaveBeenCalledTimes(1);
  }finally{abort.abort();gate.close();}
});

it("does not dispatch a replacement score received during a retained hold",async()=>{
  const abort=new AbortController();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
  let began!:()=>void;
  const started=new Promise<void>(resolve=>{began=resolve;});
  let provide!:(value:unknown)=>void;
  const replacement=new Promise<unknown>(resolve=>{provide=resolve;});
  const score={id:2};
  const render=vi.fn(async()=>({ok:true as const,frames:1}));
  const source={next:async()=>{throw new MusicPreferencesChangedError("Настройки изменились");},
    retryAfterSettingsChange:async()=>{began();return replacement;}};
  const result=streamRealMidiScores(source,render,{signal:abort.signal,playbackGate:gate,maxScores:1});
  try{
    await started;
    expect(await gate.pause()).toMatchObject({ok:true});
    provide(score);
    for(let i=0;i<12;i++)await Promise.resolve();
    expect(render).not.toHaveBeenCalled();
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(await result).toMatchObject({ok:true,completedScores:1,totalFrames:1});
    expect(render).toHaveBeenCalledTimes(1);
  }finally{abort.abort();gate.close();}
});

it("defers a failed stale-score replacement until resume or Stop",async()=>{
  const abort=new AbortController();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
  let began!:()=>void;
  const started=new Promise<void>(resolve=>{began=resolve;});
  let provide!:(value:unknown)=>void;
  const replacement=new Promise<unknown>(resolve=>{provide=resolve;});
  let calls=0,settled=false;
  const source={next:async()=>{if(++calls===1)return {id:1};began();return replacement;},
    isCurrent:()=>false,discardStale:()=>true};
  const render=vi.fn(async()=>({ok:true as const,frames:1}));
  const result=streamRealMidiScores(source,render,{signal:abort.signal,playbackGate:gate,maxScores:1}).then(value=>{settled=true;return value;});
  try{
    await started;
    expect(await gate.pause()).toMatchObject({ok:true});
    provide(null);
    for(let i=0;i<12;i++)await Promise.resolve();
    expect(settled).toBe(false);
    expect(render).not.toHaveBeenCalled();
    abort.abort();
    expect(await result).toMatchObject({ok:false,code:"UNAVAILABLE",completedScores:0});
    expect(calls).toBe(2);
  }finally{abort.abort();gate.close();}
});

it("does not start speculative inference when Pause wins the dispatch microtask",async()=>{
  const abort=new AbortController();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
  let calls=0;
  let held!:()=>void;
  const holding=new Promise<void>(resolve=>{held=resolve;});
  const source={next:async()=>({id:++calls})};
  const result=streamRealMidiScores(source,async(score,progress)=>{
    progress({renderedFrames:1,totalFrames:1});
    if((score as {id:number}).id===1){
      expect(await gate.pause()).toMatchObject({ok:true});
      held();
    }
    return {ok:true,frames:1};
  },{signal:abort.signal,playbackGate:gate,maxScores:2});
  try{
    await holding;
    for(let i=0;i<10;i++)await Promise.resolve();
    expect(calls).toBe(1);
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(await result).toMatchObject({ok:true,completedScores:2,totalFrames:2});
    expect(calls).toBe(2);
  }finally{abort.abort();gate.close();}
});


it("cancels a model wait during retained pause using only the legacy Stop predicate",async()=>{
  vi.useFakeTimers();
  const owner=new AbortController();
  const gate=new RetainedPlaybackGate(owner.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>owner.abort());
  let stopped=false;
  const next=vi.fn(async()=>({id:1}));
  const render=vi.fn(async()=>({ok:true as const,frames:1}));
  try{
    expect(await gate.pause()).toMatchObject({ok:true});
    const running=streamRealMidiScores({next},render,{playbackGate:gate,isCancelled:()=>stopped});
    await vi.advanceTimersByTimeAsync(0);
    stopped=true;
    await vi.advanceTimersByTimeAsync(101);
    expect(await running).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(next).not.toHaveBeenCalled();expect(render).not.toHaveBeenCalled();
  }finally{gate.close();vi.useRealTimers();}
});
it("cancels the composition boundary wait independently of the retained gate owner",async()=>{
  vi.useFakeTimers();
  const owner=new AbortController();
  const stop=new AbortController();
  const gate=new RetainedPlaybackGate(owner.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>owner.abort());
  let provide!:(value:unknown)=>void;
  const next=vi.fn(()=>new Promise<unknown>(resolve=>{provide=resolve;}));
  const render=vi.fn(async()=>({ok:true as const,frames:1}));
  try{
    const running=streamRealMidiScores({next},render,{playbackGate:gate,signal:stop.signal});
    await vi.advanceTimersByTimeAsync(0);
    expect(await gate.pause()).toMatchObject({ok:true});
    provide({id:1});await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    expect(await running).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(render).not.toHaveBeenCalled();expect(owner.signal.aborted).toBe(false);
  }finally{gate.close();vi.useRealTimers();}
});
it("does not publish expired renderer progress or allocate another model request",async()=>{
  let now=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  const next=vi.fn(async()=>({id:1}));
  const report=vi.fn();
  try{
    const result=await streamRealMidiScores({next},async(_score,progress)=>{
      now=1001;progress({renderedFrames:1,totalFrames:1});
      return {ok:true,frames:1};
    },{maxRenderWaitMs:1000,maxScores:2,onProgress:report});
    expect(result).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0});
    expect(report).not.toHaveBeenCalled();expect(next).toHaveBeenCalledTimes(1);
  }finally{clock.mockRestore();}
});
it("does not prefetch when a progress observer synchronously stops the sequence",async()=>{
  const stop=new AbortController();
  const next=vi.fn(async()=>({id:1}));
  const result=await streamRealMidiScores({next},async(_score,progress)=>{
    progress({renderedFrames:1,totalFrames:1});return {ok:true,frames:1};
  },{signal:stop.signal,maxScores:2,onProgress:()=>stop.abort()});
  expect(result).toMatchObject({ok:false,code:"UNAVAILABLE",completedScores:0,totalFrames:0});
  expect(next).toHaveBeenCalledTimes(1);
});


it("rechecks resource permission at speculative dispatch and fetches normally at the boundary",async()=>{
  let permitted=true,renders=0;
  const next=vi.fn(async()=>({id:1}));
  const result=await streamRealMidiScores({next},async(_score,progress)=>{
    renders++;
    progress({renderedFrames:1,totalFrames:1});
    if(renders===1){
      permitted=false;
      await Promise.resolve();await Promise.resolve();
      expect(next).toHaveBeenCalledTimes(1);
    }
    return {ok:true,frames:1};
  },{maxScores:2,canPrefetch:()=>permitted});
  expect(result).toEqual({ok:true,completedScores:2,totalFrames:2});
  expect(next).toHaveBeenCalledTimes(2);
});
it("treats a failed speculative resource check as deferral rather than a model error",async()=>{
  let resourceChecks=0,requests=0;
  const result=await streamRealMidiScores({next:async()=>++requests===1?{id:1}:null},async(_score,progress)=>{
    progress({renderedFrames:1,totalFrames:1});
    await Promise.resolve();await Promise.resolve();
    expect(requests).toBe(1);
    return {ok:true,frames:1};
  },{maxScores:2,canPrefetch:()=>{
    if(++resourceChecks===1)return true;
    throw Error("Android resource snapshot unavailable");
  }});
  expect(result).toEqual({ok:true,completedScores:1,totalFrames:1});
  expect(requests).toBe(2);
});

it("does not spend a preference retry on deferred actual native dispatch",async()=>{
  const abort=new AbortController();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
  let attempts=0,nativeCalls=0;
  let held!:()=>void;
  const holding=new Promise<void>(resolve=>{held=resolve;});
  const render=vi.fn(async()=>({ok:true as const,frames:1}));
  const source={next:async()=>{throw new MusicPreferencesChangedError("changed");},
    retryAfterSettingsChange:async(_signal:AbortSignal,assertDispatch?:()=>void)=>{
      if(++attempts===1){expect(await gate.pause()).toMatchObject({ok:true});held();}
      assertDispatch?.();nativeCalls++;return {id:2};
    }};
  const task=streamRealMidiScores(source,render,{signal:abort.signal,playbackGate:gate,maxScores:1});
  try{
    await holding;
    expect(nativeCalls).toBe(0);
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(await task).toMatchObject({ok:true,completedScores:1});
    expect(nativeCalls).toBe(1);expect(render).toHaveBeenCalledTimes(1);
  }finally{abort.abort();gate.close();}
});
it("treats a final native speculative dispatch deferral as a normal boundary request",async()=>{
  let calls=0,permitted=true;
  const source={next:async(_signal?:AbortSignal,assertDispatch?:()=>void)=>{
    const call=++calls;
    if(call===2)permitted=false;
    assertDispatch?.();
    return {id:call};
  }};
  const result=await streamRealMidiScores(source,async(_score,progress)=>{
    progress({renderedFrames:1,totalFrames:1});
    await Promise.resolve();
    return {ok:true,frames:1};
  },{maxScores:2,canPrefetch:()=>permitted});
  expect(result).toMatchObject({ok:true,completedScores:2});
  expect(calls).toBe(3);
});


it("preserves completed score totals when the next boundary preference check throws",async()=>{
  let calls=0;
  const source={next:async()=>({id:++calls}),isCurrent:(score:unknown)=>{
    if((score as {id:number}).id===2)throw Error("preference source unavailable");
    return true;
  }};
  const result=await streamRealMidiScores(source,async(_score,progress)=>{
    progress({renderedFrames:1,totalFrames:1});
    return {ok:true,frames:1};
  },{maxScores:2,prefetchLeadFrames:0});
  expect(result).toEqual({ok:false,code:"ERROR",message:"preference source unavailable",completedScores:1,totalFrames:1});
});

it("exposes the monotonic render deadline to native dispatch before outer settlement",async()=>{
  let now=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  try{
    const actualDispatch=vi.fn();
    const task=streamRealMidiScores({next:async()=>({real:true})},
      async(_score,_progress,isRenderCancelled)=>{
        expect(isRenderCancelled()).toBe(false);
        now=1001;
        if(!isRenderCancelled())actualDispatch();
        return {ok:false,code:"UNAVAILABLE",message:"revoked"};
      },{maxRenderWaitMs:1000,maxScores:1});
    expect(await task).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0});
    expect(actualDispatch).not.toHaveBeenCalled();
  }finally{clock.mockRestore();}
});

it("revokes only the old renderer receipt when the next composition starts",async()=>{
  let index=0;
  let previousCancelled:(()=>boolean)|undefined;
  const outcome=await streamRealMidiScores({next:async()=>({index:++index})},
    async(_score,progress,isRenderCancelled)=>{
      expect(isRenderCancelled()).toBe(false);
      if(previousCancelled)expect(previousCancelled()).toBe(true);
      previousCancelled=isRenderCancelled;
      progress({renderedFrames:1,totalFrames:1});
      return {ok:true,frames:1};
    },{maxScores:2,prefetchLeadFrames:0});
  expect(outcome).toMatchObject({ok:true,completedScores:2,totalFrames:2});
  expect(previousCancelled?.()).toBe(true);
});
