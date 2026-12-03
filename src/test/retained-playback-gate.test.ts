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
