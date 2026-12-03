import {describe,it,expect,vi} from "vitest";
import {withNativeDeadline,NativeCallDeadlineExceeded} from "../lib/sw/native-call-deadline";
describe("bounded native sensor bridge",()=>{
  it("returns an actual native result without changing it",async()=>{
    expect(await withNativeDeadline(async()=>({started:true}),100)).toEqual({started:true});
  });
  it("unblocks an indefinitely hung native callback",async()=>{
    vi.useFakeTimers();
    try{
      const pending=withNativeDeadline(()=>new Promise<boolean>(()=>{}),200);
      const assertion=expect(pending).rejects.toBeInstanceOf(NativeCallDeadlineExceeded);
      await vi.advanceTimersByTimeAsync(201);
      await assertion;
    }finally{vi.useRealTimers();}
  });
  it("rejects late native success even when the timeout callback has not executed",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    try{
      await expect(withNativeDeadline(async()=>{now=101;return {started:true};},100))
        .rejects.toBeInstanceOf(NativeCallDeadlineExceeded);
    }finally{clock.mockRestore();}
  });
  it("does not dispatch a native command after its monotonic budget expired",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const work=vi.fn(async()=>true);
    try{
      const result=withNativeDeadline(work,100);
      now=100;
      await expect(result).rejects.toBeInstanceOf(NativeCallDeadlineExceeded);
      expect(work).not.toHaveBeenCalled();
    }finally{clock.mockRestore();}
  });
  it("preserves rejection and validates deadlines",async()=>{
    await expect(withNativeDeadline(async()=>{throw new Error("Android denied");},200))
      .rejects.toThrow("Android denied");
    await expect(withNativeDeadline(async()=>true,0)).rejects.toThrow(RangeError);
  });
});
