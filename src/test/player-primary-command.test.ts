import {describe,it,expect,vi} from "vitest";
import {primaryPlayerAction,primaryPlayerShowsPause,runPlayerPrimary} from "../lib/sw/player-primary-command";
import {unavailableAdapters,type Result} from "../lib/sw/engine";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {playStoredAfterLiveRelease,returnToLive} from "../lib/sw/player-handoff";
const stopped={state:"stopped" as const,clipId:""};
const ok=():Result=>({ok:true,value:undefined});
const rig=()=>{
  const engine={...unavailableAdapters.engine,
    checkAvailability:vi.fn(async():Promise<Result<{model:string}>>=>({ok:true,value:{model:"Fermata"}})),
    startLiveSession:vi.fn(async()=>ok()),pauseSession:vi.fn(async()=>ok()),resumeSession:vi.fn(async()=>ok())};
  const library={...unavailableAdapters.library,playStoredClip:vi.fn(async(_id:string)=>ok()),pauseStoredClip:vi.fn(async()=>ok())};
  return {engine,library};
};
describe("primary player command for admitted real music",()=>{
  it("pauses preparation and resumes the retained owner rather than starting again",async()=>{
    const {engine,library}=rig();
    const pause=primaryPlayerAction("PREPARING",stopped);
    expect(primaryPlayerShowsPause(pause)).toBe(true);
    await runPlayerPrimary(pause,engine,library,DEFAULT_SETTINGS,async()=>stopped,"");
    await runPlayerPrimary(primaryPlayerAction("PAUSED",stopped),engine,library,DEFAULT_SETTINGS,async()=>stopped,"");
    expect(engine.pauseSession).toHaveBeenCalledTimes(1);
    expect(engine.resumeSession).toHaveBeenCalledTimes(1);
    expect(engine.startLiveSession).not.toHaveBeenCalled();
  });
  it("chooses the real live engine over a previously saved clip after actual admission",async()=>{
    const {engine,library}=rig();
    await runPlayerPrimary(primaryPlayerAction("UNAVAILABLE",stopped,"saved"),engine,library,DEFAULT_SETTINGS,async()=>stopped,"","saved");
    expect(engine.checkAvailability).toHaveBeenCalledTimes(1);
    expect(engine.startLiveSession).toHaveBeenCalledTimes(1);
    expect(library.playStoredClip).not.toHaveBeenCalled();
  });
  it("falls back only on unavailable, not timeouts or failed admitted Play",async()=>{
    const {engine,library}=rig();
    const action=primaryPlayerAction("UNAVAILABLE",stopped,"saved");
    engine.checkAvailability.mockResolvedValueOnce({ok:false,code:"UNAVAILABLE",message:"blocked"});
    await runPlayerPrimary(action,engine,library,DEFAULT_SETTINGS,async()=>stopped,"","saved");
    expect(library.playStoredClip).toHaveBeenCalledExactlyOnceWith("saved");
    engine.checkAvailability.mockResolvedValueOnce({ok:false,code:"TIMEOUT",message:"unknown"});
    expect((await runPlayerPrimary(action,engine,library,DEFAULT_SETTINGS,async()=>stopped,"","saved")).result).toMatchObject({ok:false,code:"TIMEOUT"});
    engine.startLiveSession.mockResolvedValueOnce({ok:false,code:"UNAVAILABLE",message:"revoked"});
    expect((await runPlayerPrimary(action,engine,library,DEFAULT_SETTINGS,async()=>stopped,"","saved")).result).toMatchObject({ok:false});
    expect(library.playStoredClip).toHaveBeenCalledTimes(1);
  });
  it("blocks a primary start while History is releasing the live owner",async()=>{
    const {engine,library}=rig();
    let phase:import("../lib/sw/engine").SessionState="LIVE";
    let release!:()=>void;
    engine.observeEngineState=cb=>{cb(phase);return ()=>{};};
    engine.stopLiveSession=vi.fn(async()=>{await new Promise<void>(resolve=>{release=resolve;});phase="IDLE";return ok();});
    const pending=playStoredAfterLiveRelease(engine,library,"saved");
    try{
      const denied=await runPlayerPrimary("start-live",engine,library,DEFAULT_SETTINGS,async()=>stopped,"");
      expect(denied.result).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(engine.startLiveSession).not.toHaveBeenCalled();
      expect(library.playStoredClip).not.toHaveBeenCalled();
    }finally{release();await pending;}
    expect(library.playStoredClip).toHaveBeenCalledExactlyOnceWith("saved");
  });
  it("blocks other source commands during primary start and releases the lock on failure",async()=>{
    const {engine,library}=rig();
    let complete!:(r:Result)=>void;
    let dispatched!:()=>void;
    const dispatchedReceipt=new Promise<void>(resolve=>{dispatched=resolve;});
    engine.startLiveSession.mockImplementationOnce(()=>new Promise<Result>(resolve=>{complete=resolve;dispatched();}));
    const pending=runPlayerPrimary("start-live",engine,library,DEFAULT_SETTINGS,async()=>stopped,"");
    await dispatchedReceipt;
    try{
      expect(await playStoredAfterLiveRelease(engine,library,"saved")).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(await returnToLive(engine,library,DEFAULT_SETTINGS,async()=>stopped)).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(library.playStoredClip).not.toHaveBeenCalled();
    }finally{complete({ok:false,code:"ERROR",message:"fixture"});await pending;}
    expect(await playStoredAfterLiveRelease(engine,library,"saved")).toMatchObject({ok:true});
  });
  it("does not start or resume live music from a stale or unknown native WAV snapshot",async()=>{
    const {engine,library}=rig();
    for(const status of [null,{state:"playing" as const,clipId:"other"},{state:"stopped" as const,clipId:"other"}]){
      expect((await runPlayerPrimary("start-live",engine,library,DEFAULT_SETTINGS,async()=>status,"")).result).toMatchObject({ok:false});
      expect((await runPlayerPrimary("resume-live",engine,library,DEFAULT_SETTINGS,async()=>status,"")).result).toMatchObject({ok:false});
    }
    expect(engine.startLiveSession).not.toHaveBeenCalled();
    expect(engine.resumeSession).not.toHaveBeenCalled();
    await runPlayerPrimary("start-live",engine,library,DEFAULT_SETTINGS,async()=>stopped,"");
    expect(engine.startLiveSession).toHaveBeenCalledTimes(1);
  });
  it("rechecks actual source after availability and never resumes a different saved clip",async()=>{
    const {engine,library}=rig();
    const read=vi.fn(async()=>({state:"playing" as const,clipId:"other"}));
    engine.checkAvailability.mockResolvedValueOnce({ok:false,code:"UNAVAILABLE",message:"blocked"});
    expect((await runPlayerPrimary("check-live-or-saved",engine,library,DEFAULT_SETTINGS,read,"","saved")).result).toMatchObject({ok:false});
    expect((await runPlayerPrimary("check-live-or-saved",engine,library,DEFAULT_SETTINGS,read,"","saved")).result).toMatchObject({ok:false});
    expect((await runPlayerPrimary("resume-stored",engine,library,DEFAULT_SETTINGS,async()=>({state:"paused",clipId:"other"}),"saved")).result).toMatchObject({ok:false});
    expect((await runPlayerPrimary("pause-stored",engine,library,DEFAULT_SETTINGS,read,"saved")).result).toMatchObject({ok:false});
    expect(library.playStoredClip).not.toHaveBeenCalled();
    expect(library.pauseStoredClip).not.toHaveBeenCalled();
    expect(engine.startLiveSession).not.toHaveBeenCalled();
    await runPlayerPrimary("pause-live",engine,library,DEFAULT_SETTINGS,async()=>null,"");
    expect(engine.pauseSession).toHaveBeenCalledTimes(1);
  });
  it("preserves saved WAV ownership and blocks overlapping transitions",async()=>{
    const {engine,library}=rig();
    await runPlayerPrimary(primaryPlayerAction("PAUSED",{state:"playing",clipId:"saved"}),engine,library,DEFAULT_SETTINGS,async()=>({state:"playing",clipId:"saved"}),"saved");
    await runPlayerPrimary(primaryPlayerAction("PAUSED",{state:"paused",clipId:"saved"}),engine,library,DEFAULT_SETTINGS,async()=>({state:"paused",clipId:"saved"}),"saved");
    expect(library.pauseStoredClip).toHaveBeenCalledTimes(1);
    expect(library.playStoredClip).toHaveBeenCalledExactlyOnceWith("saved");
    expect(primaryPlayerAction("RECOVERING",stopped)).toBe("blocked");
    expect(primaryPlayerAction("IDLE",{state:"preparing",clipId:"saved"})).toBe("blocked");
    expect(engine.resumeSession).not.toHaveBeenCalled();
  });
});
