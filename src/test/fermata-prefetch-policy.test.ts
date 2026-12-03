import {describe,it,expect} from "vitest";
import {allowsFermataPrefetch} from "../lib/sw/fermata-prefetch-policy";
describe("Fermata speculative resource policy",()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80};
  it("uses only fresh complete Android measurements",()=>{
    expect(allowsFermataPrefetch(good,1000,16000,"auto")).toBe(true);
    expect(allowsFermataPrefetch(good,1000,16001,"auto")).toBe(false);
    expect(allowsFermataPrefetch(good,1000,999,"auto")).toBe(false);
    expect(allowsFermataPrefetch(null,1000,1000,"auto")).toBe(false);
    expect(allowsFermataPrefetch({battery:80},1000,1000,"auto")).toBe(false);
  });
  it("respects memory, heat and existing charge thresholds",()=>{
    for(const health of [{...good,lowMemory:true},{...good,thermalStatus:3},{...good,thermalStatus:NaN},{...good,battery:5}]){
      expect(allowsFermataPrefetch(health,0,1,"auto")).toBe(false);
      expect(allowsFermataPrefetch(health,0,1,"maxPerformance")).toBe(false);
    }
    expect(allowsFermataPrefetch({...good,battery:15},0,1,"auto")).toBe(false);
    expect(allowsFermataPrefetch({...good,battery:15},0,1,"maxPerformance")).toBe(true);
  });
});
