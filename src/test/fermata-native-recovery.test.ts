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
  driver.generate.mockImplementation(async({operationId})=>({operationId,tokenIds:[1,2]}));
  driver.cancel.mockResolvedValue(undefined);
});
describe("Fermata first BAR recovery",()=>{
  it("retries a rejected first fragment with a distinct native operation",async()=>{
    driver.decode.mockResolvedValueOnce({tokens:["<PITCH_60>","<DURATION_24>"]})
      .mockResolvedValueOnce({tokens:["<BAR>","<TRK_0>"]});
    await expect(generateNativeFermataTokens(header,16)).resolves.toEqual(["<BAR>","<TRK_0>"]);
    expect(driver.prepare).toHaveBeenCalledTimes(1);
    expect(driver.generate).toHaveBeenCalledTimes(2);
    expect(driver.generate.mock.calls[0]![0].operationId).not.toBe(driver.generate.mock.calls[1]![0].operationId);
    expect(driver.generate.mock.calls[0]![0].timeoutMs).toBeLessThanOrEqual(110_000);
    expect(driver.generate.mock.calls[1]![0].timeoutMs).toBeLessThanOrEqual(driver.generate.mock.calls[0]![0].timeoutMs);
  });
  it("rejects two invalid starts without inserting or trimming a BAR",async()=>{
    driver.decode.mockResolvedValue({tokens:["<PITCH_60>","<BAR>"]});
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
        return {operationId,tokenIds:[1,2]};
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
      driver.decode.mockImplementationOnce(async()=>{
        time+=8000;return {tokens:["<PITCH_60>","<BAR>"]};
      }).mockResolvedValueOnce({tokens:["<BAR>","<TRK_0>"]});
      await expect(generateNativeFermataTokens(header,16)).resolves.toEqual(["<BAR>","<TRK_0>"]);
      expect(driver.generate.mock.calls.map(c=>c[0].timeoutMs)).toEqual([110_000,102_000]);
    }finally{clock.mockRestore();}
  });
  it("does not retry a native inference failure",async()=>{
    driver.generate.mockRejectedValue(new Error("Native failure"));
    await expect(generateNativeFermataTokens(header,16)).rejects.toThrow("Native failure");
    expect(driver.generate).toHaveBeenCalledTimes(1);
  });
  it("does not retry after cancellation",async()=>{
    const controller=new AbortController();
    driver.decode.mockImplementation(async()=>{
      controller.abort();return {tokens:["<PITCH_60>","<BAR>"]};
    });
    await expect(generateNativeFermataTokens(header,16,"moderate",controller.signal)).rejects.toThrow("остановлена");
    expect(driver.generate).toHaveBeenCalledTimes(1);
  });
});
