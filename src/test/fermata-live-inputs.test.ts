import {describe,it,expect,vi,afterEach} from "vitest";
import {getAdapters,registerAdapters,type EnvironmentEvent,type Result} from "../lib/sw/engine";
import {getSettingsSnapshot,updateSettings,DEFAULT_SETTINGS,migrateSettings} from "../lib/sw/settings";
import {createLiveFermataInputs,type FermataLiveControls} from "../lib/sw/fermata-live-inputs";
import {AdaptiveMidiSource} from "../lib/sw/adaptive-midi-source";
import {trackMusicCatalogMutation,publishCommittedMusic} from "../lib/sw/music-catalog-refresh";
const previous=getAdapters();
const saved=getSettingsSnapshot();
const ok=():Result=>({ok:true,value:undefined});
afterEach(()=>{registerAdapters(previous);updateSettings(()=>saved);vi.restoreAllMocks();});
describe("live musical context lifecycle",()=>{
  it("fences prepared music on confirmed favorite changes without opening either sensor",async()=>{
    const startMic=vi.fn(async()=>ok()),startMotion=vi.fn(async()=>ok());
    registerAdapters({environment:{...previous.environment,startCapture:startMic},activity:{...previous.activity,startCapture:startMotion}});
    const live=createLiveFermataInputs(()=>[]);
    try{
      live.activateMusic();
      const initial=live.inputs.revision();
      await trackMusicCatalogMutation(Promise.resolve({ok:false}),true);
      await trackMusicCatalogMutation(Promise.resolve({ok:true}));
      publishCommittedMusic();
      expect(live.inputs.revision()).toBe(initial);
      await trackMusicCatalogMutation(Promise.resolve({ok:true}),true);
      expect(live.inputs.revision()).toBe(initial+1);
      updateSettings(s=>({...s,speed:s.speed===3?2:3}));
      expect(live.inputs.revision()).toBe(initial+2);
      expect(startMic).not.toHaveBeenCalled();
      expect(startMotion).not.toHaveBeenCalled();
    }finally{await live.close();}
  });
  it("starts with user preferences and does not need either sensor permission",async()=>{
    vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
    updateSettings(()=>({...DEFAULT_SETTINGS,speed:2}));
    registerAdapters({environment:{...previous.environment,startCapture:async()=>({ok:false,code:"PERMISSION_DENIED",message:"denied"})},
      activity:{...previous.activity,startCapture:async()=>({ok:false,code:"UNAVAILABLE",message:"absent"})}});
    const live=createLiveFermataInputs(()=>[]);
    try{
      expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"unknown",tempoBpm:114,stepPulseBpm:null});
      await live.startCapture();
      expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"unknown",tempoBpm:114,stepPulseBpm:null});
    }finally{await live.close();}
  });
  it("rejects previous evidence after rapid privacy toggle and waits for a fresh capture",async()=>{
    vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
    updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
    let emit:(e:EnvironmentEvent)=>void=()=>{};
    let release:()=>void=()=>{};
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const stop=vi.fn(async()=>{await gate;return ok();});
    registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop,
      observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
    const live=createLiveFermataInputs(()=>[]);
    const rain=()=>emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    try{
      await live.startCapture();rain();
      expect(live.inputs.currentPlan().atmosphere).toBe("rain");
      updateSettings(s=>({...s,musicOnlyMode:true}));
      updateSettings(s=>({...s,musicOnlyMode:false}));rain();
      expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
      release();
    }finally{release();await live.close();}
    expect(stop).toHaveBeenCalled();
  });
});

it("revokes observations immediately on close even if Android has not acknowledged stop",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  let release:()=>void=()=>{};
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const stop=vi.fn(async()=>{await gate;return ok();});
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop,
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  const rain=()=>emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
  try{
    await live.startCapture();rain();
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    const closing=live.close();
    expect(live.close()).toBe(closing);
    rain();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    release();
    await closing;
    expect(stop).toHaveBeenCalledTimes(1);
  }finally{release();await live.close();}
});

