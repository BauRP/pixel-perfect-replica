import {describe,it,expect} from "vitest";
import {readNativeFermataGenerationReceipt} from "../lib/sw/fermata-generation-receipt";
import {explainFermataAvailability,parseFermataPackageStatus,matchesReviewedFermataCalibration,matchesReviewedFermataDecoder} from "../lib/sw/fermata-native";

const status={
  model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",
  manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,
  mnnPackaged:true,synthPackaged:true,soundbankPackaged:true,
  licenseEvidencePackaged:true,packageComplete:true,arm64Supported:true,
  generationReady:true,
};

describe("real Fermata package gate (no invented music)",()=>{
  it("rejects missing or mismatched model metadata",()=>{
    expect(parseFermataPackageStatus(null)).toBeNull();
    expect(parseFermataPackageStatus({...status,model:"fake-model"})).toBeNull();
    expect(parseFermataPackageStatus({...status,tokenizerPackaged:"yes"})).toBeNull();
  });
  it("rejects a contradictory complete package response",()=>{
    for(const field of ["manifestPresent","modelPackaged","tokenizerPackaged","mnnPackaged","synthPackaged","soundbankPackaged","licenseEvidencePackaged"])
      expect(parseFermataPackageStatus({...status,[field]:false})).toBeNull();
    expect(parseFermataPackageStatus({...status,arm64Supported:false})?.arm64Supported).toBe(false);
  });
  it("never reports generation ready just because the APK has model files",()=>{
    const parsed=parseFermataPackageStatus(status);
    expect(parsed).not.toBeNull();
    expect(parsed?.packageComplete).toBe(true);
    expect(parsed?.generationReady).toBe(false);
    expect(explainFermataAvailability(parsed)).toContain("ещё не подключены");
  });
  it("binds the decoder table to the independently reviewed package, without enabling generation",()=>{
    const values=Array.from({length:16},(_,i)=>i+1);
    expect(matchesReviewedFermataCalibration(parseFermataPackageStatus(status),values)).toBe(false);
    const complete=parseFermataPackageStatus({...status,velocityCalibration:values});
    expect(complete?.generationReady).toBe(false);
    expect(matchesReviewedFermataCalibration(complete,values)).toBe(true);
    expect(matchesReviewedFermataCalibration(complete,values.map(x=>x+1))).toBe(false);
    expect(Object.isFrozen(complete?.velocityCalibration)).toBe(true);
    values[0]=0;
    expect(complete?.velocityCalibration?.[0]).toBe(1);
    expect(parseFermataPackageStatus({...status,velocityCalibration:values})).toBeNull();
    expect(parseFermataPackageStatus({...status,packageComplete:false,velocityCalibration:Array.from({length:16},(_,i)=>i+1)})).toBeNull();
  });
  it("distinguishes absent and incomplete packages without asking for network",()=>{
    const base=parseFermataPackageStatus(status)!;
    expect(explainFermataAvailability(null)).toContain("не подключены");
    expect(explainFermataAvailability({...base,manifestPresent:false})).toContain("не входят в APK");
    expect(explainFermataAvailability({...base,packageComplete:false})).toContain("неполный");
    expect(explainFermataAvailability({...base,arm64Supported:false})).toContain("ARM64");
  });
});

describe("single original generation receipt",()=>{
  it("retains immutable actual tokens in the returned order",()=>{
    const tokens=["<BAR>","<TRK_0>","<BAR>"];
    const result=readNativeFermataGenerationReceipt({operationId:"op",tokenIds:[2,3,2],tokens},"op",3);
    expect(result).toEqual(tokens);
    expect(Object.isFrozen(result)).toBe(true);
    tokens[0]="changed";
    expect(result[0]).toBe("<BAR>");
  });
  it("rejects missing, inconsistent, sparse or oversized replies",()=>{
    const valid={operationId:"op",tokenIds:[2,3,2],tokens:["<BAR>","<TRK_0>","<BAR>"]};
    for(const invalid of [null,{...valid,operationId:"stale"},{...valid,tokens:undefined},
      {...valid,tokens:["<BAR>"]},{...valid,tokenIds:[2,3,9507]},{...valid,tokenIds:[2,,2]},
      {...valid,tokens:["<BAR>","<TRK_0>","<EOS>"]},{...valid,tokens:["<BAR>","<BAR>","<BAR>"]},
      {...valid,tokens:["<BAR>","","<BAR>"]},{...valid,tokenIds:[],tokens:[]}])
      expect(()=>readNativeFermataGenerationReceipt(invalid,"op",3)).toThrow();
    expect(()=>readNativeFermataGenerationReceipt(valid,"op",2)).toThrow();
  });
});


