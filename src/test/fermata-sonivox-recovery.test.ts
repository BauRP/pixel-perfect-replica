import {describe,it,expect,vi} from "vitest";
const driver=vi.hoisted(()=>({
  operations:[] as string[],releases:[] as string[],cancels:[] as string[],
  failRelease:false,
  failRenderObject:false,
  firstPacket:undefined as unknown,
  reads:[] as Array<{renderId:string;fromFrame:number;frameCount:number}>,
  binds:[] as Array<{renderId:string;audioSessionId:number;startRequestId:number}>,
  releaseGate:null as null|Promise<void>,
  renderGate:null as null|Promise<void>,
  releaseProof:true,
  mismatchedProof:false,
  bindGate:null as null|Promise<void>,
  bindFailure:false,
  bindReceiptOverride:undefined as unknown,
}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({
    renderMidi:async(input:{frames:number;operationId:string})=>{
      driver.operations.push(input.operationId);
      if(driver.renderGate)await driver.renderGate;
      if(driver.failRenderObject)throw {message:"Недостаточно свободного места для создания музыки"};
      return {frames:input.frames,operationId:input.operationId,renderId:"00000000-0000-0000-0000-000000000001",
        ...(driver.firstPacket===undefined?{}:{firstPacket:driver.firstPacket})};
    },
    readMidiPcm:async(input:{renderId:string;fromFrame:number;frameCount:number})=>{
      driver.reads.push(input);
      return {...input,pcm:btoa("\x00".repeat(input.frameCount*4))};
    },
    bindMidiPcm:async(input:{renderId:string;audioSessionId:number;startRequestId:number})=>{
      driver.binds.push(input);
      if(driver.bindFailure)throw {message:"Недостаточно оперативной памяти для подключения звука"};
      if(driver.bindGate)await driver.bindGate;
      return driver.bindReceiptOverride===undefined?{...input,bound:true}:driver.bindReceiptOverride;
    },
    cancelMidiRender:async(input:{operationId:string})=>{driver.cancels.push(input.operationId);},
    releaseMidiPcm:async(input:{operationId:string})=>{
      driver.releases.push(input.operationId);
      if(driver.failRelease)throw Error("native cleanup failed");
      if(driver.releaseGate)await driver.releaseGate;
      if(driver.mismatchedProof)return {releasedOperationId:"other"};
      if(driver.releaseProof)return {releasedOperationId:input.operationId};
      return undefined;
    },
  }),
}));
import {createNativeSonivoxRenderer,recoverNativeSonivoxRelease} from "../lib/sw/fermata-native";
const score=()=>({durationUs:60_000_000,notes:[{track:0,channel:0,program:4,pitch:60,velocity:96,startUs:0,endUs:60_000_000}]});
describe("operation-scoped Sonivox cleanup recovery",()=>{
  it("retries only an explicitly ended owner after a failed native release",async()=>{
    const first=createNativeSonivoxRenderer(),second=createNativeSonivoxRenderer();
    try{
      await first.beginScore!(score(),2_880_000);
      const id=driver.operations.at(-1);
      expect(id).toBeDefined();
      await expect(recoverNativeSonivoxRelease()).rejects.toThrow("активной партитурой");
      expect(driver.releases).toEqual([]);
      driver.failRelease=true;
      await expect(first.endScore!()).rejects.toThrow("native cleanup failed");
      await expect(second.beginScore!(score(),2_880_000)).rejects.toThrow("занят");
      driver.failRelease=false;
      await recoverNativeSonivoxRelease();
      expect(driver.releases).toEqual([id,id]);
      expect(driver.cancels).toEqual([id,id]);
      await second.beginScore!(score(),2_880_000);
      expect(driver.operations.at(-1)).not.toBe(id);
      await first.endScore!();
      expect(driver.releases).toEqual([id,id]);
      await second.endScore!();
    }finally{
      driver.failRelease=false;
      await first.endScore!();
      await second.endScore!();
    }
  });
});


