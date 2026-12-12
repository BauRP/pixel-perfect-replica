import {describe,it,expect,vi} from "vitest";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
const driver=vi.hoisted(()=>({begin:vi.fn(),abort:vi.fn()}));
vi.mock("@capacitor/core",()=>({
  Capacitor:{getPlatform:()=>"android"},
  registerPlugin:()=>({beginClip:driver.begin,abortClip:driver.abort}),
}));
import {beginGenuineClip,validNativeRecordingId} from "../lib/sw/native-music-library";
describe("exact WAV begin recovery",()=>{
  it("aborts only the known file when its begin callback never arrives",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
    driver.begin.mockReset().mockImplementation(()=>new Promise(()=>{}));
    driver.abort.mockReset().mockResolvedValue({aborted:true});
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
    }finally{vi.useRealTimers();}
  });
  it("rejects a foreign receipt and preserves native storage error messages",async()=>{
    driver.begin.mockReset().mockResolvedValue({id:"00000000-0000-0000-0000-000000000001"});
    driver.abort.mockReset().mockResolvedValue({aborted:true});
    expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false});
    expect(driver.abort).toHaveBeenCalledWith({id:driver.begin.mock.calls[0]![0].id});
    driver.begin.mockRejectedValue({message:"Недостаточно места для WAV"});
    expect(await beginGenuineClip(DEFAULT_SETTINGS,[])).toMatchObject({ok:false,message:"Недостаточно места для WAV"});
    expect(driver.abort).toHaveBeenCalledTimes(1);
  });
});
