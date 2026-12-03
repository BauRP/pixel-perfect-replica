import {describe,it,expect,vi,afterEach} from "vitest";
import {getAdapters,registerAdapters,type EnvironmentEvent,type Result} from "../lib/sw/engine";
import {getSettingsSnapshot,updateSettings,DEFAULT_SETTINGS} from "../lib/sw/settings";
import {createLiveFermataInputs,type FermataLiveControls} from "../lib/sw/fermata-live-inputs";
const previous=getAdapters();
const saved=getSettingsSnapshot();
const ok=():Result=>({ok:true,value:undefined});
afterEach(()=>{registerAdapters(previous);updateSettings(()=>saved);vi.restoreAllMocks();});
describe("live musical context lifecycle",()=>{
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
    expect(await controls.lockAtmosphere(true)).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(1);
    clock.mockReturnValue(40000);
    emit({label:"traffic",confidence:.99,timestamp:40000,source:"phoneMic"});
    expect(live.inputs.currentPlan()).toMatchObject({atmosphere:"rain",lockedAtmosphere:true});
    expect(await controls.lockAtmosphere(true)).toMatchObject({ok:true});
    expect(live.inputs.revision()).toBe(1);
    expect(await controls.lockAtmosphere(false)).toMatchObject({ok:true});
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
