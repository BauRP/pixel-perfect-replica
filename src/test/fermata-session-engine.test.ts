import {describe,it,expect,vi} from "vitest";
import {FIRST_SOUND_TIMEOUT_MS,createFermataSessionEngine,createReviewedFermataSessionEngine,createSessionFavoriteSource} from "../lib/sw/fermata-session-engine";
import * as nativeFermata from "../lib/sw/fermata-native";
import * as nativeSession from "../lib/sw/fermata-session";
import type {OriginalFermataDecoder} from "../lib/sw/fermata-session";
import type {FermataPackageStatus} from "../lib/sw/fermata-native";
import type {SequenceOutcome} from "../lib/sw/continuous-midi-scores";
import type {SessionState,Result,ClipMeta} from "../lib/sw/engine";
import {getAdapters} from "../lib/sw/engine";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {PROJECT_FERMATA_VELOCITY} from "../lib/sw/fermata-velocity-profile";
import {confirmedPlaybackFrames,confirmedAudioDrain,validPlaybackObservation,confirmedNativeAudioStart} from "../lib/sw/native-pcm";
const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"]};
const calibration=Array.from({length:16},(_,i)=>i+1);
const decoder:OriginalFermataDecoder={velocityCalibration:calibration,decode:async()=>null};
const pack:FermataPackageStatus={model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",
  manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,mnnPackaged:true,
  synthPackaged:true,soundbankPackaged:true,licenseEvidencePackaged:true,packageComplete:true,
  arm64Supported:true,generationReady:false,velocityCalibration:calibration,decoderStatus:"verified-original"};
const allowed=async():Promise<Result<OriginalFermataDecoder>>=>({ok:true,value:decoder});
const stopped:SequenceOutcome={ok:false,code:"UNAVAILABLE",message:"stopped",completedScores:0,totalFrames:0};

