import {describe,it,expect,vi,afterEach} from "vitest";
const native=vi.hoisted(()=>({
  status:vi.fn(async()=>({microphoneGranted:true,activityGranted:true,stepsSupported:true,yamnetIncluded:true})),
  setInputPreference:vi.fn(async()=>({selected:"auto"})),
  actualMicrophone:vi.fn(async()=>({active:true,routeConfirmed:true,inputCategory:"phone" as "phone"|"headset"|"unknown",name:"mic",kind:"builtin",output:"unknown"})),
  startAnalysis:vi.fn(async()=>({started:true,captureEpoch:1})),
  routeListener:null as null|((event:{captureStopped:boolean;captureEpoch:number})=>void),
  yamnetListener:null as null|((event:{label:string;confidence:number;timestamp:number;source:string;routeGeneration:number;captureEpoch?:number})=>void),
  startSteps:vi.fn(async()=>({started:true,stepCaptureEpoch:1000})),
  stepEndListener:null as null|((event:{stepCaptureEpoch:number})=>void),
  foregroundListener:null as null|((event:{revision:number;foreground:boolean})=>void),
  sensorForeground:vi.fn(async()=>({revision:1,foreground:true})),
  stepListener:null as null|((event:{stepCaptureEpoch:number;timestamp:number;sensor:string})=>void),
  stopAnalysis:vi.fn(async()=>({stopped:true})),
  stopMicrophoneProbe:vi.fn(async()=>({stopped:true})),
  stopSteps:vi.fn(async()=>({stopped:true})),
  beforeDispatch:vi.fn<(timeoutMs:number)=>void>(),
  addListener:vi.fn(async(_event:string,listener:(event:{captureStopped:boolean;captureEpoch:number})=>void)=>{
    if(_event==="sensorForegroundChanged"){
      const callback=listener as unknown as NonNullable<typeof native.foregroundListener>;
      native.foregroundListener=callback;
      return {remove:async()=>{if(native.foregroundListener===callback)native.foregroundListener=null;}};
    }
    if(_event==="stepCaptureEnded"){
      const callback=listener as unknown as NonNullable<typeof native.stepEndListener>;
      native.stepEndListener=callback;
      return {remove:async()=>{if(native.stepEndListener===callback)native.stepEndListener=null;}};
    }
    if(_event==="yamnet"){
      const callback=listener as unknown as NonNullable<typeof native.yamnetListener>;
      native.yamnetListener=callback;
      return {remove:async()=>{if(native.yamnetListener===callback)native.yamnetListener=null;}};
    }
    if(_event==="step"){
      const callback=listener as unknown as NonNullable<typeof native.stepListener>;
      native.stepListener=callback;
      return {remove:async()=>{if(native.stepListener===callback)native.stepListener=null;}};
    }
    native.routeListener=listener;
    return {remove:async()=>{if(native.routeListener===listener)native.routeListener=null;}};
  }),
}));
vi.mock("@capacitor/core",()=>({Capacitor:{getPlatform:()=>"android"},registerPlugin:()=>native}));
vi.mock("../lib/sw/native-call-deadline",async(importOriginal)=>{
  const real=await importOriginal<typeof import("../lib/sw/native-call-deadline")>();
  return {...real,withNativeDeadline:<T>(work:()=>Promise<T>,timeoutMs:number)=>
    real.withNativeDeadline(()=>{native.beforeDispatch(timeoutMs);return work();},timeoutMs)};
});
import {getAdapters,registerAdapters,type Result} from "../lib/sw/engine";
import {installNativeSensorAdapters,stopSensorDiagnostics,observeRawSound} from "../lib/sw/native-sensors";
import {DEFAULT_SETTINGS,getSettingsSnapshot,updateSettings} from "../lib/sw/settings";