it("locks only confirmed atmosphere, fences explicit commands and revokes them on close",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  let commands:FermataLiveControls|undefined;
  const publish=vi.fn((c:FermataLiveControls)=>{commands=c;});
  const live=createLiveFermataInputs(()=>[],publish);
  try{
    expect(publish).not.toHaveBeenCalled();
    await live.startCapture();
    const controls=commands!;
    expect(publish).toHaveBeenCalledTimes(1);
    expect(await controls.lockAtmosphere(true)).toMatchObject({ok:false});
    expect(live.inputs.revision()).toBe(0);
    emit({label:"rain",confidence:.99,timestamp:1000,source:"phoneMic"});
    expect(await controls.toggleAtmosphereLock?.()).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(1);
    clock.mockReturnValue(40000);
    emit({label:"traffic",confidence:.99,timestamp:40000,source:"phoneMic"});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"rain",lockedAtmosphere:true});
    expect(await controls.lockAtmosphere(true)).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(1);
    expect(await controls.toggleAtmosphereLock?.()).toMatchObject({ok:true});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"unknown",lockedAtmosphere:false});
    expect(live.inputs.revision()).toBe(2);
    expect(await controls.requestNextVariation({...getSettingsSnapshot(),speed:3})).toMatchObject({ok:false});
    expect(await controls.requestNextVariation(getSettingsSnapshot())).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(3);
    await live.close();
    expect(await controls.requestNextVariation(getSettingsSnapshot())).toMatchObject({ok:false});
    expect(await controls.lockAtmosphere(true)).toMatchObject({ok:false});
  }finally{await live.close();}
});
it("fences old microphone observations while the selected route changes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  const choose=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}},router:{...previous.router,chooseBestSupportedRoute:choose}});
  const live=createLiveFermataInputs(()=>[]);
  const rain=()=>emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
  try{
    await live.startCapture();rain();
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    rain();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  }finally{await live.close();}
});
it("retains failed sensor cleanup and retries it without accepting old observations",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  const stop=vi.fn<()=>Promise<Result>>().mockResolvedValueOnce({ok:false,code:"TIMEOUT",message:"unknown"}).mockResolvedValue(ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop,
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  await live.startCapture();
  await expect(live.close()).rejects.toThrow("не подтвердил освобождение");
  emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
  expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  await live.close();
  expect(stop).toHaveBeenCalledTimes(2);
});
it("does not treat an ambiguous sensor start as permission to accept evidence",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  const stop=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>({ok:false,code:"TIMEOUT",message:"unknown"}),stopCapture:stop,
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    expect(stop).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
});
it("a failed optional step start does not stop a confirmed microphone stream",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  const stopMic=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stopMic,
    observeEnvironment:cb=>{emit=cb;return ()=>{};}},
    activity:{...previous.activity,startCapture:async()=>({ok:false,code:"TIMEOUT",message:"unknown"}),stopCapture:stopSteps}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(stopSteps).toHaveBeenCalledTimes(1);
    expect(stopMic).not.toHaveBeenCalled();
    emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
  }finally{await live.close();}
  expect(stopMic).toHaveBeenCalledTimes(1);
});
it("revokes previously prepared sensor context on visibility loss without restarting baseline music",async()=>{
  const visibility=vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    const revision=live.inputs.revision();
    emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.revision()).toBe(revision);
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(live.inputs.revision()).toBe(revision+1);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(live.inputs.revision()).toBe(revision+1);
  }finally{await live.close();}
});
it("revokes old step-conditioned music once on confirmed rest and accepts fresh walking evidence",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false,activityMode:"auto"}));
  type Motion=Parameters<Parameters<typeof previous.activity.observeWalkingRunningTransportRest>[0]>[0];
  let emit:(event:Motion)=>void=()=>{};
  registerAdapters({activity:{...previous.activity,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeWalkingRunningTransportRest:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    const revision=live.inputs.revision();
    emit({activity:"walking",confidence:.99,bpm:120,timestamp:1000});
    expect(live.inputs.currentPlan().stepPulseBpm).toBe(120);
    expect(live.inputs.revision()).toBe(revision);
    clock.mockReturnValue(2000);
    emit({activity:"rest",confidence:.9,timestamp:2000});
    expect(live.inputs.currentPlan().stepPulseBpm).toBeNull();
    expect(live.inputs.revision()).toBe(revision+1);
    clock.mockReturnValue(3000);
    emit({activity:"rest",confidence:.9,timestamp:3000});
    emit({activity:"walking",confidence:.99,bpm:120,timestamp:1500});
    expect(live.inputs.revision()).toBe(revision+1);
    expect(live.inputs.currentPlan().stepPulseBpm).toBeNull();
    emit({activity:"walking",confidence:.99,bpm:108,timestamp:3000});
    // Equal timestamps are not new evidence.
    expect(live.inputs.currentPlan().stepPulseBpm).toBeNull();
    clock.mockReturnValue(4000);
    emit({activity:"walking",confidence:.99,bpm:108,timestamp:4000});
    expect(live.inputs.currentPlan().stepPulseBpm).toBe(108);
    expect(live.inputs.revision()).toBe(revision+1);
  }finally{await live.close();}
});
it("undoes only a recent confirmed atmosphere once and fences old unplayed music",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false,environmentReaction:"strong"}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  let commands:FermataLiveControls|undefined;
  const live=createLiveFermataInputs(()=>[],c=>{commands=c;});
  try{
    await live.startCapture();
    expect(await commands!.undoAtmosphereChange()).toMatchObject({ok:false});
    emit({label:"rain",confidence:.99,timestamp:1000,source:"phoneMic"});
    clock.mockReturnValue(14000);
    emit({label:"traffic",confidence:.99,timestamp:14000,source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("traffic");
    const revision=live.inputs.revision();
    expect(await commands!.undoAtmosphereChange()).toMatchObject({ok:true});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    expect(live.inputs.revision()).toBe(revision+1);
    expect(await commands!.undoAtmosphereChange()).toMatchObject({ok:false});
    clock.mockReturnValue(31001);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    expect(await commands!.undoAtmosphereChange()).toMatchObject({ok:false});
    await live.close();
    expect(await commands!.undoAtmosphereChange()).toMatchObject({ok:false});
  }finally{await live.close();}
});
it("does not lock expired observations or restart analysis in music-only mode",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  let commands:FermataLiveControls|undefined;
  const live=createLiveFermataInputs(()=>[],c=>{commands=c;});
  try{
    await live.startCapture();
    emit({label:"rain",confidence:.99,timestamp:1000,source:"phoneMic"});
    clock.mockReturnValue(32001);
    expect(await commands!.lockAtmosphere(true)).toMatchObject({ok:false});
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    updateSettings(s=>({...s,musicOnlyMode:true}));
    expect(await commands!.lockAtmosphere(true)).toMatchObject({ok:false});
    expect(await commands!.requestNextVariation(getSettingsSnapshot())).toMatchObject({ok:true});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"unknown",lockedAtmosphere:false});
  }finally{await live.close();}
});

