import {describe,it,expect,vi} from "vitest";
import {allowsFermataPrefetch,createFermataPrefetchHealth,type PrefetchHealth} from "../lib/sw/fermata-prefetch-policy";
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


it("refreshes a resumed phase immediately without waiting for the previous phase measurement",async()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80};
  let phase:number|undefined=1,now=1000,stopped=false;
  let finishOld!:(v:PrefetchHealth|null)=>void,finishNew!:(v:PrefetchHealth|null)=>void;
  const read=vi.fn<()=>Promise<PrefetchHealth|null>>()
    .mockImplementationOnce(()=>new Promise(resolve=>{finishOld=resolve;}))
    .mockImplementationOnce(()=>new Promise(resolve=>{finishNew=resolve;}));
  const health=createFermataPrefetchHealth(read,()=>phase,()=>stopped,()=>now);
  health.refresh();health.refresh();await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(1);
  phase=undefined;expect(health.allows("auto")).toBe(false);
  phase=3;now=2000;health.refresh();await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  finishNew(good);await new Promise(resolve=>setTimeout(resolve,0));
  expect(health.allows("auto")).toBe(true);
  finishOld({...good,lowMemory:true});await new Promise(resolve=>setTimeout(resolve,0));
  expect(health.allows("auto")).toBe(true);
  health.refresh();await Promise.resolve();expect(read).toHaveBeenCalledTimes(2);
  stopped=true;expect(health.allows("auto")).toBe(false);
});
