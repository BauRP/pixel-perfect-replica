import {afterEach,describe,expect,it,vi} from "vitest";

// The mock represents only Android command acknowledgements, never music.
const driver=vi.hoisted(()=>({
  releases:[] as Array<()=>void>,
  requests:[] as string[],
  cancels:[] as string[],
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
  }),
}));
import {prepareNativeFermataModel} from "../lib/sw/fermata-native";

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
});