it("does not turn duplicate or out-of-order bird observations into new musical evidence",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false,
    directorRules:DEFAULT_SETTINGS.directorRules.map(rule=>rule.id==="birds-melody"?{...rule,enabled:true}:rule)}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  const bird=(timestamp:number)=>emit({label:"nature",rawLabel:"Bird",confidence:.99,timestamp,source:"phoneMic"});
  try{
    await live.startCapture();
    clock.mockReturnValue(3000);
    bird(3000);bird(1500);bird(3000);
    expect(live.inputs.currentPlan().directorEffects).not.toContain("brighter-melody");
    clock.mockReturnValue(3650);bird(3650);
    expect(live.inputs.currentPlan().directorEffects).toContain("brighter-melody");
  }finally{await live.close();}
});


it("revalidates a changed microphone preference even while the first capture is opening",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  let finishStart!:(r:Result)=>void;
  let finishRoute!:(r:Result)=>void;
  const start=vi.fn(()=>new Promise<Result>(resolve=>{finishStart=resolve;}));
  const route=vi.fn(()=>new Promise<Result>(resolve=>{finishRoute=resolve;}));
  registerAdapters({environment:{...previous.environment,startCapture:start,stopCapture:async()=>ok(),
    observeEnvironment:cb=>{emit=cb;return ()=>{};}},router:{...previous.router,chooseBestSupportedRoute:route}});
  const live=createLiveFermataInputs(()=>[]);
  const rain=()=>emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
  try{
    const opening=live.startCapture();
    for(let tick=0;tick<30&&!finishStart;tick++)await Promise.resolve();
    expect(start).toHaveBeenCalledTimes(1);
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    finishStart(ok());await opening;
    for(let tick=0;tick<40&&!finishRoute;tick++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);
    rain();expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    finishRoute(ok());
    for(let tick=0;tick<20;tick++)await Promise.resolve();
    rain();expect(live.inputs.currentPlan().atmosphere).toBe("rain");
  }finally{finishStart?.(ok());finishRoute?.(ok());await live.close();}
});


it("does not dispatch microphone START after a queued privacy revocation",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok()),steps=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:steps,stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    await Promise.resolve(); // reconcile has queued its actual native dispatch
    updateSettings(s=>({...s,musicOnlyMode:true}));
    await opening;
    expect(mic).not.toHaveBeenCalled();expect(steps).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  }finally{await live.close();}
});
it("starts independent movement without waiting for a microphone and revokes both on privacy change",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const steps=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  const stopMic=vi.fn(async()=>ok());
  let ready!:(value:Result)=>void;
  registerAdapters({environment:{...previous.environment,startCapture:()=>new Promise<Result>(resolve=>{ready=resolve;}),stopCapture:stopMic},
    activity:{...previous.activity,startCapture:steps,stopCapture:stopSteps}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    for(let i=0;i<30&&!ready;i++)await Promise.resolve();
    expect(ready).toBeTypeOf("function");
    for(let i=0;i<20;i++)await Promise.resolve();
    expect(steps).toHaveBeenCalledTimes(1);
    updateSettings(s=>({...s,musicOnlyMode:true}));
    for(let i=0;i<20&&!stopSteps.mock.calls.length;i++)await Promise.resolve();
    expect(stopSteps).toHaveBeenCalledTimes(1);
    ready(ok());await opening;
    expect(stopMic).toHaveBeenCalledTimes(1);
  }finally{ready?.(ok());await live.close();}
});

it("keeps the current microphone owner when an obsolete route rejection arrives",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  let rejectOld!:(error:Error)=>void;
  const stop=vi.fn(async()=>ok());
  const start=vi.fn(async()=>ok());
  const route=vi.fn()
    .mockImplementationOnce(()=>new Promise<Result>((_,reject)=>{rejectOld=reject;}))
    .mockImplementation(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:start,stopCapture:stop,
    observeEnvironment:cb=>{emit=cb;return ()=>{};}},router:{...previous.router,chooseBestSupportedRoute:route}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    for(let i=0;i<60&&!rejectOld;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    rejectOld(Error("obsolete route"));
    for(let i=0;i<80;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(2);
    expect(stop).not.toHaveBeenCalled();expect(start).toHaveBeenCalledTimes(1);
    emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
  }finally{rejectOld?.(Error("cleanup"));await live.close();}
});
it("stops capture when the current route itself fails",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const stop=vi.fn(async()=>ok());
  const route=vi.fn(async()=>{throw Error("current route failed");});
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop},
    router:{...previous.router,chooseBestSupportedRoute:route}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    for(let i=0;i<80;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);expect(stop).toHaveBeenCalledTimes(1);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  }finally{await live.close();}
});


it("keeps base music and independent movement available when native microphone observation fails",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok()),steps=vi.fn(async()=>ok());
  const dispose=vi.fn();
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,
      observeEnvironment:()=>Object.assign(dispose,{ready:Promise.resolve(false)})},
    activity:{...previous.activity,startCapture:steps,stopCapture:async()=>ok()},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(mic).not.toHaveBeenCalled();
    expect(steps).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  }finally{await live.close();}
  expect(dispose).toHaveBeenCalledTimes(1);
});
it("never opens sensors when Play is revoked before observer registration completes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let confirm!:(ready:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{confirm=resolve;});
  const mic=vi.fn(async()=>ok()),steps=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,
      observeEnvironment:()=>Object.assign(()=>{}, {ready})},
    activity:{...previous.activity,startCapture:steps,stopCapture:async()=>ok(),
      observeWalkingRunningTransportRest:()=>Object.assign(()=>{}, {ready})},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    await Promise.resolve();
    const closing=live.close();confirm(true);
    await opening;await closing;
    expect(mic).not.toHaveBeenCalled();expect(steps).not.toHaveBeenCalled();
  }finally{confirm(false);await live.close();}
});
it("does not open a microphone without a confirmed route observer",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    router:{...previous.router,observeInputOutputChanges:()=>Object.assign(()=>{}, {ready:Promise.resolve(false)})},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{await live.startCapture();expect(mic).not.toHaveBeenCalled();}
  finally{await live.close();}
});


