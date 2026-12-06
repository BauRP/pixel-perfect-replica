import {describe,it,expect,vi} from "vitest";
import {RetainedPlaybackGate} from "../lib/sw/retained-playback-gate";
import type {Result} from "../lib/sw/engine";
const ok=():Result=>({ok:true,value:undefined});
function setup(){
  const abort=new AbortController();
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const suspend=vi.fn(async()=>{}),resume=vi.fn(),fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,suspend,resume,fatal);
  return {abort,native,suspend,resume,fatal,gate};
}
describe("retained playback packet boundary",()=>{
  it("waits for the existing PCM/WAV lease, blocks new packets and resumes the same producer",async()=>{
    const {gate,native,suspend,resume}=setup();
    try{
      const release=await gate.enter();
      const pause=gate.pause();
      const next=vi.fn();
      const waiting=gate.enter().then(done=>{next();done();});
      expect(native).not.toHaveBeenCalled();
      release();
      expect(await pause).toMatchObject({ok:true});
      expect(native.mock.calls).toEqual([[true]]);
      expect(suspend).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();
      expect(await gate.resume()).toMatchObject({ok:true});
      await waiting;
      expect(native.mock.calls).toEqual([[true],[false]]);
      expect(next).toHaveBeenCalledTimes(1);
      expect(resume).toHaveBeenCalledTimes(1);
    }finally{gate.close();}
  });
  it("Stop during hold prevents pending packets and any later resume",async()=>{
    const {gate,abort,native}=setup();
    expect(await gate.pause()).toMatchObject({ok:true});
    const waiting=expect(gate.enter()).rejects.toThrow("остановлен");
    abort.abort();
    await waiting;
    expect(await gate.resume()).toMatchObject({ok:false});
    expect(native.mock.calls).toEqual([[true]]);
  });
  it("fails closed on an ambiguous native response",async()=>{
    const {gate,native,fatal}=setup();
    native.mockResolvedValueOnce({ok:false,code:"TIMEOUT",message:"unknown"});
    expect(await gate.pause()).toMatchObject({ok:false});
    expect(fatal).toHaveBeenCalledTimes(1);
    await expect(gate.enter()).rejects.toThrow();
  });
  it("expires a hold without sending a resume or retaining a packet",async()=>{
    vi.useFakeTimers();
    const {gate,native,fatal}=setup();
    try{
      expect(await gate.pause()).toMatchObject({ok:true});
      const waiting=expect(gate.enter()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(120000);
      await waiting;
      expect(fatal).toHaveBeenCalledTimes(1);
      expect(native.mock.calls).toEqual([[true]]);
    }finally{gate.close();vi.useRealTimers();}
  });
  it("distinguishes a new stable phase from a stale asynchronous snapshot",async()=>{
    const {gate}=setup();
    try{
      const before=gate.stableState;
      expect(before?.phase).toBe("open");
      expect(await gate.pause()).toMatchObject({ok:true});
      expect(gate.stableState?.phase).toBe("held");
      expect(await gate.resume()).toMatchObject({ok:true});
      expect(gate.stableState?.phase).toBe("open");
      expect(gate.stableState?.version).not.toBe(before?.version);
    }finally{gate.close();}
  });
  it("does not allow a late pause during final drain",async()=>{
    const {gate,native}=setup();
    await gate.finishProducing();
    expect(await gate.pause()).toMatchObject({ok:false});
    expect(native).not.toHaveBeenCalled();
    await expect(gate.enter()).rejects.toThrow("завершён");
    gate.close();
  });
});

it("does not issue native pause if close and packet release wake a pending pause",async()=>{
  const {gate,native,fatal}=setup();
  const release=await gate.enter();
  const pending=gate.pause();
  gate.close();
  release();
  expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
  expect(native).not.toHaveBeenCalled();
  expect(fatal).not.toHaveBeenCalled();
});

it("rejects a packet release arriving after its deadline even if the timer is delayed",async()=>{
  const abort=new AbortController();
  let now=0;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{},()=>{},fatal,()=>now);
  try{
    const release=await gate.enter();
    const pending=gate.pause();
    now=15000;release();
    expect(await pending).toMatchObject({ok:false,code:"ERROR"});
    expect(native).not.toHaveBeenCalled();expect(fatal).toHaveBeenCalledTimes(1);
  }finally{gate.close();}
});
it("does not resume an expired hold even when the expiry timer has not run",async()=>{
  const abort=new AbortController();
  let now=0;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{},()=>{},fatal,()=>now);
  try{
    expect(await gate.pause()).toMatchObject({ok:true});
    now=120000;
    expect(await gate.resume()).toMatchObject({ok:false,code:"ERROR"});
    expect(native.mock.calls).toEqual([[true]]);
    expect(fatal).toHaveBeenCalledTimes(1);
  }finally{gate.close();}
});
it("does not report a successful hold after delayed sensor cleanup",async()=>{
  const abort=new AbortController();
  let now=0;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  let finishSensors!:()=>void;
  const gate=new RetainedPlaybackGate(abort.signal,native,()=>new Promise<void>(resolve=>{finishSensors=resolve;}),()=>{},fatal,()=>now);
  try{
    const pausing=gate.pause();
    for(let i=0;i<20;i++)await Promise.resolve();
    now=120000;finishSensors();
    expect(await pausing).toMatchObject({ok:false,code:"ERROR"});
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(gate.stableState).toBeNull();
  }finally{gate.close();}
});


