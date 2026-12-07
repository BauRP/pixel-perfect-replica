import {describe,it,expect,vi} from "vitest";
import {allowsFermataPrefetch,createFermataPrefetchHealth,type PrefetchHealth} from "../lib/sw/fermata-prefetch-policy";
describe("Fermata speculative resource policy",()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:false};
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
  const good={lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:false};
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


it("honors Android battery saver in auto mode but never overrides thermal or memory limits",()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:true};
  expect(allowsFermataPrefetch(good,0,1,"auto")).toBe(false);
  expect(allowsFermataPrefetch(good,0,1,"maxPerformance")).toBe(true);
  expect(allowsFermataPrefetch({...good,thermalStatus:3},0,1,"maxPerformance")).toBe(false);
  expect(allowsFermataPrefetch({...good,lowMemory:true},0,1,"maxPerformance")).toBe(false);
  expect(allowsFermataPrefetch({lowMemory:good.lowMemory,thermalStatus:good.thermalStatus,battery:good.battery},0,1,"auto")).toBe(false);
});

it("revokes speculative admission immediately and requires fresh evidence after pressure",async()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:false};
  let now=1000;
  const read=vi.fn(async()=>good);
  const health=createFermataPrefetchHealth(read,()=>1,()=>false,()=>now);
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  health.refresh();await tick();expect(health.allows("auto")).toBe(true);
  now=2000;health.invalidate();
  expect(health.allows("auto")).toBe(false);
  now=11999;health.refresh();await tick();expect(read).toHaveBeenCalledTimes(1);
  now=12000;health.refresh();await tick();
  expect(read).toHaveBeenCalledTimes(2);expect(health.allows("auto")).toBe(true);
});

it("rejects a healthy snapshot started before a pressure event, even after cooldown",async()=>{
  const good={lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:false};
  let now=1000,phase=1;
  let finish!:(value:PrefetchHealth)=>void;
  const read=vi.fn<()=>Promise<PrefetchHealth|null>>()
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue(good);
  const health=createFermataPrefetchHealth(read,()=>phase,()=>false,()=>now);
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  health.refresh();await Promise.resolve();
  now=2000;health.invalidate();phase=2;
  now=12000;finish(good);await tick();
  expect(health.allows("auto")).toBe(false);
  health.refresh();await tick();
  expect(health.allows("auto")).toBe(true);
});

it("coalesces repeated pressure signals without polling or admitting during the newest cooldown",async()=>{
  let now=1000;
  const read=vi.fn(async()=>({lowMemory:false,thermalStatus:1,battery:80,powerSaveMode:false}));
  const health=createFermataPrefetchHealth(read,()=>1,()=>false,()=>now);
  health.invalidate();now=6000;health.invalidate();
  for(let i=0;i<5;i++){now+=1000;health.refresh();}
  await Promise.resolve();expect(read).not.toHaveBeenCalled();
  now=16000;health.refresh();health.refresh();
  await new Promise(resolve=>setTimeout(resolve,0));expect(read).toHaveBeenCalledTimes(1);
  expect(health.allows("auto")).toBe(true);
});