it("continues independent movement and base music after matching microphone termination",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  let now=1000;
  vi.spyOn(Date,"now").mockImplementation(()=>now);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false,activityMode:"auto"}));
  let emit:(e:EnvironmentEvent)=>void=()=>{},ended:()=>void=()=>{};
  type Motion=Parameters<Parameters<typeof previous.activity.observeWalkingRunningTransportRest>[0]>[0];
  let step:(event:Motion)=>void=()=>{};
  const stopMic=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  const mic=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,stopCapture:stopMic,
      observeEnvironment:cb=>{emit=cb;return ()=>{};},
      observeCaptureEnded:cb=>{ended=cb;return ()=>{};}},
    activity:{...previous.activity,startCapture:async()=>ok(),stopCapture:stopSteps,
      observeWalkingRunningTransportRest:cb=>{step=cb;return ()=>{};}},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    emit({label:"rain",confidence:.99,timestamp:now,source:"phoneMic"});
    step({activity:"walking",confidence:.99,bpm:120,timestamp:now});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"rain",stepPulseBpm:120});
    const old=live.inputs.revision();
    now=2000;ended();ended(); // duplicate notification must not revoke the first cleanup
    emit({label:"rain",confidence:.99,timestamp:now,source:"phoneMic"});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"unknown",stepPulseBpm:120});
    expect(live.inputs.revision()).toBe(old+1);
    for(let i=0;i<12;i++)await Promise.resolve();
    expect(stopMic).toHaveBeenCalledTimes(1);
    expect(stopSteps).not.toHaveBeenCalled();
    expect(mic).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
});


it("does not acquire a motion adapter without a matching release command",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const start=vi.fn(async()=>ok());
  registerAdapters({activity:{startCapture:start,observeWalkingRunningTransportRest:()=>()=>{}}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(start).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().stepPulseBpm).toBeNull();
  }finally{await live.close();}
});

it("releases a late failed observer only once when Play is already closed",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let confirm!:(ready:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{confirm=resolve;});
  const dispose=vi.fn();
  const mic=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,
    observeEnvironment:()=>Object.assign(dispose,{ready})}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    await Promise.resolve();
    const closing=live.close();
    expect(dispose).toHaveBeenCalledTimes(1);
    confirm(false);
    await opening;await closing;
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mic).not.toHaveBeenCalled();
  }finally{confirm(false);await live.close();}
});

it("releases independent motion without waiting for a stale microphone after a rapid privacy toggle",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const micStop=vi.fn(async()=>{await gate;return ok();});
  const stepsStop=vi.fn(async()=>ok());
  const micStart=vi.fn(async()=>ok()),stepsStart=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:micStart,stopCapture:micStop},
    activity:{...previous.activity,startCapture:stepsStart,stopCapture:stepsStop},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(micStart).toHaveBeenCalledTimes(1);
    expect(stepsStart).toHaveBeenCalledTimes(1);
    updateSettings(s=>({...s,musicOnlyMode:true}));
    updateSettings(s=>({...s,musicOnlyMode:false}));
    for(let i=0;i<30&&!stepsStop.mock.calls.length;i++)await Promise.resolve();
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepsStop).toHaveBeenCalledTimes(1);
    expect(micStart).toHaveBeenCalledTimes(1);
    expect(stepsStart).toHaveBeenCalledTimes(1);
    release();
    await live.startCapture();
    expect(micStart).toHaveBeenCalledTimes(2);
    expect(stepsStart).toHaveBeenCalledTimes(2);
  }finally{release();await live.close();}
});


it("revokes the active route observation on Pause before waiting for sensor release",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let observed:AbortSignal|undefined;
  let finish!:(value:Result)=>void;
  const route=vi.fn((signal?:AbortSignal)=>new Promise<Result>(resolve=>{
    observed=signal;finish=resolve;
    signal?.addEventListener("abort",()=>resolve({ok:false,code:"UNAVAILABLE",message:"cancelled"}),{once:true});
  }));
  const stop=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop},
    router:{...previous.router,chooseBestSupportedRoute:route}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    for(let i=0;i<80&&!observed;i++)await Promise.resolve();
    expect(observed?.aborted).toBe(false);
    const paused=live.suspendCapture();
    expect(observed?.aborted).toBe(true);
    await paused;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
  }finally{finish?.(ok());await live.close();}
});

it("revokes the superseded route request immediately and confirms only the latest one",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const signals:AbortSignal[]=[];
  let finish!:(value:Result)=>void;
  const route=vi.fn((signal?:AbortSignal)=>{
    if(signal)signals.push(signal);
    if(signals.length>1)return Promise.resolve(ok());
    return new Promise<Result>(resolve=>{
      finish=resolve;
      signal?.addEventListener("abort",()=>resolve({ok:false,code:"UNAVAILABLE",message:"obsolete"}),{once:true});
    });
  });
  const stop=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:stop},
    router:{...previous.router,chooseBestSupportedRoute:route}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    for(let i=0;i<80&&!signals.length;i++)await Promise.resolve();
    expect(signals).toHaveLength(1);
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    expect(signals[0]?.aborted).toBe(true);
    for(let i=0;i<100&&signals.length<2;i++)await Promise.resolve();
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    expect(stop).not.toHaveBeenCalled();
  }finally{finish?.(ok());await live.close();}
});


