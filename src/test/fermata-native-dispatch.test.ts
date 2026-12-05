import {it,expect,vi} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {generateNativeFermataTokens} from "../lib/sw/fermata-native";
import {MusicDispatchDeferredError} from "../lib/sw/continuous-midi-scores";
const driver=vi.hoisted(()=>({encode:vi.fn(),generate:vi.fn(),cancel:vi.fn()}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({encodeHeader:driver.encode,generateIds:driver.generate,cancelGeneration:driver.cancel}),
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
