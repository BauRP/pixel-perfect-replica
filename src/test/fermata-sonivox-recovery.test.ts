import {describe,it,expect,vi} from "vitest";
const driver=vi.hoisted(()=>({
  operations:[] as string[],releases:[] as string[],cancels:[] as string[],
  failRelease:false,
}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({
    renderMidi:async(input:{frames:number;operationId:string})=>{
      driver.operations.push(input.operationId);
      return {frames:input.frames,operationId:input.operationId,renderId:"00000000-0000-0000-0000-000000000001"};
    },
    cancelMidiRender:async(input:{operationId:string})=>{driver.cancels.push(input.operationId);},
    releaseMidiPcm:async(input:{operationId:string})=>{
      driver.releases.push(input.operationId);
      if(driver.failRelease)throw Error("native cleanup failed");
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
