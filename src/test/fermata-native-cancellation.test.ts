import {afterEach,describe,expect,it,vi} from "vitest";

// The mock represents only Android command acknowledgements, never music.
const driver=vi.hoisted(()=>({
  releases:[] as Array<()=>void>,
  requests:[] as string[],
  cancels:[] as string[],
  generationRequests:[] as Array<{operationId:string;audioSessionId:number}>,
  rejectGeneration:false,
  rejectNativeObject:false,
  outputTokens:["<BAR>","<EOS>"] as string[],
}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({
    prepareModel:({operationId}:{operationId:string})=>new Promise(resolve=>{
      driver.requests.push(operationId);
      driver.releases.push(()=>resolve({operationId,modelDirectory:"/private/fermata-mnn-v1"}));
    }),
    cancelPreparation:({operationId}:{operationId:string})=>{
      driver.cancels.push(operationId);
      return new Promise<void>(()=>{});
    },
    encodeHeader:async({tokens,prefixTokens}:{tokens:string[];prefixTokens:string[]})=>({
      tokenIds:[...tokens,...prefixTokens].map((_,i)=>i),
    }),
    generateIds:async({operationId,audioSessionId}:{operationId:string;audioSessionId:number})=>{
      driver.generationRequests.push({operationId,audioSessionId});
      if(driver.rejectGeneration)throw Error("Model must be verified again");
      if(driver.rejectNativeObject)throw {message:"MNN: не удалось загрузить веса музыкальной модели"};
      return {operationId,tokenIds:driver.outputTokens.map((_,i)=>100+i),tokens:driver.outputTokens};
    },
    decodeTokens:async()=>({tokens:driver.outputTokens}),
  }),
}));
import {prepareNativeFermataModel,generateNativeFermataTokens} from "../lib/sw/fermata-native";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";

afterEach(()=>{vi.useRealTimers();});
describe("Fermata operation-scoped cancellation",()=>{
  it("does not keep a completed preparation locked behind a lost cancel acknowledgement",async()=>{
    vi.useFakeTimers();
    const controller=new AbortController();
    const first=prepareNativeFermataModel(controller.signal);
    const stopped=expect(first).rejects.toThrow("Подготовка модели остановлена");
    expect(driver.requests).toHaveLength(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(2100);
    expect(driver.cancels).toEqual([driver.requests[0]]);
    // A timeout alone must NOT permit a second native preparation.
    await expect(prepareNativeFermataModel()).rejects.toThrow("ещё завершается");
    driver.releases.shift()!();
    await stopped;
    // Once the real operation settles, a lost cancel receipt cannot brick it.
    const second=prepareNativeFermataModel();
    expect(driver.requests).toHaveLength(2);
    expect(driver.requests[1]).not.toBe(driver.requests[0]);
    driver.releases.shift()!();
    await expect(second).resolves.toBe("/private/fermata-mnn-v1");
  });
  it("reuses explicit session preparation but preserves native revalidation and standalone preparation",async()=>{
    const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:90,keySignature:0,
      mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!h.ok)throw Error(h.reason);
    const before=driver.requests.length;
    const preparation=prepareNativeFermataModel();
    driver.releases.shift()!();
    await preparation;
    expect(driver.requests).toHaveLength(before+1);
    // Mock receipts exercise command routing only, not musical inference.
    const signal=new AbortController().signal;
    await expect(generateNativeFermataTokens(h.value,20,"moderate",signal,false,[],7,true))
      .resolves.toEqual(["<BAR>","<EOS>"]);
    await expect(generateNativeFermataTokens(h.value,20,"moderate",signal,false,[],7,true))
      .resolves.toEqual(["<BAR>","<EOS>"]);
    expect(driver.requests).toHaveLength(before+1);
    expect(driver.generationRequests.slice(-2).map(x=>x.audioSessionId)).toEqual([7,7]);
    expect(driver.generationRequests.at(-1)?.operationId).not.toBe(driver.generationRequests.at(-2)?.operationId);
    driver.rejectGeneration=true;
    try{
      await expect(generateNativeFermataTokens(h.value,20,"moderate",signal,false,[],7,true))
        .rejects.toThrow("Model must be verified again");
      expect(driver.requests).toHaveLength(before+1);
    }finally{driver.rejectGeneration=false;}
    driver.rejectNativeObject=true;
    try{
      await expect(generateNativeFermataTokens(h.value,20,"moderate",signal,false,[],7,true))
        .rejects.toThrow("MNN: не удалось загрузить веса музыкальной модели");
    }finally{driver.rejectNativeObject=false;}
    const standalone=generateNativeFermataTokens(h.value,20);
    expect(driver.requests).toHaveLength(before+2);
    driver.releases.shift()!();
    await expect(standalone).resolves.toEqual(["<BAR>","<EOS>"]);
  });
});