it("releases a confirmed microphone while the independent movement START is still pending",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let finish!:(result:Result)=>void;
  const stepStart=vi.fn(()=>new Promise<Result>(resolve=>{finish=resolve;}));
  const micStop=vi.fn(async()=>ok()),stepStop=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:micStop},
    activity:{...previous.activity,startCapture:stepStart,stopCapture:stepStop},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    const starting=live.startCapture();
    for(let i=0;i<80&&!stepStart.mock.calls.length;i++)await Promise.resolve();
    expect(stepStart).toHaveBeenCalledTimes(1);
    // Independent startup permits the step callback to arrive first.
    for(let i=0;i<20;i++)await Promise.resolve();
    const closing=live.close();
    for(let i=0;i<20&&!micStop.mock.calls.length;i++)await Promise.resolve();
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepStop).not.toHaveBeenCalled();
    finish(ok());
    await starting;await closing;
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepStop).toHaveBeenCalledTimes(1);
  }finally{finish?.(ok());await live.close();}
});

it("dispatches both confirmed releases on Pause while a mutable route receipt is still pending",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let finish!:(result:Result)=>void;
  let signal:AbortSignal|undefined;
  const route=vi.fn((requestedSignal?:AbortSignal)=>{
    signal=requestedSignal;
    return new Promise<Result>(resolve=>{finish=resolve;});
  });
  const micStop=vi.fn(async()=>ok()),stepStop=vi.fn(async()=>ok());
  const micStart=vi.fn(async()=>ok()),stepStart=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:micStart,stopCapture:micStop},
    activity:{...previous.activity,startCapture:stepStart,stopCapture:stepStop},
    router:{...previous.router,chooseBestSupportedRoute:route},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    for(let i=0;i<80&&!route.mock.calls.length;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);
    const stale=live.startCapture();
    const paused=live.suspendCapture();
    expect(signal?.aborted).toBe(true);
    for(let i=0;i<20&&(!micStop.mock.calls.length||!stepStop.mock.calls.length);i++)await Promise.resolve();
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepStop).toHaveBeenCalledTimes(1);
    const resumed=live.startCapture();
    for(let i=0;i<20;i++)await Promise.resolve();
    expect(micStart).toHaveBeenCalledTimes(1);
    expect(stepStart).toHaveBeenCalledTimes(1);
    finish({ok:false,code:"ERROR",message:"obsolete"});
    await stale;await paused;await resumed;
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepStop).toHaveBeenCalledTimes(1);
    expect(micStart).toHaveBeenCalledTimes(2);
    expect(stepStart).toHaveBeenCalledTimes(2);
  }finally{finish?.(ok());await live.close();}
});


it("exposes music controls without opening sensors while previous native ownership is unresolved",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let controls:FermataLiveControls|undefined;
  const mic=vi.fn(async()=>ok()),steps=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:steps,stopCapture:async()=>ok()},
  });
  const live=createLiveFermataInputs(()=>[],value=>{controls=value;});
  try{
    live.activateMusic();
    const revision=live.inputs.revision();
    expect(await controls?.requestNextVariation(getSettingsSnapshot())).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(revision+1);
    updateSettings(s=>({...s,autoAudioRouting:!s.autoAudioRouting}));
    document.dispatchEvent(new Event("visibilitychange"));
    for(let i=0;i<20;i++)await Promise.resolve();
    expect(mic).not.toHaveBeenCalled();expect(steps).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    await live.startCapture();
    expect(mic).toHaveBeenCalledTimes(1);expect(steps).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
});

it("changes the confirmed microphone route while independent motion startup is pending",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let finish!:(result:Result)=>void;
  const motion=vi.fn(()=>new Promise<Result>(resolve=>{finish=resolve;}));
  const route=vi.fn(async()=>ok());
  const mic=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:motion,stopCapture:async()=>ok()},
    router:{...previous.router,chooseBestSupportedRoute:route},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    for(let i=0;i<80&&(!motion.mock.calls.length||!mic.mock.calls.length);i++)await Promise.resolve();
    expect(motion).toHaveBeenCalledTimes(1);
    updateSettings(x=>({...x,autoAudioRouting:!x.autoAudioRouting}));
    for(let i=0;i<80&&!route.mock.calls.length;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);
    expect(motion).toHaveBeenCalledTimes(1);
    finish(ok());await opening;
  }finally{finish?.(ok());await live.close();}
});

it("a terminated microphone releases immediately even while motion startup is pending",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let finish!:(result:Result)=>void;
  let ended=()=>{};
  let emit:(e:EnvironmentEvent)=>void=()=>{};
  const motion=vi.fn(()=>new Promise<Result>(resolve=>{finish=resolve;}));
  const micStop=vi.fn(async()=>ok()),stepStop=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:micStop,
      observeCaptureEnded:cb=>{ended=cb;return ()=>{};},observeEnvironment:cb=>{emit=cb;return ()=>{};}},
    activity:{...previous.activity,startCapture:motion,stopCapture:stepStop},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    const opening=live.startCapture();
    for(let i=0;i<80&&!motion.mock.calls.length;i++)await Promise.resolve();
    for(let i=0;i<20;i++)await Promise.resolve();
    emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    ended();ended();
    for(let i=0;i<20&&!micStop.mock.calls.length;i++)await Promise.resolve();
    expect(micStop).toHaveBeenCalledTimes(1);
    expect(stepStop).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    finish(ok());await opening;
    expect(micStop).toHaveBeenCalledTimes(1);
  }finally{finish?.(ok());await live.close();}
});

it("does not retry a denied movement sensor when only microphone routing changes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const motion=vi.fn(async():Promise<Result>=>({ok:false,code:"PERMISSION_DENIED",message:"denied"}));
  const route=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:motion,stopCapture:async()=>ok()},
    router:{...previous.router,chooseBestSupportedRoute:route},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    updateSettings(x=>({...x,autoAudioRouting:!x.autoAudioRouting}));
    for(let i=0;i<80&&!route.mock.calls.length;i++)await Promise.resolve();
    expect(route).toHaveBeenCalledTimes(1);
    expect(motion).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
});

