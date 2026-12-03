import {describe,it,expect,vi} from "vitest";
import {createFermataSessionEngine} from "../lib/sw/fermata-session-engine";
import type {OriginalFermataDecoder} from "../lib/sw/fermata-session";
import type {FermataPackageStatus} from "../lib/sw/fermata-native";
import type {SequenceOutcome} from "../lib/sw/continuous-midi-scores";
import type {SessionState,Result} from "../lib/sw/engine";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"]};
const calibration=Array.from({length:16},(_,i)=>i+1);
const decoder:OriginalFermataDecoder={velocityCalibration:calibration,decode:async()=>null};
const pack:FermataPackageStatus={model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",
  manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,mnnPackaged:true,
  synthPackaged:true,soundbankPackaged:true,licenseEvidencePackaged:true,packageComplete:true,
  arm64Supported:true,generationReady:false,velocityCalibration:calibration};
const allowed=async():Promise<Result<OriginalFermataDecoder>>=>({ok:true,value:decoder});
const stopped:SequenceOutcome={ok:false,code:"UNAVAILABLE",message:"stopped",completedScores:0,totalFrames:0};

describe("typed admitted Fermata session ownership",()=>{
  it("rejects missing admission and diagnostic decoders without starting the native path",async()=>{
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({authorize:async()=>({ok:false,code:"UNAVAILABLE",message:"blocked"}),favorites:()=>[],run});
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
    expect(run).not.toHaveBeenCalled();
    const diagnostic=createFermataSessionEngine({authorize:async()=>({ok:true,value:{...decoder,diagnosticOnly:true}}),
      inspect:async()=>pack,favorites:()=>[],run});
    expect(await diagnostic.startLiveSession(settings)).toMatchObject({ok:false});
    expect(run).not.toHaveBeenCalled();
  });
  it("waits for matching native audible evidence and retains ownership through Stop",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let audible!:(v:boolean)=>void;
    let signal:AbortSignal|undefined;
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,options,_controls,onAudible)=>{
        signal=options?.signal;audible=onAudible!;
        return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    const states:SessionState[]=[];
    engine.observeEngineState(s=>states.push(s));
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PREPARING");
    audible(false);expect(states.at(-1)).toBe("PREPARING");
    audible(true);expect(states.at(-1)).toBe("LIVE");
    const stopping=engine.stopLiveSession();
    expect(signal?.aborted).toBe(true);
    audible(true);expect(states.at(-1)).toBe("RECOVERING");
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
    finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("IDLE");
  });
  it("cancels a pending admission without dispatching a native session",async()=>{
    let release!:(v:Result<OriginalFermataDecoder>)=>void;
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({authorize:()=>new Promise(resolve=>{release=resolve;}),
      inspect:async()=>pack,favorites:()=>[],run});
    const started=engine.startLiveSession(settings);
    await Promise.resolve();
    const stopping=engine.stopLiveSession();
    release(await allowed());
    expect(await started).toMatchObject({ok:false});
    expect(await stopping).toMatchObject({ok:true});
    expect(run).not.toHaveBeenCalled();
  });
});
