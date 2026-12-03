import {describe,it,expect,vi} from "vitest";
import {startOptionalSensorCapture} from "../lib/sw/optional-sensor-start";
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