const previous=getAdapters(),saved=getSettingsSnapshot();
afterEach(async()=>{
  native.beforeDispatch.mockReset();
  native.setInputPreference.mockReset().mockResolvedValue({selected:"auto"});
  native.actualMicrophone.mockReset().mockResolvedValue({active:true,routeConfirmed:true,inputCategory:"phone",name:"mic",kind:"builtin",output:"unknown"});
  native.startAnalysis.mockReset().mockResolvedValue({started:true,captureEpoch:10000});
  native.startSteps.mockReset().mockResolvedValue({started:true,stepCaptureEpoch:1000});
  native.stopAnalysis.mockReset().mockResolvedValue({stopped:true});
  native.stopMicrophoneProbe.mockReset().mockResolvedValue({stopped:true});
  native.stopSteps.mockReset().mockResolvedValue({stopped:true});
  native.routeListener=null;
  native.yamnetListener=null;
  native.stepEndListener=null;
  native.foregroundListener=null;
  native.sensorForeground.mockReset().mockResolvedValue({revision:1,foreground:true});
  native.stepListener=null;
  await stopSensorDiagnostics();
  registerAdapters(previous);
  updateSettings(()=>saved);
  vi.clearAllMocks();
});
function adapters(){
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  installNativeSensorAdapters();
  return getAdapters();
}
describe("independent Android live sensor commands",()=>{
  it("does not cancel microphone admission when steps are requested",async()=>{
    const a=adapters();
    const mic=a.environment.startCapture();
    const steps=a.activity.startCapture!();
    expect(await mic).toMatchObject({ok:true});
    expect(await steps).toMatchObject({ok:true});
    expect(native.startAnalysis).toHaveBeenCalledTimes(1);
    expect(native.startSteps).toHaveBeenCalledTimes(1);
  });
  it("does not cancel pending steps when only microphone is stopped",async()=>{
    const a=adapters();
    const steps=a.activity.startCapture!();
    const micStop=a.environment.stopCapture();
    expect(await steps).toMatchObject({ok:true});
    expect(await micStop).toMatchObject({ok:true});
    expect(native.stopSteps).not.toHaveBeenCalled();
  });
  it("full privacy stop still cancels both pending starts",async()=>{
    const a=adapters();
    const mic=a.environment.startCapture();
    const steps=a.activity.startCapture!();
    const stop=stopSensorDiagnostics();
    expect(await mic).toMatchObject({ok:false});
    expect(await steps).toMatchObject({ok:false});
    await stop;
    expect(native.startAnalysis).not.toHaveBeenCalled();
    expect(native.startSteps).not.toHaveBeenCalled();
    expect(native.stopMicrophoneProbe).toHaveBeenCalled();
    expect(native.stopSteps).toHaveBeenCalled();
  });
  it("failed microphone startup never stops an independent step stream",async()=>{
    const a=adapters();
    expect(await a.activity.startCapture!()).toMatchObject({ok:true});
    native.startAnalysis.mockRejectedValueOnce(Error("native mic failure"));
    expect(await a.environment.startCapture()).toMatchObject({ok:false});
    expect(native.stopAnalysis).toHaveBeenCalled();
    expect(native.stopSteps).not.toHaveBeenCalled();
  });
});


it("does not dispatch YAMNet after Stop wins inside the scheduled native call",async()=>{
  const a=adapters();
  let stop:Promise<Result>|undefined;
  native.beforeDispatch.mockImplementation(ms=>{
    if(ms===12_000){native.beforeDispatch.mockReset();stop=a.environment.stopCapture();}
  });
  expect(await a.environment.startCapture()).toMatchObject({ok:false});
  expect(native.startAnalysis).not.toHaveBeenCalled();
  expect(await stop).toMatchObject({ok:true});
  expect(native.stopSteps).not.toHaveBeenCalled();
});
it("does not dispatch step registration when privacy changes inside the scheduled native call",async()=>{
  const a=adapters();
  native.beforeDispatch.mockImplementation(ms=>{
    if(ms===8000){native.beforeDispatch.mockReset();updateSettings(s=>({...s,musicOnlyMode:true}));}
  });
  expect(await a.activity.startCapture!()).toMatchObject({ok:false});
  expect(native.startSteps).not.toHaveBeenCalled();
  expect(native.stopAnalysis).not.toHaveBeenCalled();
});


