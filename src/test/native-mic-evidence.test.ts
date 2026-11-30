import {describe,it,expect} from "vitest";
import {acceptMicEvidence} from "../lib/sw/native-sensors";

describe("native microphone evidence",()=>{
  const now=20_000;
  it("rejects delayed results from old physical input",()=>{
    expect(acceptMicEvidence({timestamp:19_999,routeGeneration:4},5,now,2000)).toBe(false);
    expect(acceptMicEvidence({timestamp:19_999,routeGeneration:5},5,now,2000)).toBe(true);
  });
  it("rejects missing, fractional and future/stale evidence",()=>{
    for(const item of [{timestamp:19_999},{timestamp:19_999,routeGeneration:1.5},
      {timestamp:21_001,routeGeneration:5},{timestamp:17_999,routeGeneration:5}])
      expect(acceptMicEvidence(item,0,now,2000)).toBe(false);
  });
});