it("revokes motion evidence on native termination without stopping the microphone",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  let now=1000;
  vi.spyOn(Date,"now").mockImplementation(()=>now);
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false,activityMode:"auto"}));
  let sound:(e:EnvironmentEvent)=>void=()=>{},ended=()=>{};
  type Motion=Parameters<Parameters<typeof previous.activity.observeWalkingRunningTransportRest>[0]>[0];
  let step:(event:Motion)=>void=()=>{};
  const micStop=vi.fn(async()=>ok()),stepStop=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:async()=>ok(),stopCapture:micStop,observeEnvironment:cb=>{sound=cb;return ()=>{};}},
    activity:{...previous.activity,startCapture:async()=>ok(),stopCapture:stepStop,
      observeCaptureEnded:cb=>{ended=cb;return ()=>{};},observeWalkingRunningTransportRest:cb=>{step=cb;return ()=>{};}},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    sound({label:"rain",confidence:.99,timestamp:now,source:"phoneMic"});
    step({activity:"walking",confidence:.99,bpm:120,timestamp:now});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"rain",stepPulseBpm:120});
    const revision=live.inputs.revision();
    now=2000;ended();ended();
    step({activity:"walking",confidence:.99,bpm:120,timestamp:now});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"rain",stepPulseBpm:null});
    expect(live.inputs.revision()).toBe(revision+1);
    for(let i=0;i<20;i++)await Promise.resolve();
    expect(stepStop).toHaveBeenCalledTimes(1);
    expect(micStop).not.toHaveBeenCalled();
  }finally{await live.close();}
});

it("does not open motion when its native termination observer fails registration",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const motion=vi.fn(async()=>ok()),mic=vi.fn(async()=>ok());
  registerAdapters({
    environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:motion,stopCapture:async()=>ok(),
      observeCaptureEnded:()=>Object.assign(()=>{},{ready:Promise.resolve(false)})},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(motion).not.toHaveBeenCalled();
    expect(mic).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
});

it("revokes and restores optional sensors on native Activity transitions even if WebView stays visible",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  let foreground:(active:boolean)=>void=()=>{};
  let sound:(e:EnvironmentEvent)=>void=()=>{};
  const mic=vi.fn(async()=>ok()),motion=vi.fn(async()=>ok());
  const stopMic=vi.fn(async()=>ok()),stopMotion=vi.fn(async()=>ok());
  registerAdapters({
    permissions:{...previous.permissions,observeSensorForeground:cb=>{foreground=cb;cb(true);return ()=>{};}},
    environment:{...previous.environment,startCapture:mic,stopCapture:stopMic,observeEnvironment:cb=>{sound=cb;return ()=>{};}},
    activity:{...previous.activity,startCapture:motion,stopCapture:stopMotion},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    sound({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    foreground(false);foreground(false);
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    foreground(true);
    for(let i=0;i<100&&mic.mock.calls.length<2;i++)await Promise.resolve();
    expect(mic).toHaveBeenCalledTimes(2);
    expect(motion).toHaveBeenCalledTimes(2);
    expect(stopMic).toHaveBeenCalledTimes(1);
    expect(stopMotion).toHaveBeenCalledTimes(1);
    await live.suspendCapture();
    foreground(false);foreground(true);
    for(let i=0;i<30;i++)await Promise.resolve();
    expect(mic).toHaveBeenCalledTimes(2);
    expect(motion).toHaveBeenCalledTimes(2);
  }finally{await live.close();}
});
it("does not start hardware without confirmed native Activity observation",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok()),motion=vi.fn(async()=>ok());
  registerAdapters({
    permissions:{...previous.permissions,observeSensorForeground:()=>Object.assign(()=>{},{ready:Promise.resolve(false)})},
    environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:motion,stopCapture:async()=>ok()},
  });
  const live=createLiveFermataInputs(()=>[]);
  try{await live.startCapture();expect(mic).not.toHaveBeenCalled();expect(motion).not.toHaveBeenCalled();}
  finally{await live.close();}
});


it("admits early motion without microphone and reuses the confirmed owner",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  const startMic=vi.fn(async()=>ok()),startSteps=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  type Motion=Parameters<Parameters<typeof previous.activity.observeWalkingRunningTransportRest>[0]>[0];
  let emit:(event:Motion)=>void=()=>{};
  registerAdapters({environment:{...previous.environment,startCapture:startMic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:startSteps,stopCapture:stopSteps,
      observeWalkingRunningTransportRest:cb=>{emit=cb;return ()=>{};}}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startEarlyMotion();expect(startSteps).not.toHaveBeenCalled();
    live.activateMusic();await live.startEarlyMotion();
    expect(startSteps).toHaveBeenCalledTimes(1);expect(startMic).not.toHaveBeenCalled();
    clock.mockReturnValue(2000);
    emit({activity:"walking",confidence:.9,bpm:120,timestamp:2000});
    expect(live.inputs.currentPlan()).toMatchObject({stepPulseBpm:120,tempoBpm:94});
    await live.startCapture();
    expect(startMic).toHaveBeenCalledTimes(1);expect(startSteps).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
  expect(stopSteps).toHaveBeenCalledTimes(1);
});
it("revokes early motion when maximum performance is disabled",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  const startMic=vi.fn(async()=>ok()),startSteps=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:startMic,stopCapture:async()=>ok()},
    activity:{...previous.activity,startCapture:startSteps,stopCapture:stopSteps}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    live.activateMusic();await live.startEarlyMotion();
    updateSettings(s=>({...s,batteryMode:"auto"}));await live.startEarlyMotion();
    expect(startSteps).toHaveBeenCalledTimes(1);expect(startMic).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().stepPulseBpm).toBeNull();
  }finally{await live.close();}
  expect(stopSteps).toHaveBeenCalled();
});