it("ignores a delayed microphone-end event from an older native capture",async()=>{
  const a=adapters();
  const ended=vi.fn();
  const dispose=a.environment.observeCaptureEnded!(ended);
  try{
    expect(await dispose.ready).toBe(true);
    native.startAnalysis.mockResolvedValue({started:true,captureEpoch:1100});
    expect(await a.environment.startCapture()).toMatchObject({ok:true});
    native.routeListener?.({captureStopped:true,captureEpoch:1099});
    expect(ended).not.toHaveBeenCalled();
    native.routeListener?.({captureStopped:true,captureEpoch:1100});
    native.routeListener?.({captureStopped:true,captureEpoch:1100});
    expect(ended).toHaveBeenCalledTimes(1);
    expect(native.stopSteps).not.toHaveBeenCalled();
  }finally{dispose();await a.environment.stopCapture();}
});
it("rejects a capture that ended before its native start receipt arrived",async()=>{
  const a=adapters();
  const ended=vi.fn(),dispose=a.environment.observeCaptureEnded!(ended);
  try{
    expect(await dispose.ready).toBe(true);
    native.startAnalysis.mockImplementationOnce(async()=>{
      native.routeListener?.({captureStopped:true,captureEpoch:1101});
      return {started:true,captureEpoch:1101};
    });
    expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
    expect(ended).not.toHaveBeenCalled();
    expect(native.stopAnalysis).toHaveBeenCalled();
    expect(native.stopSteps).not.toHaveBeenCalled();
  }finally{dispose();}
});


it("retains microphone cleanup responsibility when a cancelled native start cannot confirm release",async()=>{
  const a=adapters();
  native.startAnalysis.mockImplementationOnce(async()=>{
    updateSettings(s=>({...s,musicOnlyMode:true}));
    return {started:true,captureEpoch:1200};
  });
  native.stopAnalysis.mockResolvedValueOnce({stopped:false});
  expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.stopAnalysis).toHaveBeenCalledTimes(1);
  expect(native.stopSteps).not.toHaveBeenCalled();
  expect(await a.environment.stopCapture()).toMatchObject({ok:true});
});
it("retains motion cleanup responsibility on an unconfirmed cancelled step start",async()=>{
  const a=adapters();
  native.startSteps.mockImplementationOnce(async()=>{
    updateSettings(s=>({...s,musicOnlyMode:true}));
    return {started:true,stepCaptureEpoch:1000};
  });
  native.stopSteps.mockRejectedValueOnce(Error("no release receipt"));
  expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.stopSteps).toHaveBeenCalledTimes(1);
  expect(native.stopAnalysis).not.toHaveBeenCalled();
  expect(await a.activity.stopCapture!()).toMatchObject({ok:true});
});
it("does not mistake a delayed capture termination or duplicate route event for a new route",async()=>{
  const a=adapters(),changed=vi.fn();
  const dispose=a.router.observeInputOutputChanges(changed);
  try{
    expect(await dispose.ready).toBe(true);
    const emit=(value:unknown)=>native.routeListener?.(value as {captureStopped:boolean;captureEpoch:number});
    emit({captureStopped:false,routeGeneration:12});
    emit({captureStopped:true,captureEpoch:1100,routeGeneration:11});
    emit({captureStopped:false,routeGeneration:12});
    emit({captureStopped:false,routeGeneration:10});
    expect(changed).toHaveBeenCalledTimes(1);
    emit({captureStopped:false,routeGeneration:13});
    expect(changed).toHaveBeenCalledTimes(2);
  }finally{dispose();}
});