it("revokes a hanging native hold command on terminal close without a second fatal stop",async()=>{
  const abort=new AbortController();
  let complete!:(r:Result)=>void;
  const native=vi.fn((_held:boolean)=>new Promise<Result>(resolve=>{complete=resolve;}));
  const suspend=vi.fn(async()=>{}),resume=vi.fn(),fatal=vi.fn();
  const gate=new RetainedPlaybackGate(abort.signal,native,suspend,resume,fatal);
  const pending=gate.pause();
  for(let i=0;i<10;i++)await Promise.resolve();
  expect(native).toHaveBeenCalledTimes(1);
  expect(suspend).toHaveBeenCalledTimes(1);
  gate.close();
  expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
  complete(ok());await Promise.resolve();
  expect(suspend).toHaveBeenCalledTimes(1);expect(resume).not.toHaveBeenCalled();
  expect(fatal).not.toHaveBeenCalled();
});
it("revokes a pending sensor suspension when Stop closes the retained gate",async()=>{
  const abort=new AbortController();
  let complete!:()=>void;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const suspend=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
  const resume=vi.fn(),fatal=vi.fn();
  const gate=new RetainedPlaybackGate(abort.signal,native,suspend,resume,fatal);
  const pending=gate.pause();
  for(let tick=0;tick<20&&!complete;tick++)await Promise.resolve();
  expect(suspend).toHaveBeenCalledTimes(1);
  abort.abort();
  expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
  complete();await Promise.resolve();
  expect(gate.stableState).toBeNull();expect(resume).not.toHaveBeenCalled();
  expect(fatal).not.toHaveBeenCalled();
});
it("revokes a hanging resume and does not reopen capture after terminal Stop",async()=>{
  const abort=new AbortController();
  let complete!:(r:Result)=>void;
  const native=vi.fn((held:boolean)=>held?Promise.resolve(ok()):new Promise<Result>(resolve=>{complete=resolve;}));
  const resume=vi.fn(),fatal=vi.fn();
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{},resume,fatal);
  expect(await gate.pause()).toMatchObject({ok:true});
  const pending=gate.resume();await Promise.resolve();
  expect(native.mock.calls).toEqual([[true],[false]]);
  abort.abort();
  expect(await pending).toMatchObject({ok:false,code:"UNAVAILABLE"});
  complete(ok());await Promise.resolve();
  expect(gate.isOpen).toBe(false);expect(resume).not.toHaveBeenCalled();
  expect(fatal).not.toHaveBeenCalled();
});


it("does not issue native Resume if the retained hold expires in its dispatch microtask",async()=>{
  const abort=new AbortController();let now=0;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{},()=>{},fatal,()=>now);
  try{
    expect(await gate.pause()).toMatchObject({ok:true});
    const pending=gate.resume();now=120000;
    expect(await pending).toMatchObject({ok:false,code:"ERROR"});
    expect(native.mock.calls).toEqual([[true]]);expect(fatal).toHaveBeenCalledTimes(1);
  }finally{gate.close();}
});
it("does not dispatch a native pause after its packet lease deadline in the next microtask",async()=>{
  const abort=new AbortController();let now=0;
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{},()=>{},fatal,()=>now);
  try{
    const pending=gate.pause();now=15000;
    expect(await pending).toMatchObject({ok:false,code:"ERROR"});
    expect(native).not.toHaveBeenCalled();expect(fatal).toHaveBeenCalledTimes(1);
  }finally{gate.close();}
});
it("keeps genuine playback open when optional sensor restart throws synchronously",async()=>{
  const abort=new AbortController();
  const fatal=vi.fn();
  const gate=new RetainedPlaybackGate(abort.signal,async()=>ok(),async()=>{},()=>{throw Error("sensor unavailable");},fatal);
  try{
    expect(await gate.pause()).toMatchObject({ok:true});
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(gate.isOpen).toBe(true);expect(fatal).not.toHaveBeenCalled();
    const release=await gate.enter();release();
  }finally{gate.close();}
});

