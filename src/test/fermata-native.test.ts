import {describe,it,expect} from "vitest";
import {explainFermataAvailability,parseFermataPackageStatus,matchesReviewedFermataCalibration} from "../lib/sw/fermata-native";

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
