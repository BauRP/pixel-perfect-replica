import {it,expect,vi} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {createNativeSonivoxRenderer,generateNativeFermataTokens,parseFermataPackageStatus} from "../lib/sw/fermata-native";
import {MusicDispatchDeferredError} from "../lib/sw/continuous-midi-scores";
const driver=vi.hoisted(()=>({encode:vi.fn(),generate:vi.fn(),cancel:vi.fn(),inspect:vi.fn()}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({encodeHeader:driver.encode,generateIds:driver.generate,cancelGeneration:driver.cancel,inspect:driver.inspect}),
}));
const header=()=>{
  const result=createFermataHeader({genre:"jazz",ensemble:"solo",tempoBpm:100,keySignature:0,mode:"major",
    numerator:4,denominator:4,programs:[4],drums:false});
  if(!result.ok)throw Error(result.reason);
  return result.value;
};
it("defers actual Android inference after tokenizer completion without leaking the native generation guard",async()=>{
  const h=header();
  const receipt={tokenIds:h.tokens.map(()=>1)};
  let release!:(value:unknown)=>void;
  driver.encode.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}))
    .mockResolvedValueOnce(receipt);
  driver.generate.mockReset().mockRejectedValueOnce(Error("actual native failure"));
  let permitted=true;
  const pending=generateNativeFermataTokens(h,16,"moderate",undefined,false,[],0,true,undefined,()=>{
    if(!permitted)throw new MusicDispatchDeferredError("hold");
  });
  for(let i=0;i<20&&!release;i++)await Promise.resolve();
  expect(release).toBeTypeOf("function");
  permitted=false;release(receipt);
  await expect(pending).rejects.toThrow(MusicDispatchDeferredError);
  expect(driver.generate).not.toHaveBeenCalled();
  permitted=true;
  await expect(generateNativeFermataTokens(h,16,"moderate",undefined,false,[],0,true,undefined,()=>{}))
    .rejects.toThrow("actual native failure");
  expect(driver.generate).toHaveBeenCalledTimes(1);
});
it("does not invoke native inference after cancellation during the tokenizer call",async()=>{
  const h=header(),abort=new AbortController();
  let release!:(value:unknown)=>void;
  driver.encode.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  driver.generate.mockReset();
  const admission=vi.fn();
  const pending=generateNativeFermataTokens(h,16,"moderate",abort.signal,false,[],0,true,undefined,admission);
  for(let i=0;i<20&&!release;i++)await Promise.resolve();
  expect(release).toBeTypeOf("function");
  abort.abort();release({tokenIds:h.tokens.map(()=>1)});
  await expect(pending).rejects.toThrow("остановлена");
  expect(admission).not.toHaveBeenCalled();
  expect(driver.generate).not.toHaveBeenCalled();
});


it("allows one genuine fresh opening retry after slow load only within the shared live budget",async()=>{
  const h=header();
  let now=100;
  const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
  try{
    driver.encode.mockReset().mockResolvedValue({tokenIds:h.tokens.map(()=>1)});
    driver.generate.mockReset().mockImplementationOnce(async({operationId})=>{
      now+=15_000;
      return {operationId,tokenIds:[1],tokens:["<EOS>"]};
    }).mockImplementationOnce(async({operationId})=>({operationId,tokenIds:[2,1],tokens:["<BAR>","<EOS>"]}));
    await expect(generateNativeFermataTokens(h,16,"moderate",undefined,false,[],0,true,100_100))
      .resolves.toEqual(["<BAR>","<EOS>"]);
    expect(driver.generate).toHaveBeenCalledTimes(2);
    const first=driver.generate.mock.calls[0]![0];
    const second=driver.generate.mock.calls[1]![0];
    expect(second.operationId).not.toBe(first.operationId);
    expect(second.timeoutMs).toBe(first.timeoutMs-15_000);
    for(const deadline of [undefined,now+40_000]){
      driver.generate.mockReset().mockImplementationOnce(async({operationId})=>{
        now+=15_000;
        return {operationId,tokenIds:[1],tokens:["<EOS>"]};
      });
      await expect(generateNativeFermataTokens(h,16,"moderate",undefined,false,[],0,true,deadline)).rejects.toThrow();
      expect(driver.generate).toHaveBeenCalledTimes(1);
    }
  }finally{clock.mockRestore();}
});

it("reuses only the explicit Play package snapshot, retaining standalone inspection",async()=>{
  const valid={model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",
    manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,mnnPackaged:true,
    synthPackaged:true,soundbankPackaged:true,licenseEvidencePackaged:true,
    packageComplete:true,arm64Supported:true,generationReady:false};
  const receipt=parseFermataPackageStatus(valid)!;
  driver.inspect.mockReset().mockResolvedValue(valid);
  const admitted=createNativeSonivoxRenderer(()=>0,receipt);
  await expect(admitted.ready()).resolves.toBe(true);
  await expect(admitted.ready()).resolves.toBe(true);
  expect(driver.inspect).not.toHaveBeenCalled();
  await expect(createNativeSonivoxRenderer(()=>0,{...receipt,arm64Supported:false}).ready()).resolves.toBe(false);
  await expect(createNativeSonivoxRenderer(()=>0,{...receipt,synthPackaged:false}).ready()).resolves.toBe(false);
  expect(driver.inspect).not.toHaveBeenCalled();
  await expect(createNativeSonivoxRenderer().ready()).resolves.toBe(true);
  expect(driver.inspect).toHaveBeenCalledTimes(1);
});
