import {describe,it,expect,vi} from "vitest";
import {allowsEarlyCapture,allowsWarmEarlyMicrophone,allowsColdEarlyMicrophone,createEarlyCaptureProbe,createOptionalCaptureAdmission,createOptionalCaptureSchedule,startOptionalSensorCapture,waitForPreviousSensorCleanup} from "../lib/sw/optional-sensor-start";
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


describe("independent base music and optional capture admission",()=>{
  it("keeps the old owner after a failed release and retries only on a new capture request",async()=>{
    const oldClose=vi.fn<()=>Promise<void>>().mockRejectedValueOnce(Error("busy")).mockResolvedValue(undefined);
    let previous:(()=>Promise<void>)|undefined=oldClose;
    const start=vi.fn(async()=>{});
    const admission=createOptionalCaptureAdmission({previousClose:()=>previous,confirmPreviousClose:close=>{
      if(previous!==close)return false;previous=undefined;return true;
    },start,cancelled:()=>false});
    await admission.start();
    expect(previous).toBe(oldClose);expect(start).not.toHaveBeenCalled();
    await admission.start();
    expect(previous).toBeUndefined();expect(start).toHaveBeenCalledTimes(1);
  });
  it("deduplicates pending capture and revokes a paused recovery without admitting its late receipt",async()=>{
    let release!:()=>void;
    const receipt=new Promise<void>(resolve=>{release=resolve;});
    const oldClose=vi.fn(()=>receipt);
    let previous:(()=>Promise<void>)|undefined=oldClose;
    const start=vi.fn(async()=>{});
    const admission=createOptionalCaptureAdmission({previousClose:()=>previous,confirmPreviousClose:close=>{
      if(previous!==close)return false;previous=undefined;return true;
    },start,cancelled:()=>false});
    const pending=admission.start();
    expect(admission.start()).toBe(pending);
    await tick();
    admission.revoke();await pending;
    release();await tick();
    expect(previous).toBe(oldClose);expect(start).not.toHaveBeenCalled();
    await admission.start();
    expect(oldClose).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("does not clear or acquire past a changed previous owner",async()=>{
    let release!:()=>void;
    const old=()=>new Promise<void>(resolve=>{release=resolve;});
    const other=async()=>{};
    let previous:(()=>Promise<void>)|undefined=old;
    const start=vi.fn(async()=>{});
    const admission=createOptionalCaptureAdmission({previousClose:()=>previous,confirmPreviousClose:close=>{
      if(previous!==close)return false;previous=undefined;return true;
    },start,cancelled:()=>false});
    const pending=admission.start();await tick();
    previous=other;release();await pending;
    expect(previous).toBe(other);expect(start).not.toHaveBeenCalled();
  });
});


describe("optional recovery at admitted composition boundaries",()=>{
  it("schedules once for the base score and once per later composition only while an old owner is unresolved",async()=>{
    let recovery=false;
    const start=vi.fn(async()=>{});
    const schedule=createOptionalCaptureSchedule(start,()=>false,()=>recovery);
    const first=schedule.forComposition();first();first();
    await tick();expect(start).toHaveBeenCalledTimes(1);
    const next=schedule.forComposition();next();await tick();
    expect(start).toHaveBeenCalledTimes(1);
    recovery=true;next();next();await tick();
    expect(start).toHaveBeenCalledTimes(2);
    const third=schedule.forComposition();third();third();await tick();
    expect(start).toHaveBeenCalledTimes(3);
    recovery=false;schedule.forComposition()();await tick();
    expect(start).toHaveBeenCalledTimes(3);
  });
  it("does not dispatch recovery after privacy, phase or owner revocation",async()=>{
    let stopped=false,recovery=true;
    const start=vi.fn(async()=>{});
    const schedule=createOptionalCaptureSchedule(start,()=>stopped,()=>recovery);
    schedule.forComposition()();await tick();
    const next=schedule.forComposition();next();recovery=false;
    await tick();expect(start).toHaveBeenCalledTimes(1);
    recovery=true;schedule.forComposition()();stopped=true;
    await tick();expect(start).toHaveBeenCalledTimes(1);
  });
});


it("does not admit an old sensor release while privacy or visibility forbids recovery",async()=>{
  let allow=true;
  let finish!:()=>void;
  const receipt=new Promise<void>(resolve=>{finish=resolve;});
  const old=vi.fn(()=>receipt);
  let previous:(()=>Promise<void>)|undefined=old;
  const start=vi.fn(async()=>{});
  const admission=createOptionalCaptureAdmission({
    previousClose:()=>previous,
    confirmPreviousClose:close=>{if(previous!==close)return false;previous=undefined;return true;},
    start,cancelled:()=>false,canRecover:()=>allow,
  });
  const pending=admission.start();await tick();
  allow=false;finish();await pending;
  expect(previous).toBe(old);expect(start).not.toHaveBeenCalled();
  await admission.start();expect(old).toHaveBeenCalledTimes(1);
  allow=true;await admission.start();
  expect(previous).toBeUndefined();expect(start).toHaveBeenCalledTimes(1);
});

describe("early recognition is independent of first-sound admission",()=>{
  const healthy={lowMemory:false,powerSaveMode:false,thermalStatus:1,battery:80};
  it("requires complete healthy evidence, not optimistic defaults",()=>{
    expect(allowsEarlyCapture(healthy)).toBe(true);
    for(const health of [null,{}, {...healthy,lowMemory:true},{...healthy,powerSaveMode:true},
      {...healthy,battery:39},{...healthy,battery:101},{...healthy,thermalStatus:2},
      {...healthy,thermalStatus:NaN},{...healthy,lowMemory:undefined}]){
      expect(allowsEarlyCapture(health)).toBe(false);
    }
  });
  it("does not block music and shares one capture schedule with hardware fallback",async()=>{
    let release!:(health:typeof healthy)=>void;
    const health=new Promise<typeof healthy>(resolve=>{release=resolve;});
    const start=vi.fn(async()=>{});
    const schedule=createOptionalCaptureSchedule(start,()=>false,()=>false);
    const first=schedule.forComposition();
    const read=vi.fn(()=>health);
    const probe=createEarlyCaptureProbe({eligible:()=>true,readHealth:read,
      microphoneGranted:async()=>true,start:first});
    expect(probe()).toBeUndefined();probe();
    await tick();expect(read).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    first();await tick();expect(start).toHaveBeenCalledTimes(1);
    release(healthy);await tick();expect(start).toHaveBeenCalledTimes(1);
  });
  it("starts early once only after a granted microphone and healthy receipt",async()=>{
    const start=vi.fn(),read=vi.fn(async()=>healthy);
    const probe=createEarlyCaptureProbe({eligible:()=>true,readHealth:read,
      microphoneGranted:async()=>true,start});
    probe();probe();await tick();
    expect(read).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("rejects denied, expired, revoked and failed probes without blocking fallback",async()=>{
    for(const mode of ["denied","late","revoked","failure"]){
      let allowed=true,now=0;
      const start=vi.fn();
      const probe=createEarlyCaptureProbe({eligible:()=>allowed,clock:()=>now,
        readHealth:async()=>{
          if(mode==="late")now=2001;
          if(mode==="revoked")allowed=false;
          if(mode==="failure")throw Error("no data");
          return healthy;
        },microphoneGranted:async()=>mode!=="denied",start});
      probe();await tick();expect(start,mode).not.toHaveBeenCalled();
    }
  });
});


it("requires genuine warm-cache and stricter available RAM, battery and thermal evidence before early YAMNet",()=>{
  const healthy={lowMemory:false,powerSaveMode:false,thermalStatus:0,battery:80,ramMb:2048};
  expect(allowsWarmEarlyMicrophone(healthy,true)).toBe(true);
  expect(allowsWarmEarlyMicrophone(healthy,false)).toBe(false);
  for(const health of [null,{}, {...healthy,ramMb:2047},{...healthy,ramMb:NaN},{...healthy,thermalStatus:1},{...healthy,battery:49},{...healthy,powerSaveMode:true},{...healthy,lowMemory:true}])
    expect(allowsWarmEarlyMicrophone(health,true)).toBe(false);
});


it("admits only explicit cold-cache recognition with ample headroom and confirmed pressure capability",()=>{
  const healthy={lowMemory:false,powerSaveMode:false,thermalStatus:0,battery:70,ramMb:4096};
  expect(allowsColdEarlyMicrophone(healthy,true,true,45_000)).toBe(true);
  expect(allowsColdEarlyMicrophone(healthy,false,true,45_000)).toBe(false);
  expect(allowsColdEarlyMicrophone(healthy,true,false,45_000)).toBe(false);
  for(const remaining of [44_999,0,NaN,Infinity])expect(allowsColdEarlyMicrophone(healthy,true,true,remaining)).toBe(false);
  for(const health of [null,{}, {...healthy,ramMb:4095},{...healthy,ramMb:Infinity},{...healthy,battery:69},{...healthy,thermalStatus:1},{...healthy,powerSaveMode:true},{...healthy,lowMemory:true}])
    expect(allowsColdEarlyMicrophone(health,true,true,45_000)).toBe(false);
});