it("cancels an independent held lease without reopening or closing the owner",async()=>{
  const {gate,native}=setup();const caller=new AbortController();
  try{
    expect(await gate.pause()).toMatchObject({ok:true});
    const pending=expect(gate.enter(caller.signal)).rejects.toThrow("остановлен");
    caller.abort();await pending;
    expect(gate.stableState?.phase).toBe("held");expect(native.mock.calls).toEqual([[true]]);
    expect(await gate.resume()).toMatchObject({ok:true});
    const release=await gate.enter();release();
  }finally{gate.close();}
});
it("cancels an independent busy lease without stealing the active packet",async()=>{
  const {gate}=setup();const caller=new AbortController();
  try{
    const active=await gate.enter();
    const pending=expect(gate.enter(caller.signal)).rejects.toThrow("остановлен");
    await Promise.resolve();caller.abort();await pending;
    const waiting=vi.fn();const next=gate.enter().then(release=>{waiting();release();});
    await Promise.resolve();expect(waiting).not.toHaveBeenCalled();
    active();await next;expect(waiting).toHaveBeenCalledTimes(1);
  }finally{gate.close();}
});

it("ends an uncertain retained pause after bounded sensor cleanup instead of waiting two minutes",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  const abort=new AbortController();
  let complete!:()=>void;
  const suspend=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const resume=vi.fn(),fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,suspend,resume,fatal);
  try{
    const pending=gate.pause();
    await vi.advanceTimersByTimeAsync(0);
    expect(suspend).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await pending).toMatchObject({ok:false,code:"ERROR"});
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(gate.stableState).toBeNull();
    complete();await Promise.resolve();
    expect(await gate.resume()).toMatchObject({ok:false});
    expect(native.mock.calls).toEqual([[true]]);
    expect(resume).not.toHaveBeenCalled();
  }finally{gate.close();vi.useRealTimers();}
});


it("releases sensors immediately while PCM/WAV owns the packet and commits only after both receipts",async()=>{
  const abort=new AbortController();
  let finish!:()=>void;
  const suspend=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const resume=vi.fn(),fatal=vi.fn();
  const gate=new RetainedPlaybackGate(abort.signal,native,suspend,resume,fatal);
  try{
    const release=await gate.enter();
    const pausing=gate.pause();
    for(let i=0;i<10;i++)await Promise.resolve();
    expect(suspend).toHaveBeenCalledTimes(1);expect(native).not.toHaveBeenCalled();
    release();
    for(let i=0;i<10;i++)await Promise.resolve();
    expect(native.mock.calls).toEqual([[true]]);
    expect(gate.stableState).toBeNull();
    finish();expect(await pausing).toMatchObject({ok:true});
    expect(gate.stableState?.phase).toBe("held");
    expect(await gate.resume()).toMatchObject({ok:true});
    expect(resume).toHaveBeenCalledTimes(1);expect(fatal).not.toHaveBeenCalled();
  }finally{finish?.();gate.close();}
});
it("terminates rather than holding a sensor when its early release fails",async()=>{
  const abort=new AbortController();
  const native=vi.fn(async(_held:boolean):Promise<Result>=>ok());
  const fatal=vi.fn(()=>abort.abort());
  const gate=new RetainedPlaybackGate(abort.signal,native,async()=>{throw Error("sensor release failed");},()=>{},fatal);
  try{
    const release=await gate.enter();
    expect(await gate.pause()).toMatchObject({ok:false,code:"ERROR"});
    expect(native).not.toHaveBeenCalled();expect(fatal).toHaveBeenCalledTimes(1);
    release();expect(gate.stableState).toBeNull();
  }finally{gate.close();}
});