it("confirms motion release independently while a microphone command is pending",async()=>{
  const a=adapters();
  let release!:(value:{started:boolean;captureEpoch:number})=>void;
  native.startAnalysis.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const mic=a.environment.startCapture();
  let stop:Promise<Result>|undefined;
  try{
    for(let i=0;i<60&&!release;i++)await Promise.resolve();
    expect(release).toBeTypeOf("function");
    stop=a.activity.stopCapture!();
    expect(await stop).toMatchObject({ok:true});
    expect(native.stopSteps).toHaveBeenCalledTimes(2);
    expect(native.stopAnalysis).not.toHaveBeenCalled();
    release({started:true,captureEpoch:2000});
    expect(await mic).toMatchObject({ok:true});
  }finally{release?.({started:true,captureEpoch:2000});await mic;await stop;}
});

it("waits for a genuine physical route change instead of rejecting the old input immediately",async()=>{
  const a=adapters();
  updateSettings(s=>({...s,microphonePreference:"headset",autoAudioRouting:true}));
  native.setInputPreference.mockResolvedValueOnce({selected:"headset"});
  native.actualMicrophone.mockResolvedValueOnce({active:true,routeConfirmed:true,inputCategory:"phone",name:"phone",kind:"builtin",output:"unknown"})
    .mockResolvedValueOnce({active:true,routeConfirmed:true,inputCategory:"headset",name:"headset",kind:"wired",output:"unknown"});
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try{
    const choosing=a.router.chooseBestSupportedRoute();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(150);
    expect(await choosing).toMatchObject({ok:true});
    expect(native.actualMicrophone).toHaveBeenCalledTimes(2);
  }finally{vi.useRealTimers();}
});

it("does not confirm a route after a newer preference or privacy revocation",async()=>{
  const a=adapters();
  updateSettings(s=>({...s,microphonePreference:"headset",autoAudioRouting:true}));
  native.setInputPreference.mockResolvedValueOnce({selected:"headset"});
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try{
    const choosing=a.router.chooseBestSupportedRoute();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
    updateSettings(s=>({...s,musicOnlyMode:true}));
    await vi.advanceTimersByTimeAsync(150);
    expect(await choosing).toMatchObject({ok:false});
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
  }finally{vi.useRealTimers();}
});

it("bounds repeated mismatching physical route samples to four seconds",async()=>{
  const a=adapters();
  updateSettings(s=>({...s,microphonePreference:"headset",autoAudioRouting:true}));
  native.setInputPreference.mockResolvedValueOnce({selected:"headset"});
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try{
    const choosing=a.router.chooseBestSupportedRoute();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await choosing).toMatchObject({ok:false});
    expect(native.actualMicrophone.mock.calls.length).toBeGreaterThan(1);
    expect(native.actualMicrophone.mock.calls.length).toBeLessThanOrEqual(28);
  }finally{vi.useRealTimers();}
});


