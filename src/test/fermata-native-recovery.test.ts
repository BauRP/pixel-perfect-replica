import {beforeEach,describe,expect,it,vi} from "vitest";

// Only bridge metadata is mocked. No mock tokens are used by the player.
const driver=vi.hoisted(()=>({
  generate:vi.fn(),
  decode:vi.fn(),
  prepare:vi.fn(),
  encode:vi.fn(),
  cancel:vi.fn(),
}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({
    prepareModel:driver.prepare,encodeHeader:driver.encode,
    generateIds:driver.generate,decodeTokens:driver.decode,cancelGeneration:driver.cancel,
  }),
}));
import {generateNativeFermataTokens} from "../lib/sw/fermata-native";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";

const built=createFermataHeader({
  genre:"classical",ensemble:"solo",tempoBpm:120,keySignature:0,mode:"major",
  numerator:4,denominator:4,programs:[0],drums:false,
});
if(!built.ok)throw new Error(built.reason);
const header=built.value;

beforeEach(()=>{
  vi.resetAllMocks();
  driver.prepare.mockImplementation(async({operationId})=>({operationId,modelDirectory:"/private/fermata-mnn-v1"}));
  driver.encode.mockImplementation(async({tokens,prefixTokens})=>({tokenIds:[...tokens,...prefixTokens].map(()=>1)}));
  driver.generate.mockImplementation(async({operationId})=>({operationId,tokenIds:[1,2],tokens:["<BAR>","<TRK_0>"]}));
  driver.cancel.mockResolvedValue(undefined);
});
describe("Fermata first BAR recovery",()=>{
  it("retries a rejected first fragment with a distinct native operation",async()=>{
    driver.generate.mockImplementationOnce(async({operationId})=>({operationId,tokenIds:[1],tokens:["<PITCH_60>"]}));
    await expect(generateNativeFermataTokens(header,16)).resolves.toEqual(["<BAR>","<TRK_0>"]);
    expect(driver.prepare).toHaveBeenCalledTimes(1);
    expect(driver.generate).toHaveBeenCalledTimes(2);
    expect(driver.decode).not.toHaveBeenCalled();
    expect(driver.generate.mock.calls[0]![0].operationId).not.toBe(driver.generate.mock.calls[1]![0].operationId);
    expect(driver.generate.mock.calls[0]![0].timeoutMs).toBeLessThanOrEqual(110_000);
    expect(driver.generate.mock.calls[1]![0].timeoutMs).toBeLessThanOrEqual(driver.generate.mock.calls[0]![0].timeoutMs);
  });
  it("rejects two invalid starts without inserting or trimming a BAR",async()=>{
    driver.generate.mockImplementation(async({operationId})=>({operationId,tokenIds:[1],tokens:["<PITCH_60>"]}));
    await expect(generateNativeFermataTokens(header,16)).rejects.toThrow("must start");
    expect(driver.generate).toHaveBeenCalledTimes(2);
  });
  it("rejects a real result received after the shared deadline",async()=>{
    const clock=vi.spyOn(performance,"now");
    let time=1000;
    clock.mockImplementation(()=>time);
    try{
      driver.generate.mockImplementation(async({operationId})=>{
        time+=110_001;
        return {operationId,tokenIds:[1,2],tokens:["<BAR>","<TRK_0>"]};
      });
      await expect(generateNativeFermataTokens(header,16)).rejects.toThrow("Истекло время");
      expect(driver.generate).toHaveBeenCalledTimes(1);
      expect(driver.decode).not.toHaveBeenCalled();
    }finally{clock.mockRestore();}
  });
  it("passes only the remaining budget after an invalid opening",async()=>{
    const clock=vi.spyOn(performance,"now");
    let time=1000;
    clock.mockImplementation(()=>time);
    try{
      driver.generate.mockImplementationOnce(async({operationId})=>{
        time+=8000;return {operationId,tokenIds:[1],tokens:["<PITCH_60>"]};
      });
      await expect(generateNativeFermataTokens(header,16)).resolves.toEqual(["<BAR>","<TRK_0>"]);
      expect(driver.generate.mock.calls.map(c=>c[0].timeoutMs)).toEqual([110_000,102_000]);
    }finally{clock.mockRestore();}
  });
  it("shares the original composition deadline across continuation requests",async()=>{
    const clock=vi.spyOn(performance,"now");let time=1000;
    clock.mockImplementation(()=>time);
    try{
      const signal=new AbortController().signal,deadline=121000;
      driver.generate.mockImplementationOnce(async({operationId})=>{
        time=90000;return {operationId,tokenIds:[1,2],tokens:["<BAR>","<TRK_0>"]};
      }).mockImplementationOnce(async({operationId})=>({operationId,tokenIds:[3,4,5,6,7],tokens:["<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_24>","<VELOCITY_9>"]}));
      const prefix=await generateNativeFermataTokens(header,16,"moderate",signal,false,[],0,true,deadline);
      await generateNativeFermataTokens(header,16,"moderate",signal,false,prefix,0,true,deadline);
      expect(driver.generate.mock.calls.map(c=>c[0].timeoutMs)).toEqual([110000,31000]);
      time=deadline;
      await expect(generateNativeFermataTokens(header,16,"moderate",signal,false,[],0,true,deadline)).rejects.toThrow("Истекло время");
      expect(driver.generate).toHaveBeenCalledTimes(2);
      expect(driver.encode).toHaveBeenCalledTimes(2);
    }finally{clock.mockRestore();}
  });
  it("includes token encoding in the remaining composition budget",async()=>{
    const clock=vi.spyOn(performance,"now");let time=1000;
    clock.mockImplementation(()=>time);
    try{
      driver.encode.mockImplementation(async({tokens,prefixTokens})=>{
        time=3000;return {tokenIds:[...tokens,...prefixTokens].map(()=>1)};
      });
      await expect(generateNativeFermataTokens(header,16,"moderate",undefined,false,[],0,true,3000)).rejects.toThrow("Истекло время");
      expect(driver.generate).not.toHaveBeenCalled();
    }finally{clock.mockRestore();}
  });
  it("rejects a missing same-operation token receipt without a second bridge call",async()=>{
    driver.generate.mockImplementation(async({operationId})=>({operationId,tokenIds:[1,2]}));
    await expect(generateNativeFermataTokens(header,16)).rejects.toThrow("не вернула настоящие");
    expect(driver.generate).toHaveBeenCalledTimes(1);
    expect(driver.decode).not.toHaveBeenCalled();
  });
  it("does not retry a native inference failure",async()=>{
    driver.generate.mockRejectedValue(new Error("Native failure"));
    await expect(generateNativeFermataTokens(header,16)).rejects.toThrow("Native failure");
    expect(driver.generate).toHaveBeenCalledTimes(1);
  });
  it("does not retry after cancellation",async()=>{
    const controller=new AbortController();
    driver.generate.mockImplementation(async({operationId})=>{
      controller.abort();return {operationId,tokenIds:[1],tokens:["<PITCH_60>"]};
    });
    await expect(generateNativeFermataTokens(header,16,"moderate",controller.signal)).rejects.toThrow("остановлена");
    expect(driver.generate).toHaveBeenCalledTimes(1);
  });
});