it("never infers expanded ambient consent from the old rain and wind permission",()=>{
  const legacy={...DEFAULT_SETTINGS,useOfEnvironmentSounds:"mixProcessed" as const,processedAmbientConsent:true};
  expect(migrateSettings(legacy).processedAmbientExtendedConsent).toBe(false);
  expect(migrateSettings({...legacy,processedAmbientExtendedConsent:true}).processedAmbientExtendedConsent).toBe(true);
  expect(migrateSettings({...legacy,processedAmbientConsent:false,processedAmbientExtendedConsent:true}).processedAmbientExtendedConsent).toBe(false);
  expect(migrateSettings({...legacy,musicOnlyMode:true,processedAmbientExtendedConsent:true}).processedAmbientExtendedConsent).toBe(false);
  updateSettings(()=>({...legacy,processedAmbientExtendedConsent:true}));
  updateSettings(x=>({...x,processedAmbientConsent:false}));
  expect(getSettingsSnapshot().processedAmbientExtendedConsent).toBe(false);
  updateSettings(x=>({...x,processedAmbientConsent:true}));
  expect(getSettingsSnapshot().processedAmbientExtendedConsent).toBe(false);
});

it("revokes and reacquires the sensor owner on extended ambient scope changes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,useOfEnvironmentSounds:"mixProcessed",processedAmbientConsent:true,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok()),stopMic=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:stopMic},
    activity:{...previous.activity,startCapture:async()=>ok(),stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();
    expect(mic).toHaveBeenCalledTimes(1);
    const revision=live.inputs.revision();
    updateSettings(x=>({...x,processedAmbientExtendedConsent:true}));
    expect(live.inputs.revision()).toBeGreaterThan(revision);
    for(let i=0;i<100&&mic.mock.calls.length<2;i++)await Promise.resolve();
    expect(stopMic).toHaveBeenCalledTimes(1);
    expect(mic).toHaveBeenCalledTimes(2);
    updateSettings(x=>({...x,processedAmbientExtendedConsent:false}));
    for(let i=0;i<100&&mic.mock.calls.length<3;i++)await Promise.resolve();
    expect(stopMic).toHaveBeenCalledTimes(2);
    expect(mic).toHaveBeenCalledTimes(3);
  }finally{await live.close();}
});


it("requires independent transport consent and revokes it with base privacy choices",()=>{
  const legacy={...DEFAULT_SETTINGS,useOfEnvironmentSounds:"mixProcessed" as const,processedAmbientConsent:true,processedAmbientExtendedConsent:true};
  expect(migrateSettings(legacy).processedAmbientTransportConsent).toBe(false);
  expect(migrateSettings({...legacy,processedAmbientExtendedConsent:false,processedAmbientTransportConsent:true}).processedAmbientTransportConsent).toBe(true);
  expect(migrateSettings({...legacy,musicOnlyMode:true,processedAmbientTransportConsent:true}).processedAmbientTransportConsent).toBe(false);
  updateSettings(()=>({...legacy,processedAmbientTransportConsent:true}));
  updateSettings(x=>({...x,processedAmbientConsent:false}));
  expect(getSettingsSnapshot().processedAmbientTransportConsent).toBe(false);
  updateSettings(x=>({...x,processedAmbientConsent:true}));
  expect(getSettingsSnapshot().processedAmbientTransportConsent).toBe(false);
});

it("restarts only the confirmed live capture when independent transport consent changes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,useOfEnvironmentSounds:"mixProcessed",processedAmbientConsent:true,musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok()),stopMic=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:stopMic},activity:{...previous.activity,startCapture:async()=>ok(),stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    await live.startCapture();const revision=live.inputs.revision();
    updateSettings(x=>({...x,processedAmbientTransportConsent:true}));
    expect(live.inputs.revision()).toBeGreaterThan(revision);
    for(let i=0;i<100&&mic.mock.calls.length<2;i++)await Promise.resolve();
    expect(stopMic).toHaveBeenCalledTimes(1);expect(mic).toHaveBeenCalledTimes(2);
    updateSettings(x=>({...x,processedAmbientTransportConsent:false}));
    for(let i=0;i<100&&mic.mock.calls.length<3;i++)await Promise.resolve();
    expect(stopMic).toHaveBeenCalledTimes(2);expect(mic).toHaveBeenCalledTimes(3);
  }finally{await live.close();}
});


it("uses admitted early rain in the first actual generator request and reuses the microphone",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false,mood:0,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i1-01"]}));
  let emit:(event:EnvironmentEvent)=>void=()=>{};
  const mic=vi.fn(async()=>ok()),stop=vi.fn(async()=>ok()),motion=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:stop,observeEnvironment:cb=>{emit=cb;return ()=>{};}},activity:{...previous.activity,startCapture:motion,stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  let allowed=true;
  try{
    await live.startEarlyMicrophone(()=>allowed);expect(mic).not.toHaveBeenCalled();
    live.activateMusic();await live.startEarlyMicrophone(()=>allowed);
    expect(mic).toHaveBeenCalledTimes(1);expect(motion).not.toHaveBeenCalled();
    clock.mockReturnValue(2000);
    emit({label:"rain",confidence:.99,timestamp:2000,source:"phoneMic"});
    allowed=false; // initial admission window closed; confirmed owner is retained
    const score={durationUs:60_000_000,notes:[{track:0,channel:0,program:0,pitch:60,velocity:80,startUs:0,endUs:60_000_000}]};
    const source=new AdaptiveMidiSource({generate:async(request,_signal,header)=>{
      expect(request.atmosphere).toBe("rain");expect(request.directorEffects).toContain("soften-arrangement");
      expect(header.tokens).toContain("<KEY_0:minor>");return score;
    }},live.inputs);
    expect(await source.next()).toEqual(score);
    await live.startCapture();expect(mic).toHaveBeenCalledTimes(1);expect(motion).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
  expect(stop).toHaveBeenCalledTimes(1);
});