describe("typed admitted Fermata session ownership",()=>{
  it("rejects unsupported initial arrangements before starting the expensive native session",async()=>{
    const run=vi.fn(async()=>stopped);
    const authorize=vi.fn(allowed),inspect=vi.fn(async()=>pack);
    const engine=createFermataSessionEngine({authorize,inspect,favorites:()=>[],run});
    const states=vi.fn();engine.observeEngineState(states);
    expect(await engine.startLiveSession({...settings,chosenGenreIds:["g14-s02"]})).toMatchObject({ok:false});
    expect(run).not.toHaveBeenCalled();
    await vi.waitFor(()=>expect(states).toHaveBeenLastCalledWith("UNAVAILABLE",expect.any(String)));
    expect(await engine.startLiveSession({...settings,favoriteInstrumentIds:["i1-01","i8-01"]})).toMatchObject({ok:false});
    expect(run).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });
  it("cancels a stalled first sound and retains ownership through cleanup",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    let finish!:(v:SequenceOutcome)=>void;
    let signal:AbortSignal|undefined;
    let audible!:(v:boolean)=>void;
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,options,_controls,onAudible)=>{
        signal=options?.signal;audible=onAudible!;
        options?.onStartupStage?.("генерация нот");
        return new Promise(resolve=>{finish=resolve;});
      };
    try{
      const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
      const observer=vi.fn();engine.observeEngineState(observer);
      expect(await engine.startLiveSession({...settings,musicOnlyMode:true})).toMatchObject({ok:true});
      await vi.advanceTimersByTimeAsync(FIRST_SOUND_TIMEOUT_MS-1);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal?.aborted).toBe(true);
      expect(observer).toHaveBeenLastCalledWith("ERROR",expect.stringContaining("90 секунд"));
      expect(observer).toHaveBeenLastCalledWith("ERROR",expect.stringContaining("генерация нот"));
      audible(true);
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
      finish(stopped);
      await vi.advanceTimersByTimeAsync(0);
      expect(observer.mock.calls.filter(c=>c[0]==="ERROR")).toHaveLength(1);
    }finally{vi.useRealTimers();}
  });
  it("rejects overdue first sound callbacks even before the delayed watchdog runs",async()=>{
    for(const callback of ["audible","frames"] as const){
      let now=100;
      const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
      let finish!:(v:SequenceOutcome)=>void;
      let audible!:(v:boolean)=>void;
      let frames!:(v:number)=>void;
      let signal:AbortSignal|undefined;
      const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
        async(_s,_g,_f,_d,options,_controls,onAudible,onPlayed)=>{
          expect(options?.firstSoundDeadline).toBe(100+FIRST_SOUND_TIMEOUT_MS);
          signal=options?.signal;audible=onAudible!;frames=onPlayed!;
          options?.onStartupStage?.("генерация нот");
          return new Promise(resolve=>{finish=resolve;});
        };
      try{
        const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
        const states=vi.fn(),positions=vi.fn();
        engine.observeEngineState(states);engine.observePlaybackState(positions);
        expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
        now+=FIRST_SOUND_TIMEOUT_MS;
        if(callback==="audible")audible(true);else frames(48000);
        expect(signal?.aborted).toBe(true);
        expect(states).toHaveBeenLastCalledWith("ERROR",expect.stringContaining("90 секунд"));
        expect(positions).not.toHaveBeenCalled();
        expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
        finish(stopped);
        await Promise.resolve();await Promise.resolve();
      }finally{clock.mockRestore();}
    }
  });
  it("reports a native failure after admission instead of silently leaving preparation",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async()=>new Promise(resolve=>{finish=resolve;});
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    const observer=vi.fn();engine.observeEngineState(observer);
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    finish({ok:false,code:"ERROR",message:"MNN native error",completedScores:0,totalFrames:0});
    await vi.waitFor(()=>expect(observer).toHaveBeenLastCalledWith("ERROR","MNN native error"));
  });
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
  it("publishes monotonic hardware position only for the current owner and stops a paused session",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let position!:(frames:number)=>void;
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,_options,_controls,_audible,onPlayed)=>{
        position=onPlayed!;return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    const observer=vi.fn(), late=vi.fn();
    const remove=engine.observePlaybackState(observer);
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    position(0);position(48000);position(24000);position(48000);position(NaN);
    expect(observer.mock.calls).toEqual([[{positionSec:1,segmentSec:120}]]);
    position(120*48000);position(121*48000);
    expect(observer.mock.calls.slice(-2)).toEqual([[{positionSec:120,segmentSec:120}],[{positionSec:1,segmentSec:120}]]);
    const removeLate=engine.observePlaybackState(late);expect(late).toHaveBeenCalledTimes(1);
    const paused=engine.pauseSession();position(122*48000);finish(stopped);
    expect(await paused).toMatchObject({ok:true});expect(late).toHaveBeenCalledTimes(1);
    expect(await engine.stopLiveSession()).toMatchObject({ok:true});
    expect(await engine.resumeSession()).toMatchObject({ok:false});
    remove();removeLate();
  });
  it("cancels preparation when retained controls arrive before the first audible frame",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let signal:AbortSignal|undefined;
    const pause=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const resume=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,options,_controls,_audible,_frames,onRetained)=>{
        signal=options?.signal;
        onRetained?.({pause,resume});
        return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    const stopping=engine.pauseSession();
    expect(signal?.aborted).toBe(true);
    expect(pause).not.toHaveBeenCalled();
    finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PAUSED");
    expect(await engine.stopLiveSession()).toMatchObject({ok:true});
  });
  it("pauses and resumes the same admitted owner without another model start",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let audible!:(v:boolean)=>void;
    const pause=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const resume=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const authorize=vi.fn(allowed);
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,_options,_controls,onAudible,_frames,onRetained)=>{
        audible=onAudible!;onRetained?.({pause,resume});
        return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize,inspect:async()=>pack,favorites:()=>[],run});
    const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    audible(true);
    expect(await engine.pauseSession()).toMatchObject({ok:true});
    audible(true);expect(states.at(-1)).toBe("PAUSED");
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
    expect(await engine.resumeSession()).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PREPARING");
    audible(true);expect(states.at(-1)).toBe("LIVE");
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);expect(resume).toHaveBeenCalledTimes(1);
    const stopping=engine.stopLiveSession();finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
  });
  it("routes a system pause through the same retained owner and rejects its stale callback",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let audible!:(v:boolean)=>void;
    let systemPause!:()=>Promise<Result>;
    const pause=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const resume=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,_options,_controls,onAudible,_frames,onRetained,onSystemPause)=>{
        audible=onAudible!;systemPause=onSystemPause!;
        onRetained?.({pause,resume});
        return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    audible(true);
    audible(false); // genuine previous sound, now waiting for the next score
    expect(states.at(-1)).toBe("PREPARING");
    expect(await engine.pauseSession()).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PAUSED");
    expect(await engine.resumeSession()).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PREPARING");
    expect(await systemPause()).toMatchObject({ok:true});
    expect(states.at(-1)).toBe("PAUSED");
    expect(pause).toHaveBeenCalledTimes(2);
    expect(await systemPause()).toMatchObject({ok:false});
    expect(pause).toHaveBeenCalledTimes(2);
    expect(await engine.resumeSession()).toMatchObject({ok:true});
    expect(resume).toHaveBeenCalledTimes(2);
    const stopping=engine.stopLiveSession();finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
    expect(await systemPause()).toMatchObject({ok:false});
    expect(pause).toHaveBeenCalledTimes(2);
  });
  it("retains the first confirmed hardware position even when an audible callback has not arrived",async()=>{
    let finish!:(v:SequenceOutcome)=>void;
    let position!:(frames:number)=>void;
    let signal:AbortSignal|undefined;
    const pause=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const resume=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
    const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
      async(_s,_g,_f,_d,options,_controls,_audible,frames,onRetained)=>{
        signal=options?.signal;position=frames!;onRetained?.({pause,resume});
        return new Promise(resolve=>{finish=resolve;});
      };
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    position(48000);
    expect(await engine.pauseSession()).toMatchObject({ok:true});
    expect(signal?.aborted).toBe(false);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(await engine.resumeSession()).toMatchObject({ok:true});
    const stopping=engine.stopLiveSession();finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
  });
  it("rejects stale or impossible Android playback counters",()=>{
    const status={audible:true,queuedChunks:1,serviceActive:true,readyForPcm:true,sessionId:7,startRequestId:2,underruns:0,lastAudioError:"",acceptedFrames:100,writtenFrames:80,playedFrames:60};
    expect(confirmedPlaybackFrames(status,7)).toBe(60);
    expect(confirmedPlaybackFrames(status,8)).toBeNull();
    expect(confirmedPlaybackFrames({...status,playedFrames:81},7)).toBeNull();
    expect(confirmedPlaybackFrames({...status,acceptedFrames:79},7)).toBeNull();
    expect(confirmedPlaybackFrames({...status,serviceActive:false},7)).toBeNull();
    expect(confirmedPlaybackFrames({...status,lastAudioError:"lost"},7)).toBeNull();
  });
  it("requires a matching healthy empty native startup receipt",()=>{
    const status={audible:false,queuedChunks:0,serviceActive:true,readyForPcm:true,sessionId:7,startRequestId:2,underruns:0,lastAudioError:"",acceptedFrames:0,writtenFrames:0,playedFrames:0,retainedPause:false,systemPauseRequested:false};
    expect(confirmedNativeAudioStart(status,2)).toBe(true);
    expect(confirmedNativeAudioStart(status,3)).toBe(false);
    expect(confirmedNativeAudioStart({...status,serviceActive:false},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,lastAudioError:"lost"},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,acceptedFrames:1},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,playedFrames:1},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,retainedPause:true},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,systemPauseRequested:true},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,audible:true},2)).toBe(false);
    expect(confirmedNativeAudioStart({...status,queuedChunks:1},2)).toBe(false);
  });
  it("rejects impossible or regressing stable playback evidence",()=>{
    expect(validPlaybackObservation(0,0,false)).toBe(true);
    expect(validPlaybackObservation(0,0,true)).toBe(false);
    expect(validPlaybackObservation(100,100,true)).toBe(true);
    expect(validPlaybackObservation(99,100,false)).toBe(false);
    expect(validPlaybackObservation(null,100,false)).toBe(false);
    expect(validPlaybackObservation(101,100,true)).toBe(true);
    expect(validPlaybackObservation(NaN,100,false)).toBe(false);
  });
  it("accepts a final drain only with exact played frames and a current unheld session",()=>{
    const status={audible:false,queuedChunks:0,serviceActive:true,readyForPcm:true,sessionId:7,startRequestId:2,underruns:0,lastAudioError:"",acceptedFrames:100,writtenFrames:100,playedFrames:100,retainedPause:false,drained:true};
    expect(confirmedAudioDrain(status,7,100)).toBe(true);
    expect(confirmedAudioDrain({...status,playedFrames:99},7,100)).toBe(false);
    expect(confirmedAudioDrain({...status,playedFrames:101},7,100)).toBe(false);
    expect(confirmedAudioDrain({...status,retainedPause:true},7,100)).toBe(false);
    expect(confirmedAudioDrain({...status,systemPauseRequested:true},7,100)).toBe(false);
    expect(confirmedAudioDrain({...status,drained:false},7,100)).toBe(false);
    expect(confirmedAudioDrain(status,8,100)).toBe(false);
    expect(confirmedAudioDrain(status,7,0)).toBe(false);
  });
  it("stops a hanging admission and rejects its late result without inspecting or starting",async()=>{
    let release!:(v:Result<OriginalFermataDecoder>)=>void;
    const inspect=vi.fn(async()=>pack);
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({authorize:()=>new Promise(resolve=>{release=resolve;}),inspect,favorites:()=>[],run});
    const started=engine.startLiveSession(settings);
    await Promise.resolve();
    expect(await engine.stopLiveSession()).toMatchObject({ok:true});
    expect(await started).toMatchObject({ok:false});
    release(await allowed());
    await Promise.resolve();
    expect(inspect).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
  it("does not deliver stale PREPARING after a reentrant Stop",async()=>{
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
    let stop:Promise<Result>|undefined;
    const remove=engine.observeEngineState(state=>{if(state==="PREPARING")stop=engine.stopLiveSession();});
    const states:SessionState[]=[];
    const removeSecond=engine.observeEngineState(state=>states.push(state));
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false});
    expect(await stop).toMatchObject({ok:true});
    expect(states).not.toContain("PREPARING");
    expect(states.at(-1)).toBe("IDLE");
    expect(run).not.toHaveBeenCalled();
    remove();removeSecond();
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


it("rejects an authorization receipt after the monotonic admission deadline before inspecting the package",async()=>{
  let now=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  const inspect=vi.fn(async()=>pack),run=vi.fn(async()=>stopped);
  try{
    const engine=createFermataSessionEngine({authorize:async()=>{now=10001;return allowed();},inspect,favorites:()=>[],run});
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"TIMEOUT"});
    expect(inspect).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled();
  }finally{clock.mockRestore();}
});
it("rejects late package inspection even when the timeout callback has not executed",async()=>{
  let now=0;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  const run=vi.fn(async()=>stopped);
  try{
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>{now=10001;return pack;},favorites:()=>[],run});
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"TIMEOUT"});
    expect(run).not.toHaveBeenCalled();
  }finally{clock.mockRestore();}
});
it("does not deliver an older hardware position after a reentrant newer observation",async()=>{
  let finish!:(v:SequenceOutcome)=>void;
  let position!:(frames:number)=>void;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
    async(_s,_g,_f,_d,_options,_controls,_audible,frames)=>{
      position=frames!;return new Promise(resolve=>{finish=resolve;});
    };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  engine.observePlaybackState(p=>{if(p.positionSec===1)position(96000);});
  const later=vi.fn();engine.observePlaybackState(later);
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
  position(48000);
  expect(later.mock.calls).toEqual([[{positionSec:2,segmentSec:120}]]);
  const stopping=engine.stopLiveSession();finish(stopped);expect(await stopping).toMatchObject({ok:true});
});