it("cancels a pending read-only route observation without waiting for the vendor receipt",async()=>{
  const a=adapters(),controller=new AbortController();
  let finish!:()=>void;
  native.actualMicrophone.mockImplementationOnce(()=>new Promise(resolve=>{
    finish=()=>resolve({active:true,routeConfirmed:true,inputCategory:"phone",name:"mic",kind:"builtin",output:"unknown"});
  }));
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try{
    const choosing=a.router.chooseBestSupportedRoute(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(await choosing).toMatchObject({ok:false});
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
  }finally{controller.abort();finish?.();vi.useRealTimers();}
});

it("cancels route polling delay without scheduling another native read",async()=>{
  const a=adapters(),controller=new AbortController();
  updateSettings(s=>({...s,microphonePreference:"headset",autoAudioRouting:true}));
  native.setInputPreference.mockResolvedValueOnce({selected:"headset"});
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try{
    const choosing=a.router.chooseBestSupportedRoute(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(native.actualMicrophone).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(await choosing).toMatchObject({ok:false});
    expect(vi.getTimerCount()).toBe(0);
  }finally{controller.abort();vi.useRealTimers();}
});


it("starts real movement while YAMNet startup is pending and keeps full privacy cleanup exclusive",async()=>{
  const a=adapters();
  let finish!:(value:{started:boolean;captureEpoch:number})=>void;
  native.startAnalysis.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const mic=a.environment.startCapture();
  let stopping:Promise<void>|undefined;
  try{
    for(let i=0;i<80&&!finish;i++)await Promise.resolve();
    expect(finish).toBeTypeOf("function");
    expect(await a.activity.startCapture!()).toMatchObject({ok:true});
    expect(native.startSteps).toHaveBeenCalledTimes(1);
    stopping=stopSensorDiagnostics();
    const later=a.activity.startCapture!();
    for(let i=0;i<20;i++)await Promise.resolve();
    expect(native.startSteps).toHaveBeenCalledTimes(1);
    finish({started:true,captureEpoch:3000});
    expect(await mic).toMatchObject({ok:false});
    await stopping;
    expect(await later).toMatchObject({ok:true});
    expect(native.startSteps).toHaveBeenCalledTimes(2);
  }finally{finish?.({started:true,captureEpoch:3000});await mic;await stopping;}
});

it("ignores older motion termination and revokes the matching native owner only once",async()=>{
  const a=adapters(),ended=vi.fn();
  const dispose=a.activity.observeCaptureEnded!(ended);
  try{
    expect(await dispose.ready).toBe(true);
    native.startSteps.mockResolvedValueOnce({started:true,stepCaptureEpoch:100});
    expect(await a.activity.startCapture!()).toMatchObject({ok:true});
    native.stepEndListener?.({stepCaptureEpoch:99});
    expect(ended).not.toHaveBeenCalled();
    native.stepEndListener?.({stepCaptureEpoch:100});
    native.stepEndListener?.({stepCaptureEpoch:100});
    expect(ended).toHaveBeenCalledTimes(1);
    expect(native.stopAnalysis).not.toHaveBeenCalled();
  }finally{dispose();await a.activity.stopCapture!();}
});

it("rejects motion startup if Android revokes it before the receipt",async()=>{
  const a=adapters(),dispose=a.activity.observeCaptureEnded!(()=>{});
  try{
    expect(await dispose.ready).toBe(true);
    native.startSteps.mockImplementationOnce(async()=>{
      native.stepEndListener?.({stepCaptureEpoch:101});
      return {started:true,stepCaptureEpoch:101};
    });
    expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
    expect(native.stopSteps).toHaveBeenCalled();
    expect(native.stopAnalysis).not.toHaveBeenCalled();
  }finally{dispose();}
});

it("rejects previous capture step evidence even with a current timestamp",async()=>{
  const a=adapters(),ended=a.activity.observeCaptureEnded!(()=>{});
  const observed=vi.fn(),dispose=a.activity.observeWalkingRunningTransportRest(observed);
  const now=Date.now();
  try{
    await ended.ready;await dispose.ready;
    native.startSteps.mockResolvedValueOnce({started:true,stepCaptureEpoch:102});
    expect(await a.activity.startCapture!()).toMatchObject({ok:true});
    const emit=(epoch:number,offset:number)=>native.stepListener?.({stepCaptureEpoch:epoch,timestamp:now-3000+offset,sensor:"TYPE_STEP_DETECTOR"});
    for(let i=0;i<6;i++)emit(101,i*500);
    expect(observed).not.toHaveBeenCalled();
    for(let i=0;i<6;i++)emit(102,i*500);
    expect(observed).toHaveBeenCalled();
    observed.mockClear();
    native.stepEndListener?.({stepCaptureEpoch:102});
    emit(102,3000);
    expect(observed).not.toHaveBeenCalled();
  }finally{dispose();ended();await a.activity.stopCapture!();}
});

it("uses the newest native Activity event rather than a delayed initial snapshot",async()=>{
  const a=adapters(),changed=vi.fn();
  let finish!:(value:{revision:number;foreground:boolean})=>void;
  native.sensorForeground.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const dispose=a.permissions.observeSensorForeground!(changed);
  try{
    for(let i=0;i<80&&!finish;i++)await Promise.resolve();
    expect(finish).toBeTypeOf("function");
    native.foregroundListener?.({revision:3,foreground:false});
    finish({revision:2,foreground:true});
    expect(await dispose.ready).toBe(true);
    expect(changed.mock.calls).toEqual([[false]]);
    native.foregroundListener?.({revision:3,foreground:true});
    native.foregroundListener?.({revision:4,foreground:true});
    expect(changed.mock.calls).toEqual([[false],[true]]);
  }finally{finish?.({revision:2,foreground:true});dispose();}
});
it("ignores queued step data immediately when global privacy stop revokes its command",async()=>{
  const a=adapters(),observed=vi.fn();
  const dispose=a.activity.observeWalkingRunningTransportRest(observed);
  try{
    await dispose.ready;
    native.startSteps.mockResolvedValueOnce({started:true,stepCaptureEpoch:1000});
    expect(await a.activity.startCapture!()).toMatchObject({ok:true});
    const now=Date.now();
    const stopping=stopSensorDiagnostics();
    for(let i=0;i<6;i++)native.stepListener?.({stepCaptureEpoch:1000,timestamp:now-3000+i*500,sensor:"TYPE_STEP_DETECTOR"});
    expect(observed).not.toHaveBeenCalled();
    await stopping;
  }finally{dispose();}
});


it("retains unconfirmed diagnostic microphone release without blocking independent movement",async()=>{
  const a=adapters();
  native.stopMicrophoneProbe.mockResolvedValue({stopped:false});
  await stopSensorDiagnostics();
  expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startAnalysis).not.toHaveBeenCalled();
  expect(await a.activity.startCapture!()).toMatchObject({ok:true});
  native.stopMicrophoneProbe.mockResolvedValue({stopped:true});
  expect(await a.environment.startCapture()).toMatchObject({ok:true});
  expect(native.startAnalysis).toHaveBeenCalledTimes(1);
});

it("requires the ordered diagnostic motion stop receipt, not the earlier positive response",async()=>{
  const a=adapters();
  native.stopSteps.mockResolvedValueOnce({stopped:true}).mockResolvedValue({stopped:false});
  await stopSensorDiagnostics();
  expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startSteps).not.toHaveBeenCalled();
  expect(await a.environment.startCapture()).toMatchObject({ok:true});
  native.stopSteps.mockResolvedValue({stopped:true});
  expect(await a.activity.startCapture!()).toMatchObject({ok:true});
  expect(native.startSteps).toHaveBeenCalledTimes(1);
});


