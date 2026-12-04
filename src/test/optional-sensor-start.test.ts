import {describe,it,expect,vi} from "vitest";
import {startOptionalSensorCapture,waitForPreviousSensorCleanup} from "../lib/sw/optional-sensor-start";
const tick=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
describe("optional capture on the genuine music path",()=>{
  it("does not wait for an unresolved sensor before the first score",async()=>{
    const start=vi.fn(()=>new Promise<void>(()=>{}));
    const firstScore=vi.fn();
    expect(startOptionalSensorCapture(start,()=>false)).toBeUndefined();
    firstScore();
    await tick();
    expect(start).toHaveBeenCalledTimes(1);
    expect(firstScore).toHaveBeenCalledTimes(1);
  });
  it("does not start after cancellation before dispatch",async()=>{
    const start=vi.fn(async()=>{});
    let cancelled=false;
    startOptionalSensorCapture(start,()=>cancelled);
    cancelled=true;
    await tick();
    expect(start).not.toHaveBeenCalled();
  });
  it("does not schedule an already cancelled session",async()=>{
    const start=vi.fn(async()=>{});
    startOptionalSensorCapture(start,()=>true);
    await tick();
    expect(start).not.toHaveBeenCalled();
  });
  it("contains a rejected permission or synchronous native failure",async()=>{
    const denied=vi.fn(async()=>{throw Error("permission denied");});
    const absent=vi.fn(()=>{throw Error("sensor unavailable");});
    startOptionalSensorCapture(denied,()=>false);
    startOptionalSensorCapture(absent,()=>false);
    await tick();
    expect(denied).toHaveBeenCalledTimes(1);
    expect(absent).toHaveBeenCalledTimes(1);
  });
  it("works without a sensor callback",()=>{
    expect(startOptionalSensorCapture(undefined,()=>false)).toBeUndefined();
  });
});

describe("previous sensor cleanup admission",()=>{
  it("does not dispatch old cleanup for a revoked Play",async()=>{
    const abort=new AbortController(),close=vi.fn(async()=>{});
    const pending=waitForPreviousSensorCleanup(close,abort.signal);
    abort.abort();
    expect(await pending).toBe(false);expect(close).not.toHaveBeenCalled();
  });
  it("stops waiting without cancelling the old cleanup and allows a later confirmed receipt",async()=>{
    const abort=new AbortController();let finish!:()=>void;
    const receipt=new Promise<void>(resolve=>{finish=resolve;});
    const close=vi.fn(()=>receipt);
    const pending=waitForPreviousSensorCleanup(close,abort.signal);
    await Promise.resolve();expect(close).toHaveBeenCalledTimes(1);
    abort.abort();expect(await pending).toBe(false);
    const later=waitForPreviousSensorCleanup(close);
    finish();expect(await later).toBe(true);expect(close).toHaveBeenCalledTimes(2);
  });
  it("revokes a hanging legacy wait and keeps the same close operation",async()=>{
    vi.useFakeTimers();
    try{
      let stopped=false;const close=vi.fn(()=>new Promise<void>(()=>{}));
      const pending=waitForPreviousSensorCleanup(close,undefined,()=>stopped);
      await vi.advanceTimersByTimeAsync(0);stopped=true;
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toBe(false);expect(close).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it("rejects a delayed cleanup receipt without reporting release",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    let finish!:()=>void;
    try{
      const pending=waitForPreviousSensorCleanup(()=>new Promise<void>(resolve=>{finish=resolve;}));
      const rejected=expect(pending).rejects.toThrow("ещё заняты");
      await vi.advanceTimersByTimeAsync(8000);await rejected;
      finish();await Promise.resolve();
    }finally{vi.useRealTimers();}
  });
});