it("retains genuine audible evidence arriving before the typed Resume receipt",async()=>{
  let finish!:(v:SequenceOutcome)=>void;
  let audible!:(v:boolean)=>void;
  let resumeReceipt!:(v:Result)=>void;
  const pause=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
  const resume=vi.fn(()=>new Promise<Result>(resolve=>{resumeReceipt=resolve;}));
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
    async(_s,_g,_f,_d,_options,_controls,onAudible,_frames,onRetained)=>{
      audible=onAudible!;onRetained?.({pause,resume});
      return new Promise(resolve=>{finish=resolve;});
    };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
  audible(true);expect(await engine.pauseSession()).toMatchObject({ok:true});
  const resuming=engine.resumeSession();audible(true);
  expect(states.at(-1)).toBe("RECOVERING");
  resumeReceipt({ok:true,value:undefined});
  expect(await resuming).toMatchObject({ok:true});
  expect(states.at(-1)).toBe("LIVE");
  const stopping=engine.stopLiveSession();finish(stopped);expect(await stopping).toMatchObject({ok:true});
});
it("keeps the previous confirmed playback state if final drain declines a pause",async()=>{
  let finish!:(v:SequenceOutcome)=>void;
  let audible!:(v:boolean)=>void;
  const pause=vi.fn(async():Promise<Result>=>({ok:false,code:"UNAVAILABLE",message:"final drain"}));
  const resume=vi.fn(async():Promise<Result>=>({ok:true,value:undefined}));
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
    async(_s,_g,_f,_d,_options,_controls,onAudible,_frames,onRetained)=>{
      audible=onAudible!;onRetained?.({pause,resume});
      return new Promise(resolve=>{finish=resolve;});
    };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
  audible(true);expect(await engine.pauseSession()).toMatchObject({ok:false,code:"UNAVAILABLE"});
  expect(states.at(-1)).toBe("LIVE");
  const stopping=engine.stopLiveSession();finish(stopped);expect(await stopping).toMatchObject({ok:true});
});