it("rejects late early-microphone admission and leaves ordinary capture available",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  let allowed=true,ready!:(value:boolean)=>void;
  const receipt=new Promise<boolean>(resolve=>{ready=resolve;});
  const mic=vi.fn(async()=>ok());
  registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok(),observeEnvironment:()=>Object.assign(()=>{},{ready:receipt})}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    live.activateMusic();const pending=live.startEarlyMicrophone(()=>allowed);
    allowed=false;ready(true);await pending;
    expect(mic).not.toHaveBeenCalled();
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    await live.startCapture();expect(mic).toHaveBeenCalledTimes(1);
  }finally{ready(true);await live.close();}
});

it("revokes warm early microphone evidence on route or maximum-performance changes",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  for(const change of [{batteryMode:"auto" as const},{microphonePreference:"phone" as const}]){
    updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false,microphonePreference:"auto"}));
    let emit:(event:EnvironmentEvent)=>void=()=>{};
    const mic=vi.fn(async()=>ok()),stop=vi.fn(async()=>ok());
    registerAdapters({environment:{...previous.environment,startCapture:mic,stopCapture:stop,observeEnvironment:cb=>{emit=cb;return ()=>{};}}});
    const live=createLiveFermataInputs(()=>[]);
    try{
      live.activateMusic();await live.startEarlyMicrophone(()=>true);
      const rain=()=>emit({label:"rain",confidence:.99,timestamp:Date.now(),source:"phoneMic"});
      rain();expect(live.inputs.currentPlan().atmosphere).toBe("rain");
      updateSettings(s=>({...s,...change}));rain();
      expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
      for(let i=0;i<30&&stop.mock.calls.length===0;i++)await Promise.resolve();
      expect(stop).toHaveBeenCalledTimes(1);expect(mic).toHaveBeenCalledTimes(1);
    }finally{await live.close();}
  }
});


it("resource pressure immediately retires only early microphone and preserves motion and ordinary capture",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  const clock=vi.spyOn(Date,"now").mockReturnValue(1000);
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  let pressure=()=>{};let sound:(e:EnvironmentEvent)=>void=()=>{};
  const mic=vi.fn(async()=>ok()),stopMic=vi.fn(async()=>ok()),steps=vi.fn(async()=>ok()),stopSteps=vi.fn(async()=>ok());
  const unsubscribe=vi.fn();
  registerAdapters({performance:{...previous.performance,observeResourcePressure:cb=>{pressure=cb;return unsubscribe;}},environment:{...previous.environment,startCapture:mic,stopCapture:stopMic,observeEnvironment:cb=>{sound=cb;return ()=>{};}},activity:{...previous.activity,startCapture:steps,stopCapture:stopSteps}});
  const live=createLiveFermataInputs(()=>[]);
  try{
    live.activateMusic();await live.startEarlyMotion();await live.startEarlyMicrophone(()=>true);
    clock.mockReturnValue(2000);sound({label:"rain",confidence:.99,timestamp:2000,source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("rain");
    pressure();clock.mockReturnValue(2100);sound({label:"rain",confidence:.99,timestamp:2100,source:"phoneMic"});
    expect(live.inputs.currentPlan().atmosphere).toBe("unknown");
    await live.startEarlyMicrophone(()=>true);expect(mic).toHaveBeenCalledTimes(1);
    await live.startCapture();expect(mic).toHaveBeenCalledTimes(2);expect(stopMic).toHaveBeenCalledTimes(1);
    expect(steps).toHaveBeenCalledTimes(1);expect(stopSteps).not.toHaveBeenCalled();
    pressure();expect(stopMic).toHaveBeenCalledTimes(1);
  }finally{await live.close();}
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it("a resource warning before early admission blocks early hardware but not the normal capture",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  let pressure=()=>{};const mic=vi.fn(async()=>ok());
  registerAdapters({performance:{...previous.performance,observeResourcePressure:cb=>{pressure=cb;return ()=>{};}},environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  try{live.activateMusic();pressure();await live.startEarlyMicrophone(()=>true);expect(mic).not.toHaveBeenCalled();await live.startCapture();expect(mic).toHaveBeenCalledTimes(1);}finally{await live.close();}
});

it("rejects unconfirmed early resource observer without blocking ordinary capture",async()=>{
  vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");
  updateSettings(()=>({...DEFAULT_SETTINGS,batteryMode:"maxPerformance",musicOnlyMode:false}));
  const mic=vi.fn(async()=>ok());
  registerAdapters({performance:{...previous.performance,observeResourcePressure:()=>Object.assign(()=>{},{ready:Promise.resolve(false)})},environment:{...previous.environment,startCapture:mic,stopCapture:async()=>ok()}});
  const live=createLiveFermataInputs(()=>[]);
  try{live.activateMusic();await live.startEarlyMicrophone(()=>true);expect(mic).not.toHaveBeenCalled();await live.startCapture();expect(mic).toHaveBeenCalledTimes(1);}finally{await live.close();}
});