it("requires ordered live microphone release before another capture without blocking movement",async()=>{
  const a=adapters();
  native.startAnalysis.mockResolvedValue({started:true,captureEpoch:9000});
  expect(await a.environment.startCapture()).toMatchObject({ok:true});
  native.stopAnalysis.mockResolvedValueOnce({stopped:true}).mockResolvedValueOnce({stopped:false});
  expect(await a.environment.stopCapture()).toMatchObject({ok:false});
  native.stopMicrophoneProbe.mockResolvedValue({stopped:false});
  expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startAnalysis).toHaveBeenCalledTimes(1);
  expect(await a.activity.startCapture!()).toMatchObject({ok:true});
  native.stopMicrophoneProbe.mockResolvedValue({stopped:true});
  native.startAnalysis.mockResolvedValue({started:true,captureEpoch:9001});
  expect(await a.environment.startCapture()).toMatchObject({ok:true});
  expect(native.startAnalysis).toHaveBeenCalledTimes(2);
});

it("keeps live motion ownership after a rejected ordered stop and permits confirmed recovery",async()=>{
  const a=adapters();
  native.startSteps.mockResolvedValue({started:true,stepCaptureEpoch:9000});
  expect(await a.activity.startCapture!()).toMatchObject({ok:true});
  native.stopSteps.mockResolvedValueOnce({stopped:true}).mockRejectedValueOnce(Error("release failed"));
  expect(await a.activity.stopCapture!()).toMatchObject({ok:false});
  native.stopSteps.mockResolvedValue({stopped:false});
  expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startSteps).toHaveBeenCalledTimes(1);
  native.startAnalysis.mockResolvedValue({started:true,captureEpoch:9002});
  expect(await a.environment.startCapture()).toMatchObject({ok:true});
  native.stopSteps.mockResolvedValue({stopped:true});
  native.startSteps.mockResolvedValue({started:true,stepCaptureEpoch:9001});
  expect(await a.activity.startCapture!()).toMatchObject({ok:true});
});