it("rejects replacement of the original decoder or calibration during package inspection",async()=>{
  for(const change of ["calibration","implementation","diagnostic"] as const){
    const values=Array.from(calibration);
    const candidate:{velocityCalibration:number[];decode:OriginalFermataDecoder["decode"];diagnosticOnly?:true}={
      velocityCalibration:values,decode:async()=>null,
    };
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({
      authorize:async()=>({ok:true,value:candidate}),favorites:()=>[],run,
      inspect:async()=>{
        if(change==="calibration")values[15]=127;
        if(change==="implementation")candidate.decode=async()=>"replacement";
        if(change==="diagnostic")candidate.diagnosticOnly=true;
        return pack;
      },
    });
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(run).not.toHaveBeenCalled();
  }
});

it("hands the session a frozen admitted calibration and fixed decoder methods",async()=>{
  const values=Array.from(calibration);
  const original=vi.fn(async()=>null);
  const candidate={velocityCalibration:values,decode:original};
  let admitted!:OriginalFermataDecoder;
  let finish!:(value:SequenceOutcome)=>void;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=async(_s,_g,_f,d)=>{
    admitted=d;
    return new Promise(resolve=>{finish=resolve;});
  };
  const engine=createFermataSessionEngine({authorize:async()=>({ok:true,value:candidate}),inspect:async()=>pack,favorites:()=>[],run});
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
  try{
    const replacement=vi.fn(async()=>null);
    candidate.decode=replacement;
    values[15]=127;
    expect(Object.isFrozen(admitted)).toBe(true);
    expect(Object.isFrozen(admitted.velocityCalibration)).toBe(true);
    expect(admitted.velocityCalibration).toEqual(calibration);
    await Reflect.apply(admitted.decode,admitted,[]);
    expect(original).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();
  }finally{
    const stopping=engine.stopLiveSession();finish(stopped);
    expect(await stopping).toMatchObject({ok:true});
  }
});


