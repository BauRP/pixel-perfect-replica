import {it,expect,vi} from "vitest";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {runFermataWithLiveInputs,runNativeFermataSession,type OriginalFermataDecoder} from "../lib/sw/fermata-session";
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

it("bounds terminal sensor cleanup and retains its exact owner until a later Play confirms release",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  let finish!:()=>void;
  const receipt=new Promise<void>(resolve=>{finish=resolve;});
  const oldClose=vi.fn(()=>receipt);
  const newClose=vi.fn(async()=>{});
  driver.create.mockReset().mockReturnValueOnce({close:oldClose,inputs})
    .mockReturnValueOnce({close:newClose,inputs});
  const play=()=>runFermataWithLiveInputs(DEFAULT_SETTINGS,[],()=>[],diagnostic);
  try{
    const first=play();
    const rejected=expect(first).rejects.toThrow("ещё заняты");
    await vi.advanceTimersByTimeAsync(8000);await rejected;
    expect(driver.create).toHaveBeenCalledTimes(1);
    expect(oldClose).toHaveBeenCalledTimes(1);
    const next=play();
    await vi.advanceTimersByTimeAsync(0);
    expect(oldClose).toHaveBeenCalledTimes(2);
    expect(driver.create).toHaveBeenCalledTimes(1);
    finish();
    expect(await next).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(driver.create).toHaveBeenCalledTimes(2);
    expect(newClose).toHaveBeenCalledTimes(1);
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