it("does not treat a negative native start as confirmed absence of microphone ownership",async()=>{
  const a=adapters();
  native.startAnalysis.mockResolvedValueOnce({started:false,captureEpoch:0});
  native.stopAnalysis.mockResolvedValueOnce({stopped:false});
  expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
  native.stopMicrophoneProbe.mockResolvedValue({stopped:false});
  expect(await a.environment.startCapture()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startAnalysis).toHaveBeenCalledTimes(1);
});

it("retains uncertain ownership when motion start and cleanup both reject",async()=>{
  const a=adapters();
  native.startSteps.mockRejectedValueOnce(Error("uncertain startup"));
  native.stopSteps.mockRejectedValueOnce(Error("uncertain cleanup"));
  expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
  native.stopSteps.mockResolvedValue({stopped:false});
  expect(await a.activity.startCapture!()).toMatchObject({ok:false,code:"ERROR"});
  expect(native.startSteps).toHaveBeenCalledTimes(1);
});


it("admits musical ambient evidence only for the current confirmed microphone capture",async()=>{
  const a=adapters(),observed=vi.fn();
  const dispose=a.environment.observeEnvironment(observed);
  const now=Date.now();
  const emit=(epoch:number|undefined,offset:number,routeGeneration=5)=>native.yamnetListener?.({label:"Rain",confidence:.95,timestamp:now-4000+offset,source:"phoneMic",routeGeneration,...(epoch===undefined?{}:{captureEpoch:epoch})});
  try{
    expect(await dispose.ready).toBe(true);
    emit(19999,0);emit(19999,800);
    expect(observed).not.toHaveBeenCalled();
    native.startAnalysis.mockResolvedValueOnce({started:true,captureEpoch:20000});
    expect(await a.environment.startCapture()).toMatchObject({ok:true});
    emit(19999,900,999);emit(19999,1700,999);emit(undefined,1800,999);
    expect(observed).not.toHaveBeenCalled();
    emit(20000,2000);emit(20000,2800);
    expect(observed).toHaveBeenCalledTimes(1);
    observed.mockClear();
    const stopping=a.environment.stopCapture();
    emit(20000,3000);emit(20000,3800);
    expect(observed).not.toHaveBeenCalled();
    await stopping;
  }finally{dispose();await a.environment.stopCapture();}
});

it("keeps raw diagnostic YAMNet observations available without admitting them into live music",async()=>{
  adapters();
  const observed=vi.fn(),dispose=observeRawSound(observed);
  try{
    expect(await dispose.ready).toBe(true);
    native.yamnetListener?.({label:"Rain",confidence:.9,timestamp:Date.now(),source:"phoneMic",routeGeneration:1,captureEpoch:50});
    expect(observed).toHaveBeenCalledTimes(1);
  }finally{dispose();}
});