describe("explicit reviewed production engine integration",()=>{
  it("passes the authorized compatible decoder into the actual session contract and rejects a mode swap",async()=>{
    const compatible:FermataPackageStatus={...pack,velocityCalibration:PROJECT_FERMATA_VELOCITY,decoderStatus:"verified-compatible-v1"};
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage").mockResolvedValue(compatible);
    let finish!:(value:SequenceOutcome)=>void;
    let admitted!:OriginalFermataDecoder;
    const run=vi.spyOn(nativeSession,"runFermataWithLiveInputs").mockImplementation(async(_s,_g,_f,d)=>{
      admitted=d;return new Promise(resolve=>{finish=resolve;});
    });
    try{
      const engine=createReviewedFermataSessionEngine(PROJECT_FERMATA_VELOCITY,()=>[],"verified-compatible-v1");
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
      expect(admitted.decoderStatus).toBe("verified-compatible-v1");
      expect(admitted.velocityCalibration).toEqual(PROJECT_FERMATA_VELOCITY);
      expect(Object.isFrozen(admitted)).toBe(true);
      const stopping=engine.stopLiveSession();finish(stopped);await stopping;
      inspect.mockResolvedValueOnce(compatible).mockResolvedValue({...compatible,decoderStatus:"verified-original"});
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(run).toHaveBeenCalledTimes(1);
    }finally{inspect.mockRestore();run.mockRestore();}
  });
  it("does not start a session when independent codec approval disappears after authorization",async()=>{
    const {decoderStatus: _marker,...unreviewed}=pack;
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage")
      .mockResolvedValueOnce(pack).mockResolvedValue(unreviewed);
    const run=vi.spyOn(nativeSession,"runFermataWithLiveInputs").mockResolvedValue(stopped);
    try{
      const engine=createReviewedFermataSessionEngine(calibration,()=>[]);
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(run).not.toHaveBeenCalled();
      expect(await engine.checkAvailability()).toMatchObject({ok:false});
    }finally{inspect.mockRestore();run.mockRestore();}
  });
  it("connects the admitted actual decoder and current favorites without claiming audible success",async()=>{
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage").mockResolvedValue(pack);
    let finish!:(value:SequenceOutcome)=>void;
    let audible!:(value:boolean)=>void;
    let admitted!:OriginalFermataDecoder;
    const favorites=()=>[];
    const run=vi.spyOn(nativeSession,"runFermataWithLiveInputs").mockImplementation(
      async(_settings,_genres,f,d,_options,_controls,onAudible)=>{
        expect(f).toBe(favorites);
        admitted=d;audible=onAudible!;
        return new Promise(resolve=>{finish=resolve;});
      });
    const table=[...calibration];
    try{
      const engine=createReviewedFermataSessionEngine(table,favorites);
      table[15]=127;
      const states:SessionState[]=[];engine.observeEngineState(s=>states.push(s));
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
      expect(run).toHaveBeenCalledTimes(1);
      expect(admitted.diagnosticOnly).toBeUndefined();
      expect(admitted.velocityCalibration).toEqual(calibration);
      expect(typeof admitted.decodeValidatedContext).toBe("function");
      expect(states.at(-1)).toBe("PREPARING");
      audible(true);expect(states.at(-1)).toBe("LIVE");
      const stopping=engine.stopLiveSession();finish(stopped);
      expect(await stopping).toMatchObject({ok:true});
      expect(states.at(-1)).toBe("IDLE");
    }finally{inspect.mockRestore();run.mockRestore();}
  });
  it("requires the original descriptor even when the generic injected decoder is admitted",async()=>{
    const {decoderStatus:_marker,...unreviewed}=pack;
    const run=vi.fn(async()=>stopped);
    const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>unreviewed,favorites:()=>[],run});
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(run).not.toHaveBeenCalled();
  });
});


