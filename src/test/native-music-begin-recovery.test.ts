import {describe,it,expect,vi} from "vitest";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
const driver=vi.hoisted(()=>({begin:vi.fn(),abort:vi.fn()}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({beginClip:driver.begin,abortClip:driver.abort}),
}));
import {abortGenuineClip,beginGenuineClip,validNativeRecordingId} from "../lib/sw/native-music-library";
describe("exact WAV begin recovery",()=>{
  it("aborts only the known file when its begin callback never arrives",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    driver.begin.mockReset().mockImplementation(()=>new Promise(()=>{}));
    driver.abort.mockReset().mockImplementation(async({id})=>({id,released:true,aborted:true}));
    try{
      const pending=beginGenuineClip(DEFAULT_SETTINGS,[]);
      await vi.advanceTimersByTimeAsync(10100);
      expect(await pending).toMatchObject({ok:false});
      const id=driver.begin.mock.calls[0]![0].id;
      expect(validNativeRecordingId(id)).toBe(true);
      expect(driver.abort).toHaveBeenCalledWith({id});
      driver.begin.mockImplementation(async({id})=>({id}));
      const next=await beginGenuineClip(DEFAULT_SETTINGS,[]);
      expect(next.ok).toBe(true);
      expect(driver.begin.mock.calls[1]![0].id).not.toBe(id);
      if(next.ok)await abortGenuineClip(next.value);
    }finally{vi.useRealTimers();}
  });
  it("recovers a twice-lost abort without opening another recording prematurely",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    try{
      driver.begin.mockReset().mockImplementation(()=>new Promise(()=>{}));
      driver.abort.mockReset().mockImplementation(()=>new Promise(()=>{}));
      const first=beginGenuineClip(DEFAULT_SETTINGS,[]);
      await vi.advanceTimersByTimeAsync(11001);
      expect(await first).toMatchObject({ok:false});
      const id=driver.begin.mock.calls[0]![0].id;
      const blocked=beginGenuineClip(DEFAULT_SETTINGS,[]);
      await vi.advanceTimersByTimeAsync(1001);
      expect(await blocked).toMatchObject({ok:false});
      expect(driver.begin).toHaveBeenCalledTimes(1);
      driver.abort.mockImplementation(async({id})=>({id,released:true,aborted:false}));
      driver.begin.mockImplementation(async({id})=>({id}));
      const recovered=await beginGenuineClip(DEFAULT_SETTINGS,[]);
      expect(recovered.ok).toBe(true);
      expect(driver.abort.mock.calls.slice(0,3)).toEqual([[{id}],[{id}],[{id}]]);
      if(recovered.ok){
        const nextId=recovered.value;
        expect(nextId).not.toBe(id);
        await abortGenuineClip(id);
        expect(driver.abort).toHaveBeenCalledTimes(3);
        expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false});
        await abortGenuineClip(nextId);
      }
    }finally{vi.useRealTimers();}
  });
  it("retains an active recording after a mismatched abort receipt and retries only its ID",async()=>{
    driver.begin.mockReset().mockImplementation(async({id})=>({id}));
    driver.abort.mockReset().mockResolvedValue({id:"wrong",released:true,aborted:true});
    const first=await beginGenuineClip(DEFAULT_SETTINGS,[]);
    if(!first.ok)throw Error(first.message);
    await expect(abortGenuineClip(first.value)).rejects.toThrow("не подтвердил");
    expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false});
    expect(driver.begin).toHaveBeenCalledTimes(1);
    driver.abort.mockImplementation(async({id})=>({id,released:true,aborted:false}));
    const next=await beginGenuineClip(DEFAULT_SETTINGS,[]);
    if(!next.ok)throw Error(next.message);
    expect(next.value).not.toBe(first.value);
    await abortGenuineClip(next.value);
  });
  it("rejects a foreign receipt and preserves native storage error messages",async()=>{
    driver.begin.mockReset().mockResolvedValue({id:"00000000-0000-0000-0000-000000000001"});
    driver.abort.mockReset().mockImplementation(async({id})=>({id,released:true,aborted:true}));
    expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false});
    expect(driver.abort).toHaveBeenCalledWith({id:driver.begin.mock.calls[0]![0].id});
    driver.begin.mockRejectedValue({message:"Недостаточно места для WAV"});
    expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false,message:"Недостаточно места для WAV"});
    expect(driver.abort).toHaveBeenCalledTimes(1);
  });
});