it("Stop releases the recovery wait immediately but never unlocks the old native owner",async()=>{
  const first=createNativeSonivoxRenderer(),second=createNativeSonivoxRenderer();
  const controller=new AbortController();
  let release!:()=>void;
  try{
    await first.beginScore!(score(),2_880_000);
    driver.failRelease=true;
    await expect(first.endScore!()).rejects.toThrow("native cleanup failed");
    driver.failRelease=false;
    driver.releaseGate=new Promise<void>(resolve=>{release=resolve;});
    const before=driver.releases.length;
    const recovering=recoverNativeSonivoxRelease(controller.signal);
    const assertion=expect(recovering).rejects.toThrow("остановлено");
    for(let i=0;i<40&&driver.releases.length===before;i++)await Promise.resolve();
    expect(driver.releases.length).toBe(before+1);
    controller.abort();await assertion;
    await expect(second.beginScore!(score(),2_880_000)).rejects.toThrow("занят");
    release();driver.releaseGate=null;
    await recoverNativeSonivoxRelease();
    await second.beginScore!(score(),2_880_000);
    await second.endScore!();
  }finally{
    release?.();driver.releaseGate=null;driver.failRelease=false;
    await first.endScore!();await second.endScore!();
  }
});
it("does not dispatch an abandoned cleanup retry if the new Play is already revoked",async()=>{
  const first=createNativeSonivoxRenderer();
  const controller=new AbortController();
  try{
    await first.beginScore!(score(),2_880_000);
    driver.failRelease=true;
    await expect(first.endScore!()).rejects.toThrow("native cleanup failed");
    driver.failRelease=false;
    const before=driver.cancels.length;
    const recovering=recoverNativeSonivoxRelease(controller.signal);
    controller.abort();
    await expect(recovering).rejects.toThrow("остановлено");
    expect(driver.cancels.length).toBe(before);
    await recoverNativeSonivoxRelease();
  }finally{driver.failRelease=false;await first.endScore!();}
});

it("binds the completed first score only with an exact positive START identity",async()=>{
  const renderer=createNativeSonivoxRenderer();
  try{
    await renderer.beginScore!(score(),2_880_000);
    const before=driver.binds.length;
    await expect(renderer.bindAudioSession(7,0)).rejects.toThrow("Не подтверждён");
    await expect(renderer.bindAudioSession(7,Number.NaN)).rejects.toThrow("Не подтверждён");
    expect(driver.binds).toHaveLength(before);
    const expected={renderId:"00000000-0000-0000-0000-000000000001",audioSessionId:7,startRequestId:41};
    for(const wrong of [null,{...expected,bound:false},{...expected,bound:true,startRequestId:42},
      {...expected,bound:true,audioSessionId:8},{...expected,bound:true,renderId:"another"}]){
      driver.bindReceiptOverride=wrong;
      await expect(renderer.bindAudioSession(7,41)).rejects.toThrow("не подтвердил");
    }
    driver.bindReceiptOverride=undefined;
    await renderer.bindAudioSession(7,41);
    expect(driver.binds.at(-1)).toEqual(expected);
  }finally{driver.bindReceiptOverride=undefined;await renderer.endScore!();}
});

it("uses only one exact cold first PCM receipt and clears it on end",async()=>{
  const renderer=createNativeSonivoxRenderer();
  const packet={renderId:"00000000-0000-0000-0000-000000000001",fromFrame:0,frameCount:12000,
    pcm:btoa(String.fromCharCode(17).repeat(48000))};
  const range={fromFrame:0,frameCount:12000,events:[]};
  driver.firstPacket=packet;
  const before=driver.reads.length;
  try{
    await renderer.beginScore!(score(),2_880_000);
    const first=await renderer.render(range);
    expect(first).toHaveLength(48000);
    expect(first[0]).toBe(17);
    expect(driver.reads).toHaveLength(before);
    await renderer.render(range);
    expect(driver.reads).toHaveLength(before+1);
    await renderer.endScore!();
    await expect(renderer.render(range)).rejects.toThrow("Некорректный диапазон");
    driver.firstPacket=undefined;
    await renderer.beginScore!(score(),2_880_000);
    await renderer.render(range);
    expect(driver.reads).toHaveLength(before+2);
  }finally{driver.firstPacket=undefined;await renderer.endScore!();}
});
it("rejects mismatched cold receipt and never accepts it for an existing audio session",async()=>{
  const packet={renderId:"00000000-0000-0000-0000-000000000001",fromFrame:0,frameCount:12000,
    pcm:btoa(String.fromCharCode(17).repeat(48000))};
  for(const bad of [{...packet,renderId:"another"},{...packet,fromFrame:1},{...packet,frameCount:1},{...packet,pcm:"AA=="}]){
    const renderer=createNativeSonivoxRenderer();
    driver.firstPacket=bad;
    try{await expect(renderer.beginScore!(score(),2_880_000)).rejects.toThrow();}
    finally{driver.firstPacket=undefined;await renderer.endScore!();}
  }
  const renderer=createNativeSonivoxRenderer(()=>7);
  driver.firstPacket=packet;
  try{await expect(renderer.beginScore!(score(),2_880_000)).rejects.toThrow("Некорректная начальная");}
  finally{driver.firstPacket=undefined;await renderer.endScore!();}
});