describe("real local favorite guidance for admitted music",()=>{
  const clip:ClipMeta={id:"fixture",createdAt:1,durationSec:120,genreIds:["g02-s01"],mood:0,speed:1,favorite:true};
  const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
  it("starts immediately without waiting for disk and refreshes confirmed favorites only once per interval",async()=>{
    let now=0,active=true;
    let finish!:(r:Result<ClipMeta[]>)=>void;
    const read=vi.fn(()=>new Promise<Result<ClipMeta[]>>(resolve=>{finish=resolve;}));
    const favorites=createSessionFavoriteSource(read,()=>active,()=>now);
    expect(favorites()).toEqual([]);
    await flush();expect(read).toHaveBeenCalledTimes(1);
    finish({ok:true,value:[clip,{...clip,genreIds:["g01-s01"]},{...clip,id:"not-favorite",favorite:false}]});
    await flush();
    expect(favorites().map(c=>c.genreIds)).toEqual([["g02-s01"]]);
    favorites()[0]!.genreIds.push("g01-s01");
    expect(favorites()[0]!.genreIds).toEqual(["g02-s01"]);
    now=30000;expect(favorites()).toHaveLength(1);
    await flush();expect(read).toHaveBeenCalledTimes(2);
    now=60000;expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(2);
    active=false;finish({ok:true,value:[clip]});await flush();
    expect(favorites()).toEqual([]);
  });
  it("drops old favorite guidance immediately and refuses a late pre-change disk receipt",async()=>{
    let revision=0,active=true;
    let finish!:(r:Result<ClipMeta[]>)=>void;
    const read=vi.fn(()=>new Promise<Result<ClipMeta[]>>(resolve=>{finish=resolve;}));
    const favorites=createSessionFavoriteSource(read,()=>active,()=>0,()=>revision);
    await flush();finish({ok:true,value:[clip]});await flush();
    expect(favorites()).toEqual([clip]);
    revision++;expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(2);
    revision++;expect(favorites()).toEqual([]);
    finish({ok:true,value:[clip]});await flush();
    expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(3);
    finish({ok:true,value:[]});await flush();
    expect(favorites()).toEqual([]);
    active=false;revision++;expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("refreshes a confirmed favorite revision before a stale read settles, with only two reserved slots",async()=>{
    let revision=0,active=true;
    const receipts:Array<(r:Result<ClipMeta[]>)=>void>=[];
    const read=vi.fn(()=>new Promise<Result<ClipMeta[]>>(resolve=>receipts.push(resolve)));
    const favorites=createSessionFavoriteSource(read,()=>active,()=>0,()=>revision);
    await flush();expect(read).toHaveBeenCalledTimes(1);
    revision++;expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(2);
    revision++;expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(2);
    receipts[0]!({ok:true,value:[{...clip,id:"stale-first"}]});await flush();
    expect(favorites()).toEqual([]);await flush();
    expect(read).toHaveBeenCalledTimes(3);
    receipts[2]!({ok:true,value:[{...clip,id:"current"}]});await flush();
    expect(favorites().map(c=>c.id)).toEqual(["current"]);
    receipts[1]!({ok:true,value:[{...clip,id:"stale-second"}]});await flush();
    expect(favorites().map(c=>c.id)).toEqual(["current"]);
    active=false;expect(favorites()).toEqual([]);
  });
  it("a successful empty read removes stale favorite guidance and a failed read does not block generation",async()=>{
    let now=0;
    const read=vi.fn<()=>Promise<Result<ClipMeta[]>>>()
      .mockResolvedValueOnce({ok:true,value:[clip]})
      .mockResolvedValueOnce({ok:true,value:[]})
      .mockRejectedValueOnce(Error("disk unavailable"));
    const favorites=createSessionFavoriteSource(read,()=>true,()=>now);
    await flush();expect(favorites()).toHaveLength(1);
    now=30000;favorites();await flush();expect(favorites()).toEqual([]);
    now=60000;favorites();await flush();expect(favorites()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("recovers from a lost native favorite callback and ignores its expired receipt",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    try{
      let late!:(r:Result<ClipMeta[]>)=>void;
      const read=vi.fn<()=>Promise<Result<ClipMeta[]>>>()
        .mockImplementationOnce(()=>new Promise(resolve=>{late=resolve;}))
        .mockResolvedValue({ok:true,value:[{...clip,id:"fresh"}]});
      const favorites=createSessionFavoriteSource(read,()=>true);
      await flush();expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(favorites()).toEqual([]);await flush();
      expect(read).toHaveBeenCalledTimes(2);
      expect(favorites().map(c=>c.id)).toEqual(["fresh"]);
      late({ok:true,value:[clip]});await flush();
      expect(favorites().map(c=>c.id)).toEqual(["fresh"]);
    }finally{vi.useRealTimers();}
  });
  it("limits unresolved native reads and recovers when an expired call actually settles",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    try{
      let release!:(r:Result<ClipMeta[]>)=>void;
      const read=vi.fn<()=>Promise<Result<ClipMeta[]>>>()
        .mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}))
        .mockImplementationOnce(()=>new Promise(()=>{}))
        .mockResolvedValue({ok:true,value:[clip]});
      const favorites=createSessionFavoriteSource(read,()=>true);
      await flush();
      await vi.advanceTimersByTimeAsync(30_000);favorites();await flush();
      await vi.advanceTimersByTimeAsync(30_000);favorites();await flush();
      expect(read).toHaveBeenCalledTimes(2);expect(favorites()).toEqual([]);
      release({ok:true,value:[{...clip,id:"expired"}]});await flush();
      expect(favorites()).toEqual([]);await flush();
      expect(read).toHaveBeenCalledTimes(3);expect(favorites()).toEqual([clip]);
    }finally{vi.useRealTimers();}
  });
  it("the reviewed engine reads the actual library only after admitted Play, not while checking availability",async()=>{
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage").mockResolvedValue(pack);
    const read=vi.spyOn(getAdapters().library,"listFavorites").mockResolvedValue({ok:true,value:[clip]});
    let finish!:(value:SequenceOutcome)=>void;
    let favorites!:()=>ClipMeta[];
    const run=vi.spyOn(nativeSession,"runFermataWithLiveInputs").mockImplementation(async(_s,_g,f)=>{
      favorites=f;return new Promise(resolve=>{finish=resolve;});
    });
    try{
      const engine=createReviewedFermataSessionEngine(calibration);
      expect(await engine.checkAvailability()).toMatchObject({ok:true});
      expect(read).not.toHaveBeenCalled();
      expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
      await flush();expect(read).toHaveBeenCalledTimes(1);
      expect(favorites()).toEqual([clip]);
      const stopping=engine.stopLiveSession();finish(stopped);expect(await stopping).toMatchObject({ok:true});
      expect(favorites()).toEqual([]);
    }finally{inspect.mockRestore();read.mockRestore();run.mockRestore();}
  });
});

