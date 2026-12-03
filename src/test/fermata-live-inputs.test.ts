import {describe,it,expect,vi,afterEach} from "vitest";
import {getAdapters,registerAdapters,type EnvironmentEvent,type Result} from "../lib/sw/engine";
import {getSettingsSnapshot,updateSettings,DEFAULT_SETTINGS} from "../lib/sw/settings";
import {createLiveFermataInputs} from "../lib/sw/fermata-live-inputs";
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