it("preserves a real native render failure and releases its exact owner before retry",async()=>{
  const renderer=createNativeSonivoxRenderer();
  driver.failRenderObject=true;
  try{
    await expect(renderer.beginScore!(score(),2_880_000)).rejects.toThrow("Недостаточно свободного места");
    const failed=driver.operations.at(-1);
    await renderer.endScore!();
    expect(driver.releases.at(-1)).toBe(failed);
    driver.failRenderObject=false;
    await renderer.beginScore!(score(),2_880_000);
    expect(driver.operations.at(-1)).not.toBe(failed);
  }finally{driver.failRenderObject=false;await renderer.endScore!();}
});

it("retains a confirmed score on an empty or foreign normal release receipt",async()=>{
  const renderer=createNativeSonivoxRenderer(),other=createNativeSonivoxRenderer();
  try{
    await renderer.beginScore!(score(),2_880_000);
    const id=driver.operations.at(-1);
    driver.releaseProof=false;
    await expect(renderer.endScore!()).rejects.toThrow("Не подтверждено");
    await expect(other.beginScore!(score(),2_880_000)).rejects.toThrow("занят");
    driver.mismatchedProof=true;
    await expect(recoverNativeSonivoxRelease()).rejects.toThrow("Не подтверждено");
    driver.mismatchedProof=false;driver.releaseProof=true;
    await recoverNativeSonivoxRelease();
    expect(driver.releases.slice(-3)).toEqual([id,id,id]);
    await other.beginScore!(score(),2_880_000);
  }finally{driver.releaseProof=true;driver.mismatchedProof=false;await renderer.endScore!();await other.endScore!();}
});
it("recovers a lost render callback only on matching native serial release proof",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  const renderer=createNativeSonivoxRenderer(),other=createNativeSonivoxRenderer();
  let finish!:()=>void;
  driver.renderGate=new Promise<void>(resolve=>{finish=resolve;});
  driver.releaseProof=false;
  try{
    const old=renderer.beginScore!(score(),2_880_000);
    const oldRejected=expect(old).rejects.toThrow("остановлен");
    const failedId=driver.operations.at(-1);
    const closing=renderer.endScore!();
    const rejected=expect(closing).rejects.toThrow("Не подтверждено");
    await vi.advanceTimersByTimeAsync(1100);
    await rejected;
    await expect(other.beginScore!(score(),2_880_000)).rejects.toThrow("занят");
    driver.mismatchedProof=true;
    const mismatch=recoverNativeSonivoxRelease();
    const mismatchRejected=expect(mismatch).rejects.toThrow("Не подтверждено");
    await vi.advanceTimersByTimeAsync(1100);
    await mismatchRejected;
    driver.mismatchedProof=false;driver.releaseProof=true;
    const retry=recoverNativeSonivoxRelease();
    await vi.advanceTimersByTimeAsync(1100);
    await retry;
    expect(driver.releases.slice(-3)).toEqual([failedId,failedId,failedId]);
    driver.renderGate=null;
    await renderer.beginScore!(score(),2_880_000);
    expect(driver.operations.at(-1)).not.toBe(failedId);
    finish();await oldRejected;
    await expect(renderer.render({fromFrame:0,frameCount:12000,events:[]})).resolves.toHaveLength(48000);
    await renderer.endScore!();
  }finally{
    finish?.();driver.renderGate=null;driver.releaseProof=true;driver.mismatchedProof=false;
    await renderer.endScore!();await other.endScore!();vi.useRealTimers();
  }
});

it("preserves native bind failure and times out a lost bind without unlocking the render",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  const renderer=createNativeSonivoxRenderer(),other=createNativeSonivoxRenderer();
  let finish!:()=>void;
  try{
    await renderer.beginScore!(score(),2_880_000);
    driver.bindFailure=true;
    await expect(renderer.bindAudioSession(7,41)).rejects.toThrow("Недостаточно оперативной памяти");
    driver.bindFailure=false;
    driver.bindGate=new Promise<void>(resolve=>{finish=resolve;});
    const pending=renderer.bindAudioSession(7,41);
    const timed=expect(pending).rejects.toThrow("Android не ответил");
    await vi.advanceTimersByTimeAsync(5100);
    await timed;
    driver.releaseProof=false;
    const closing=renderer.endScore!();
    const rejected=expect(closing).rejects.toThrow("Не подтверждено");
    await vi.advanceTimersByTimeAsync(1100);
    await rejected;
    await expect(other.beginScore!(score(),2_880_000)).rejects.toThrow("занят");
    driver.releaseProof=true;
    const recovery=recoverNativeSonivoxRelease();
    await vi.advanceTimersByTimeAsync(1100);
    await recovery;
    finish();driver.bindGate=null;
    await other.beginScore!(score(),2_880_000);
    await other.endScore!();
  }finally{
    finish?.();driver.bindFailure=false;driver.bindGate=null;driver.releaseProof=true;
    await renderer.endScore!();await other.endScore!();vi.useRealTimers();
  }
});