it("publishes actual startup stages without claiming playback and retains the last failure for a reopened Player",async()=>{
  let finish!:(value:SequenceOutcome)=>void;
  let report!:NonNullable<import("../lib/sw/continuous-midi-scores").SequenceOptions["onStartupStage"]>;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
    async(_s,_g,_f,_d,options)=>{
      report=options!.onStartupStage!;
      report("подготовка модели");
      return new Promise(resolve=>{finish=resolve;});
    };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  const stages=vi.fn(),states=vi.fn();
  engine.observeStartupStage!(stages);engine.observeEngineState(states);
  expect(await engine.startLiveSession({...settings,musicOnlyMode:true})).toMatchObject({ok:true});
  expect(stages).toHaveBeenLastCalledWith("подготовка модели");
  report("генерация нот");
  expect(stages).toHaveBeenLastCalledWith("генерация нот");
  expect(states).toHaveBeenLastCalledWith("PREPARING");
  finish({ok:false,code:"ERROR",message:"Android потерял активный аудиовыход",completedScores:0,totalFrames:0});
  await vi.waitFor(()=>expect(states).toHaveBeenLastCalledWith("ERROR","Android потерял активный аудиовыход"));
  expect(stages).toHaveBeenLastCalledWith(null);
  report("запуск звука Android");
  expect(stages).toHaveBeenLastCalledWith(null);
  const reopened=vi.fn();engine.observeEngineState(reopened);
  expect(reopened).toHaveBeenCalledWith("ERROR","Android потерял активный аудиовыход");
});
it("reports an unsupported emulator architecture explicitly instead of silent unavailability",async()=>{
  const run=vi.fn(async()=>stopped);
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>({...pack,arm64Supported:false}),favorites:()=>[],run});
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE",message:expect.stringContaining("ARM64")});
  expect(run).not.toHaveBeenCalled();
});

