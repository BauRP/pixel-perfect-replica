import {describe,it,expect,vi} from "vitest";
import {canReturnToLive,playStoredAfterLiveRelease,returnToLive} from "../lib/sw/player-handoff";
import {unavailableAdapters,type Result,type SessionState} from "../lib/sw/engine";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
const ok=():Result=>({ok:true,value:undefined});
const stopped={state:"stopped" as const,clipId:""};
const playing={state:"playing" as const,clipId:"saved"};
const rig=(initial:SessionState)=>{
  let phase=initial;
  const engine={...unavailableAdapters.engine,
    observeEngineState:(cb:(state:SessionState)=>void)=>{cb(phase);return ()=>{};},
    checkAvailability:vi.fn(async():Promise<Result<{model:string}>>=>({ok:true,value:{model:"Fermata"}})),
    stopLiveSession:vi.fn(async()=>{phase="IDLE";return ok();}),
    startLiveSession:vi.fn(async()=>ok()),resumeSession:vi.fn(async()=>ok())};
  const library={...unavailableAdapters.library,playStoredClip:vi.fn(async(_id:string)=>ok()),stopStoredClip:vi.fn(async()=>ok())};
  return {engine,library};
};
describe("confirmed Player and History source handoff",()=>{
  it("does not interrupt a real WAV when the diagnostic engine is unavailable",async()=>{
    const {engine,library}=rig("UNAVAILABLE");
    engine.checkAvailability.mockResolvedValueOnce({ok:false,code:"UNAVAILABLE",message:"blocked"});
    const read=vi.fn(async()=>playing);
    expect(canReturnToLive("UNAVAILABLE",playing)).toBe(true);
    expect(await returnToLive(engine,library,DEFAULT_SETTINGS,read)).toMatchObject({ok:false});
    expect(read).not.toHaveBeenCalled();expect(library.stopStoredClip).not.toHaveBeenCalled();
    expect(engine.startLiveSession).not.toHaveBeenCalled();
  });
  it("starts only after the actual stopped WAV receipt and resumes a paused live owner",async()=>{
    const {engine,library}=rig("IDLE");
    const read=vi.fn<()=>Promise<typeof playing|typeof stopped>>().mockResolvedValueOnce(playing).mockResolvedValue(stopped);
    expect(await returnToLive(engine,library,DEFAULT_SETTINGS,read)).toMatchObject({ok:true});
    expect(library.stopStoredClip).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);expect(engine.startLiveSession).toHaveBeenCalledTimes(1);
    const paused=rig("PAUSED");
    expect(await returnToLive(paused.engine,paused.library,DEFAULT_SETTINGS,async()=>stopped)).toMatchObject({ok:true});
    expect(paused.engine.resumeSession).toHaveBeenCalledTimes(1);
    expect(paused.engine.startLiveSession).not.toHaveBeenCalled();
  });
  it("does not start a new source after a missing receipt or failed live cleanup",async()=>{
    const {engine,library}=rig("IDLE");
    const read=vi.fn<()=>Promise<typeof playing|null>>().mockResolvedValueOnce(playing).mockResolvedValue(null);
    expect(await returnToLive(engine,library,DEFAULT_SETTINGS,read)).toMatchObject({ok:false});
    expect(engine.startLiveSession).not.toHaveBeenCalled();
    const live=rig("LIVE");
    live.engine.stopLiveSession.mockResolvedValueOnce({ok:false,code:"TIMEOUT",message:"unknown"});
    expect(await playStoredAfterLiveRelease(live.engine,live.library,"saved")).toMatchObject({ok:false});
    expect(live.library.playStoredClip).not.toHaveBeenCalled();
  });
  it("releases live audio before playing a selected WAV and blocks overlapping handoffs",async()=>{
    const {engine,library}=rig("LIVE");
    const pending=playStoredAfterLiveRelease(engine,library,"saved");
    expect(await playStoredAfterLiveRelease(engine,library,"other")).toMatchObject({ok:false});
    expect(await pending).toMatchObject({ok:true});
    expect(engine.stopLiveSession).toHaveBeenCalledTimes(1);
    expect(library.playStoredClip).toHaveBeenCalledExactlyOnceWith("saved");
    expect(engine.stopLiveSession.mock.invocationCallOrder[0]!).toBeLessThan(library.playStoredClip.mock.invocationCallOrder[0]!);
  });
});