it("requires independent codec approval in addition to calibration",()=>{
  const values=Array.from({length:16},(_,i)=>i+1);
  expect(parseFermataPackageStatus({...status,decoderStatus:"verified-original"})).toBeNull();
  expect(parseFermataPackageStatus({...status,velocityCalibration:values,decoderStatus:"not-implemented"})).toBeNull();
  expect(matchesReviewedFermataDecoder(parseFermataPackageStatus({...status,velocityCalibration:values}),values)).toBe(false);
  const reviewed=parseFermataPackageStatus({...status,velocityCalibration:values,decoderStatus:"verified-original"});
  expect(matchesReviewedFermataDecoder(reviewed,values)).toBe(true);
  expect(matchesReviewedFermataDecoder(reviewed,values.map(x=>x+1))).toBe(false);
  expect(reviewed?.generationReady).toBe(false);
});

it("keeps the authorized SoundWorld velocity profile separate from original decoder admission",()=>{
  const values=[4,12,20,28,36,44,52,60,68,76,84,92,100,108,116,124];
  const base={model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",manifestPresent:true,modelPackaged:true,
    tokenizerPackaged:true,mnnPackaged:true,synthPackaged:true,soundbankPackaged:true,licenseEvidencePackaged:true,
    packageComplete:true,arm64Supported:true,velocityCalibration:values,decoderStatus:"verified-compatible-v1"};
  const compatible=parseFermataPackageStatus(base);
  expect(compatible?.decoderStatus).toBe("verified-compatible-v1");
  expect(matchesReviewedFermataDecoder(compatible,values,"verified-compatible-v1")).toBe(true);
  expect(matchesReviewedFermataDecoder(compatible,values)).toBe(false);
  expect(matchesReviewedFermataDecoder(parseFermataPackageStatus({...base,decoderStatus:"verified-original"}),values,"verified-compatible-v1")).toBe(false);
  expect(parseFermataPackageStatus({...base,velocityCalibration:values.map(v=>v-1)})).toBeNull();
  expect(parseFermataPackageStatus({...base,packageComplete:false})).toBeNull();
  expect(compatible?.generationReady).toBe(false);
});


it("treats warm cache evidence as optional and never as playback authorization",()=>{
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:true})?.preparedCacheWarm).toBe(true);
  expect(parseFermataPackageStatus(status)?.preparedCacheWarm).toBeUndefined();
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:"true"})?.preparedCacheWarm).toBeUndefined();
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:true,packageComplete:false})?.preparedCacheWarm).toBeUndefined();
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:true,arm64Supported:false})?.preparedCacheWarm).toBeUndefined();
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:true})?.generationReady).toBe(false);
});


it("accepts only positive noncontradictory idle cold-cache evidence",()=>{
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:false,preparedCacheCold:true})?.preparedCacheCold).toBe(true);
  for(const variant of [{preparedCacheWarm:true,preparedCacheCold:true},{preparedCacheCold:true},{preparedCacheWarm:false,preparedCacheCold:false},{preparedCacheWarm:false,preparedCacheCold:"true"},{preparedCacheWarm:false,preparedCacheCold:true,arm64Supported:false},{preparedCacheWarm:false,preparedCacheCold:true,packageComplete:false}]){
    const parsed=parseFermataPackageStatus({...status,...variant});
    expect(parsed?.preparedCacheCold).toBeUndefined();
  }
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:true,preparedCacheCold:true})?.preparedCacheWarm).toBeUndefined();
  expect(parseFermataPackageStatus({...status,preparedCacheWarm:false,preparedCacheCold:true})?.generationReady).toBe(false);
});


it("preserves the positive idle cold receipt through the exact one-use Play package reparse",()=>{
  const cold=parseFermataPackageStatus({...status,preparedCacheWarm:false,preparedCacheCold:true});
  expect(cold?.preparedCacheWarm).toBe(false);
  expect(parseFermataPackageStatus(cold)).toEqual(cold);
});
