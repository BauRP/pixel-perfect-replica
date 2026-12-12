import {it,expect,vi} from "vitest";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {mergeFermataCleanupFailure,retainAdmittedPlayPackage,takeAdmittedPlayPackage,runFermataWithLiveInputs,runNativeFermataSession,type OriginalFermataDecoder} from "../lib/sw/fermata-session";
import type {LiveMusicRequestInputs} from "../lib/sw/adaptive-midi-source";
import {MusicControlPlanner} from "../lib/sw/music-control";

const driver=vi.hoisted(()=>({
  create:vi.fn(),
  makePcm:vi.fn(),
}));
vi.mock("../lib/sw/fermata-live-inputs",()=>({createLiveFermataInputs:driver.create}));
vi.mock("../lib/sw/generated-pcm-session",async(importOriginal)=>({
  ...await importOriginal<typeof import("../lib/sw/generated-pcm-session")>(),
  createNativeGeneratedPcmSession:driver.makePcm,
}));

const diagnostic:OriginalFermataDecoder={diagnosticOnly:true,decode:async()=>null};
const decoder:OriginalFermataDecoder={velocityCalibration:Array.from({length:16},(_,i)=>i+1),decode:async()=>null};
const inputs:LiveMusicRequestInputs={
  currentSettings:()=>DEFAULT_SETTINGS,
  currentPlan:()=>new MusicControlPlanner().plan(DEFAULT_SETTINGS,Date.now()),
  currentFavorites:()=>[],revision:()=>0,
};

it("bounds terminal sensor cleanup without blocking the next base decoder admission",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  let finish!:()=>void;
  const receipt=new Promise<void>(resolve=>{finish=resolve;});
  const oldClose=vi.fn(()=>receipt);
  const newClose=vi.fn(async()=>{});
  const activateMusic=vi.fn();
  driver.create.mockReset().mockReturnValueOnce({close:oldClose,inputs,activateMusic})
    .mockReturnValueOnce({close:newClose,inputs,activateMusic});
  const play=()=>runFermataWithLiveInputs(DEFAULT_SETTINGS,[],()=>[],diagnostic);
  try{
    const first=play();
    await vi.advanceTimersByTimeAsync(8000);
    expect(await first).toMatchObject({ok:false,code:"ERROR",
      message:expect.stringMatching(/Диагностический декодер.*ещё заняты/)});
    expect(driver.create).toHaveBeenCalledTimes(1);
    expect(oldClose).toHaveBeenCalledTimes(1);
    const next=play();
    await vi.advanceTimersByTimeAsync(0);
    // A new base request reaches its own decoder gate without waiting for
    // optional old sensors. A diagnostic decoder still cannot play sound.
    expect(await next).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(oldClose).toHaveBeenCalledTimes(1);
    expect(driver.create).toHaveBeenCalledTimes(2);
    expect(newClose).toHaveBeenCalledTimes(1);
    finish();
  }finally{finish();vi.useRealTimers();}
});
it("does not permanently occupy native session ownership if PCM adapter construction fails",async()=>{
  driver.makePcm.mockReset().mockImplementationOnce(()=>{throw Error("adapter initialization failed");})
    .mockImplementationOnce(()=>{throw Error("second construction");});
  const run=()=>runNativeFermataSession(DEFAULT_SETTINGS,[],inputs,decoder);
  expect(await run()).toMatchObject({ok:false,code:"ERROR",message:"adapter initialization failed"});
  expect(await run()).toMatchObject({ok:false,code:"ERROR",message:"second construction"});
  expect(driver.makePcm).toHaveBeenCalledTimes(2);
});

it("preserves the actual audio initialization failure when optional sensor cleanup also fails",async()=>{
  driver.makePcm.mockReset().mockImplementation(()=>{throw Error("MNN: не удалось открыть звуковой тракт");});
  driver.create.mockReset().mockReturnValue({close:async()=>{throw {message:"Датчики не освобождены"};},
    inputs,activateMusic:()=>{}});
  const result=await runFermataWithLiveInputs(DEFAULT_SETTINGS,[],()=>[],decoder);
  expect(result).toMatchObject({ok:false,code:"ERROR",completedScores:0,totalFrames:0,
    message:"MNN: не удалось открыть звуковой тракт. Ошибка завершения: Датчики не освобождены"});
});
it("preserves the confirmed completed prefix and never converts failed cleanup into success",()=>{
  const result={ok:false as const,code:"ERROR" as const,message:"AudioTrack не принимает PCM",completedScores:2,totalFrames:5760000};
  expect(mergeFermataCleanupFailure(result,new Error("AudioTrack не принимает PCM"))).toEqual(result);
  expect(mergeFermataCleanupFailure(result,{message:"Android не подтвердил освобождение аудиовыхода"})).toEqual({
    ...result,message:"AudioTrack не принимает PCM. Ошибка завершения: Android не подтвердил освобождение аудиовыхода"});
  expect(mergeFermataCleanupFailure({ok:true,completedScores:2,totalFrames:5760000},new Error("WAV не закрыт")))
    .toEqual({...result,message:"WAV не закрыт"});
});

it("consumes an immutable exact Play package receipt only once and never for another decoder",()=>{
  const table=Array.from({length:16},(_,i)=>i+1);
  const admitted=Object.freeze({...decoder,velocityCalibration:Object.freeze([...table]),decoderStatus:"verified-original" as const});
  const pack={model:"haster/Fermata-0.2B-v1" as const,runtime:"Alibaba/MNN" as const,
    manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,mnnPackaged:true,synthPackaged:true,
    soundbankPackaged:true,licenseEvidencePackaged:true,packageComplete:true,arm64Supported:true,
    generationReady:false as const,decoderStatus:"verified-original" as const,velocityCalibration:table};
  retainAdmittedPlayPackage(admitted,pack);
  expect(takeAdmittedPlayPackage(Object.freeze({...admitted}))).toBeUndefined();
  table[0]=99;
  const receipt=takeAdmittedPlayPackage(admitted);
  expect(receipt?.velocityCalibration?.[0]).toBe(1);
  expect(Object.isFrozen(receipt)).toBe(true);
  expect(takeAdmittedPlayPackage(admitted)).toBeUndefined();
  expect(()=>retainAdmittedPlayPackage(admitted,{...pack,arm64Supported:false})).toThrow();
});