it("does not publish LIVE after a startup-stage observer synchronously stops the owner",async()=>{
  let finish!:(value:SequenceOutcome)=>void;
  let audible!:(value:boolean)=>void;
  let stopping:Promise<Result>|undefined;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=
    async(_s,_g,_f,_d,options,_controls,onAudible)=>{
      options?.onStartupStage?.("генерация нот");
      audible=onAudible!;
      return new Promise(resolve=>{finish=resolve;});
    };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  const states:SessionState[]=[];
  engine.observeEngineState(s=>states.push(s));
  let armed=false;
  engine.observeStartupStage!(stage=>{if(armed&&stage===null)stopping=engine.stopLiveSession();});
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
  armed=true;
  audible(true);
  expect(states.at(-1)).toBe("RECOVERING");
  expect(states).not.toContain("LIVE");
  finish(stopped);
  await expect(stopping).resolves.toMatchObject({ok:true});
});


it("retains an actual failed Play admission reason across Player remount",async()=>{
  const engine=createFermataSessionEngine({authorize:async()=>({ok:false,code:"UNAVAILABLE",message:"ARM64 недоступен"}),favorites:()=>[]});
  expect(await engine.startLiveSession(settings)).toMatchObject({ok:false,code:"UNAVAILABLE"});
  await vi.waitFor(()=>{
    const reopened=vi.fn();const off=engine.observeEngineState(reopened);off();
    expect(reopened).toHaveBeenCalledWith("UNAVAILABLE","ARM64 недоступен");
  });
});


it("measures actual first-sound elapsed time and accumulates repeated stages once",async()=>{
  let now=100;const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  let finish!:(v:SequenceOutcome)=>void;
  let stage!:NonNullable<import("../lib/sw/continuous-midi-scores").SequenceOptions["onStartupStage"]>;
  let frames!:(n:number)=>void;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=async(_s,_g,_f,_d,options,_controls,_audible,onPlayed)=>{
    stage=options!.onStartupStage!;frames=onPlayed!;return new Promise(resolve=>{finish=resolve;});
  };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  try{
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    now=300;stage("генерация нот");now=600;stage("проверка партитуры");now=700;stage("генерация нот");now=900;frames(480);
    expect(engine.lastStartupTiming!()).toEqual({outcome:"confirmed",elapsedMs:800,stages:[{stage:"проверка музыкального комплекта",elapsedMs:200},{stage:"генерация нот",elapsedMs:500},{stage:"проверка партитуры",elapsedMs:100}]});
    const receipt=engine.lastStartupTiming!();now=1000;frames(960);expect(engine.lastStartupTiming!()).toBe(receipt);
    const stop=engine.stopLiveSession();finish(stopped);await stop;
    expect(engine.lastStartupTiming!()).toBe(receipt);
  }finally{clock.mockRestore();}
});

it("records cancelled startup separately and ignores late hardware callbacks",async()=>{
  let now=100;const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  let finish!:(v:SequenceOutcome)=>void;let frames!:(n:number)=>void;
  const run:NonNullable<Parameters<typeof createFermataSessionEngine>[0]["run"]>=async(_s,_g,_f,_d,_options,_controls,_audible,onPlayed)=>{
    frames=onPlayed!;return new Promise(resolve=>{finish=resolve;});
  };
  const engine=createFermataSessionEngine({authorize:allowed,inspect:async()=>pack,favorites:()=>[],run});
  try{
    expect(await engine.startLiveSession(settings)).toMatchObject({ok:true});
    now=450;const stop=engine.stopLiveSession();frames(480);finish(stopped);await stop;
    expect(engine.lastStartupTiming!()).toEqual({outcome:"cancelled",elapsedMs:350,stages:[{stage:"проверка музыкального комплекта",elapsedMs:350}]});
  }finally{clock.mockRestore();}
});
