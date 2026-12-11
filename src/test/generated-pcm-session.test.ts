import { describe, it, expect, vi } from "vitest";
import { GeneratedPcmSession, PCM_SEGMENT_BYTES, PCM_MINIMUM_SAVE_BYTES, PCM_TRANSFER_BYTES } from "../lib/sw/generated-pcm-session";
import { DEFAULT_SETTINGS } from "../lib/sw/settings";
import {revokedPcm} from "../lib/sw/pcm-admission";
import type { ClipMeta, Result } from "../lib/sw/engine";

function rig() {
  const recorded:{id:string;length:number;finished:boolean;aborted:boolean}[]=[];
  const sent:number[]=[];
  let serial=0;
  let rejectNext=false;
  const sink={append:async(chunk:Uint8Array):Promise<Result<"queued">>=>{
    sent.push(chunk.length);
    return {ok:true,value:"queued"};
  }};
  const store={
    begin:async()=>{const id=String(++serial);recorded.push({id,length:0,finished:false,aborted:false});return {ok:true as const,value:id};},
    append:async(id:string,chunk:Uint8Array):Promise<Result<number>>=>{
      if(rejectNext){rejectNext=false;return {ok:false,code:"ERROR",message:"Диск заполнен"};}
      const x=recorded.find(x=>x.id===id)!;x.length+=chunk.length;
      return {ok:true,value:x.length};
    },
    finish:async(id:string)=>{recorded.find(x=>x.id===id)!.finished=true;return {ok:true as const,value:{id} as ClipMeta};},
    abort:async(id:string)=>{recorded.find(x=>x.id===id)!.aborted=true;},
  };
  return {recorded,sent,sink,store,failNext:()=>{rejectNext=true}};
}
describe("real PCM stream without fabricated audio",()=>{
  it("never begins audio storage until real data is submitted",async()=>{
    const r=rig();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    expect(r.recorded).toHaveLength(0);
    expect((await p.stop()).ok).toBe(true);
    expect(r.recorded).toHaveLength(0);
  });
  it("prepares one empty WAV alongside sink admission without sending PCM or duplicating storage",async()=>{
    const r=rig();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const begin=vi.fn(async()=>{await gate;return r.store.begin();});
    const p=new GeneratedPcmSession(r.sink,{...r.store,begin},DEFAULT_SETTINGS,[]);
    const bytes=new Uint8Array(4);
    const prepared=p.prepareFirstPacket(bytes);
    const packet=p.submit(bytes);
    await Promise.resolve();
    expect(begin).toHaveBeenCalledTimes(1);
    expect(r.sent).toEqual([]);
    release();
    expect(await prepared).toMatchObject({ok:true});
    expect(await packet).toMatchObject({ok:true,value:4});
    expect(begin).toHaveBeenCalledTimes(1);
    expect(r.sent).toEqual([4]);
    expect(await p.stop()).toMatchObject({ok:true});
    expect(r.recorded).toEqual([{id:"1",length:4,finished:false,aborted:true}]);
  });
  it("Stop during first WAV preparation cleans the exact empty recording without audio",async()=>{
    const r=rig();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const begin=vi.fn(async()=>{await gate;return r.store.begin();});
    const p=new GeneratedPcmSession(r.sink,{...r.store,begin},DEFAULT_SETTINGS,[]);
    const prepared=p.prepareFirstPacket(new Uint8Array(4));
    await Promise.resolve();
    expect(begin).toHaveBeenCalledTimes(1);
    const stopped=p.stop();
    release();
    expect(await prepared).toMatchObject({ok:false,code:"UNAVAILABLE"});
    expect(await stopped).toMatchObject({ok:true});
    expect(r.sent).toEqual([]);
    expect(r.recorded).toEqual([{id:"1",length:0,finished:false,aborted:true}]);
  });
  it("does not open WAV for invalid or revoked first PCM",async()=>{
    const r=rig();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    expect(await p.prepareFirstPacket(new Uint8Array(3))).toMatchObject({ok:false});
    expect(await p.prepareFirstPacket(new Uint8Array(4),()=>false)).toMatchObject({ok:false,preferencesRevoked:true});
    expect(r.recorded).toEqual([]);
    expect(r.sent).toEqual([]);
    await p.stop();
  });
  it("observes actual queue acceptance before slow WAV persistence without claiming completion",async()=>{
    const r=rig();
    let release!:()=>void,settled=false;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const append=vi.fn(async(id:string,bytes:Uint8Array)=>{await gate;return r.store.append(id,bytes);});
    const queued=vi.fn(()=>{
      expect(r.sent).toEqual([4]);
      expect(r.recorded[0]?.length).toBe(0);
    });
    const p=new GeneratedPcmSession(r.sink,{...r.store,append},DEFAULT_SETTINGS,[]);
    try{
      const pending=p.submit(new Uint8Array(4),undefined,undefined,queued).then(result=>{settled=true;return result;});
      for(let i=0;i<40&&!append.mock.calls.length;i++)await Promise.resolve();
      expect(queued).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);
      release();
      expect(await pending).toMatchObject({ok:true,value:4});
      expect(r.recorded[0]?.length).toBe(4);
    }finally{release();await p.stop();}
  });
  it("does not observe revoked or stopped output and preserves WAV on observer failure",async()=>{
    const r=rig(),queued=vi.fn();
    const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    expect(await p.submit(new Uint8Array(4),()=>false,undefined,queued)).toEqual(revokedPcm());
    expect(queued).not.toHaveBeenCalled();
    expect(await p.submit(new Uint8Array(4),undefined,undefined,()=>{throw Error("observer failure");})).toMatchObject({ok:true,value:4});
    await p.stop();
    expect(await p.submit(new Uint8Array(4),undefined,undefined,queued)).toMatchObject({ok:false});
    expect(queued).not.toHaveBeenCalled();
  });
  it("writes exact PCM frames in order and finishes only an existing clip",async()=>{
    const r=rig();const committed=vi.fn();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[],committed);
    const b=new Uint8Array(240);
    expect((await p.submit(b)).ok).toBe(true);
    expect((await p.submit(b)).ok).toBe(true);
    expect((await p.stop()).ok).toBe(true);
    expect(r.recorded).toEqual([{id:"1",length:480,finished:false,aborted:true}]);
    expect(p.status.completedClips).toBe(0);
    expect(committed).not.toHaveBeenCalled();
  });
  it("checks admission after waiting behind an earlier packet",async()=>{
    const r=rig();let release:()=>void=()=>{};
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const p=new GeneratedPcmSession({append:async(chunk)=>{
      await gate;return r.sink.append(chunk);
    }},r.store,DEFAULT_SETTINGS,[]);
    const first=p.submit(new Uint8Array(4));let current=true;
    const second=p.submit(new Uint8Array(4),()=>current);
    current=false;release();
    expect((await first).ok).toBe(true);
    expect((await second).ok).toBe(false);
    expect(r.sent).toEqual([4]);
    expect(r.recorded[0]?.length).toBe(4);
  });
  it("does not send PCM revoked while opening WAV storage",async()=>{
    const r=rig();let current=true;
    const p=new GeneratedPcmSession(r.sink,{...r.store,
      begin:async()=>{const opened=await r.store.begin();current=false;return opened;}
    },DEFAULT_SETTINGS,[]);
    expect((await p.submit(new Uint8Array(4),()=>current)).ok).toBe(false);
    expect(r.sent).toEqual([]);
    expect(r.recorded[0]?.length).toBe(0);
    expect((await p.stop()).ok).toBe(true);
    expect(r.recorded[0]?.aborted).toBe(true);
  });
  it("does not truncate an already admitted multi-part packet",async()=>{
    const r=rig();let current=true;
    const p=new GeneratedPcmSession({append:async(chunk,admit)=>{
      expect(admit?.()??true).toBe(true);
      current=false;return r.sink.append(chunk);
    }},r.store,DEFAULT_SETTINGS,[]);
    expect((await p.submit(new Uint8Array(PCM_TRANSFER_BYTES+4),()=>current)).ok).toBe(true);
    expect(r.sent).toEqual([PCM_TRANSFER_BYTES,4]);
  });
  it("preserves earlier PCM and resumes after explicit zero-delivery revocation",async()=>{
    const r=rig();let deny=false,stops=0;
    const p=new GeneratedPcmSession({append:async(chunk)=>deny?revokedPcm():r.sink.append(chunk),
      stop:async()=>{stops++;}},r.store,DEFAULT_SETTINGS,[]);
    expect((await p.submit(new Uint8Array(4))).ok).toBe(true);
    deny=true;
    expect(await p.submit(new Uint8Array(4),()=>true)).toMatchObject({ok:false,preferencesRevoked:true});
    expect(p.status.state).toBe("streaming");
    expect(r.recorded[0]?.length).toBe(4);
    expect(stops).toBe(0);
    deny=false;
    expect((await p.submit(new Uint8Array(4),()=>true)).ok).toBe(true);
    expect(r.sent).toEqual([4,4]);
    expect(r.recorded[0]?.length).toBe(8);
  });
  it("copies reused source buffers and uses bounded packets",async()=>{
    const r=rig();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    const chunk=new Uint8Array(PCM_TRANSFER_BYTES+4);
    const a=p.submit(chunk); chunk.fill(7);
    expect((await a).ok).toBe(true);
    expect(r.sent).toEqual([PCM_TRANSFER_BYTES,4]);
  });
  it("bounds pending producer buffers to prevent unlimited memory growth",async()=>{
    let release:()=>void=()=>{};
    const gate=new Promise<void>(resolve=>{release=resolve});
    const r=rig();
    const slow={append:async(chunk:Uint8Array):Promise<Result<"queued">>=>{
      await gate;return r.sink.append(chunk);
    }};
    const p=new GeneratedPcmSession(slow,r.store,DEFAULT_SETTINGS,[]);
    const packets=Array.from({length:8},()=>p.submit(new Uint8Array(4)));
    const refused=await p.submit(new Uint8Array(4));
    expect(refused.ok).toBe(false);
    expect(p.status.pendingPackets).toBe(8);
    release();
    expect((await Promise.all(packets)).every(x=>x.ok)).toBe(true);
    expect(p.status.pendingPackets).toBe(0);
  });
  it("rejects a false or partial Android WAV write acknowledgement",async()=>{
    const r=rig();let stops=0,aborts=0;
    const badStore={...r.store,
      append:async(id:string,chunk:Uint8Array)=>({ok:true as const,value:chunk.length-4}),
      abort:async(id:string)=>{aborts++;await r.store.abort(id);}};
    const p=new GeneratedPcmSession({...r.sink,stop:async()=>{stops++;}},badStore,DEFAULT_SETTINGS,[]);
    const result=await p.submit(new Uint8Array(16));
    expect(result.ok).toBe(false);
    expect(p.status.state).toBe("error");
    expect(p.status.completedClips).toBe(0);
    expect(stops).toBe(1);
    expect(aborts).toBe(1);
    expect(r.recorded[0]?.aborted).toBe(true);
  });
  it("rejects duplicate cumulative WAV acknowledgements",async()=>{
    const r=rig();
    let writes=0;
    const duplicate={...r.store,append:async(id:string,chunk:Uint8Array)=>{
      writes++;return {ok:true as const,value:writes===1?chunk.length:chunk.length};
    }};
    const p=new GeneratedPcmSession(r.sink,duplicate,DEFAULT_SETTINGS,[]);
    expect((await p.submit(new Uint8Array(16))).ok).toBe(true);
    expect((await p.submit(new Uint8Array(16))).ok).toBe(false);
    expect(r.recorded[0]?.aborted).toBe(true);
  });
  it("does not create a fake favorite or file when disk fails",async()=>{
    const r=rig();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    r.failNext();
    expect((await p.submit(new Uint8Array(16))).ok).toBe(false);
    expect(r.recorded[0]!.aborted).toBe(true);
    expect(p.status.state).toBe("error");
    expect((await p.submit(new Uint8Array(16))).ok).toBe(false);
  });
  it("two concurrent stops never finish the same WAV twice",async()=>{
    const r=rig();let finishes=0;
    const store={...r.store,finish:async(id:string)=>{finishes++;return r.store.finish(id);}};
    const committed=vi.fn();
    const p=new GeneratedPcmSession(r.sink,store,DEFAULT_SETTINGS,[],committed);
    const chunk=new Uint8Array(PCM_TRANSFER_BYTES*16);
    for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/chunk.length;i++)
      expect((await p.submit(chunk)).ok).toBe(true);
    const [a,b]=await Promise.all([p.stop(),p.stop()]);
    expect(a.ok&&b.ok).toBe(true);
    expect(finishes).toBe(1);
    expect(p.status.completedClips).toBe(1);
    expect(committed).toHaveBeenCalledTimes(1);
  });
  it("a disk failure stops audible output as well as aborting the incomplete WAV",async()=>{
    const r=rig();let stops=0;
    const sink={...r.sink,stop:async()=>{stops++;}};
    const p=new GeneratedPcmSession(sink,r.store,DEFAULT_SETTINGS,[]);
    r.failNext();
    expect((await p.submit(new Uint8Array(16))).ok).toBe(false);
    expect(stops).toBe(1);
    expect(r.recorded[0]!.aborted).toBe(true);
  });
  it("stopping a session closes the native audio output exactly once",async()=>{
    const r=rig();let stops=0;
    const p=new GeneratedPcmSession({...r.sink,stop:async()=>{stops++;}},r.store,DEFAULT_SETTINGS,[]);
    await p.submit(new Uint8Array(16));
    const [a,b]=await Promise.all([p.stop(),p.stop()]);
    expect(a.ok&&b.ok).toBe(true);
    expect(stops).toBe(1);
  });
  it("a blocked output times out and aborts only its incomplete WAV",async()=>{
    vi.useFakeTimers();
    try{
      const r=rig();
      const hung={append:async():Promise<Result<"queued">>=>new Promise(()=>{})};
      const p=new GeneratedPcmSession(hung,r.store,DEFAULT_SETTINGS,[]);
      const pending=p.submit(new Uint8Array(4));
      await vi.advanceTimersByTimeAsync(12001);
      const failed=await pending;
      expect(failed.ok).toBe(false);
      expect(p.status.state).toBe("error");
      expect(r.recorded[0]?.aborted).toBe(true);
    }finally{vi.useRealTimers();}
  });
  it("does not count a late WAV write or stop the output twice after terminal drain timeout",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval","Date","performance"]});
    try{
      const r=rig();
      let completeOutput!:(value:Result<"queued">)=>void;
      let completeWrite!:(value:Result<number>)=>void;
      const stop=vi.fn(async()=>{});
      const append=vi.fn((_id:string,_chunk:Uint8Array)=>new Promise<Result<number>>(resolve=>{completeWrite=resolve;}));
      const p=new GeneratedPcmSession({append:()=>new Promise<Result<"queued">>(resolve=>{completeOutput=resolve;}),stop},
        {...r.store,append},DEFAULT_SETTINGS,[]);
      const packet=p.submit(new Uint8Array(4));
      await vi.advanceTimersByTimeAsync(0);
      expect(completeOutput).toBeTypeOf("function");
      const stopping=p.stop();
      await vi.advanceTimersByTimeAsync(11000);
      completeOutput({ok:true,value:"queued"});
      await vi.advanceTimersByTimeAsync(0);
      expect(completeWrite).toBeTypeOf("function");
      await vi.advanceTimersByTimeAsync(1001);
      expect(await stopping).toMatchObject({ok:false,code:"TIMEOUT"});
      completeWrite({ok:true,value:4});
      expect(await packet).toMatchObject({ok:false});
      expect(p.status).toMatchObject({state:"error",bytesInCurrentClip:0,completedClips:0});
      expect(r.recorded[0]?.aborted).toBe(true);
      expect(stop).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it("rejects a late WAV begin even if its timeout callback has not run",async()=>{
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const r=rig();
    const p=new GeneratedPcmSession(r.sink,{...r.store,begin:async()=>{
      const opened=await r.store.begin();now=12001;return opened;
    }},DEFAULT_SETTINGS,[]);
    try{
      expect(await p.submit(new Uint8Array(4))).toMatchObject({ok:false});
      expect(p.status.state).toBe("error");
      expect(r.sent).toEqual([]);
      expect(r.recorded[0]?.aborted).toBe(true);
    }finally{clock.mockRestore();}
  });
  it("aborts a native WAV created after the begin timeout",async()=>{
    vi.useFakeTimers();
    try {
      let complete!: (result: Result<string>) => void;
      const delayed = new Promise<Result<string>>(resolve => {complete=resolve;});
      const aborted:string[]=[];
      const r=rig();
      let stops=0;
      const store={...r.store,begin:()=>delayed,abort:async(id:string)=>{aborted.push(id);}};
      const p=new GeneratedPcmSession({...r.sink,stop:async()=>{stops++;}},store,DEFAULT_SETTINGS,[]);
      const result=p.submit(new Uint8Array(4));
      await vi.advanceTimersByTimeAsync(12001);
      expect((await result).ok).toBe(false);
      expect(p.status.state).toBe("error");
      complete({ok:true,value:"late-wav"});
      await vi.advanceTimersByTimeAsync(0);
      expect(aborted).toEqual(["late-wav"]);
      expect(stops).toBe(1);
    }finally{vi.useRealTimers();}
  });
  it("removes a WAV whose native commit succeeded only after its deadline",async()=>{
    vi.useFakeTimers();
    try{
      const r=rig(),pcm=new Uint8Array(PCM_TRANSFER_BYTES*16);
      let finish!: (value:Result<ClipMeta>)=>void;
      const late=new Promise<Result<ClipMeta>>(resolve=>{finish=resolve;});
      const deleted:string[]=[];
      let stops=0;
      const store={...r.store,
        finish:(_id:string)=>late,
        discardFinished:async(id:string)=>{deleted.push(id);},
      };
      const s=new GeneratedPcmSession({...r.sink,stop:async()=>{stops++;}},store,DEFAULT_SETTINGS,[]);
      for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/pcm.length;i++)
        expect((await s.submit(pcm)).ok).toBe(true);
      const stopping=s.stop();
      await vi.advanceTimersByTimeAsync(12001);
      expect((await stopping).ok).toBe(false);
      expect(s.status.completedClips).toBe(0);
      finish({ok:true,value:{id:"1"} as ClipMeta});
      await vi.advanceTimersByTimeAsync(0);
      expect(deleted).toEqual(["1"]);
      expect(stops).toBe(1);
    }finally{vi.useRealTimers();}
  });
  it("cleans up a rejected native WAV finish instead of throwing from stop",async()=>{
    const r=rig(),pcm=new Uint8Array(PCM_TRANSFER_BYTES*16);
    let stops=0;
    const store={...r.store,finish:async(_id:string):Promise<{ok:true;value:ClipMeta}>=>{
      throw new Error("Android disk failed");
    }};
    const s=new GeneratedPcmSession({...r.sink,stop:async()=>{stops++;}},store,DEFAULT_SETTINGS,[]);
    for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/pcm.length;i++)
      expect((await s.submit(pcm)).ok).toBe(true);
    const result=await s.stop();
    expect(result.ok).toBe(false);
    expect(s.status.state).toBe("error");
    expect(r.recorded[0]?.aborted).toBe(true);
    expect(stops).toBe(1);
  });
  it("60 seconds saves a real WAV, a shorter incomplete segment never does",async()=>{
    const chunk=new Uint8Array(PCM_TRANSFER_BYTES*16);
    const justUnder=rig(),short=new GeneratedPcmSession(justUnder.sink,justUnder.store,DEFAULT_SETTINGS,[]);
    const chunksAt60=PCM_MINIMUM_SAVE_BYTES/chunk.length;
    for(let i=0;i<chunksAt60-1;i++)await short.submit(chunk);
    await short.stop();
    expect(justUnder.recorded[0]).toMatchObject({finished:false,aborted:true});
    expect(short.status.completedClips).toBe(0);

    const enough=rig(),real=new GeneratedPcmSession(enough.sink,enough.store,DEFAULT_SETTINGS,[]);
    for(let i=0;i<chunksAt60;i++)await real.submit(chunk);
    expect(enough.recorded[0]!.length).toBe(PCM_MINIMUM_SAVE_BYTES);
    await real.stop();
    expect(enough.recorded[0]).toMatchObject({finished:true,aborted:false});
    expect(real.status.completedClips).toBe(1);
  });
  it("enforces 120 second clip boundary without losing frames",async()=>{
    const r=rig();const p=new GeneratedPcmSession(r.sink,r.store,DEFAULT_SETTINGS,[]);
    // Several realistic PCM blocks rather than allocating a single bridge packet.
    const pcm=new Uint8Array(PCM_TRANSFER_BYTES*16);
    for(let i=0;i<PCM_SEGMENT_BYTES/pcm.length;i++)expect((await p.submit(pcm)).ok).toBe(true);
    expect(r.recorded[0]!.length).toBe(PCM_SEGMENT_BYTES);
    expect(r.recorded[0]!.finished).toBe(true);
    await p.submit(new Uint8Array(12));
    await p.stop();
    expect(r.recorded[1]!.length).toBe(12);
    expect(r.recorded[1]!.finished).toBe(false);
    expect(r.recorded[1]!.aborted).toBe(true);
  });
});


describe("independent terminal output and WAV cleanup",()=>{
  it("stops the output while an already accepted packet waits for its real WAV receipt",async()=>{
    const r=rig(),stop=vi.fn(async()=>{});
    let finish!:(value:Result<number>)=>void;
    const append=vi.fn(()=>new Promise<Result<number>>(resolve=>{finish=resolve;}));
    const session=new GeneratedPcmSession({...r.sink,stop},{...r.store,append},DEFAULT_SETTINGS,[]);
    const packet=session.submit(new Uint8Array(4));
    for(let i=0;i<40&&!finish;i++)await Promise.resolve();
    expect(finish).toBeTypeOf("function");
    const stopping=session.stop();
    expect(session.stop()).toBe(stopping);
    await Promise.resolve();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(r.recorded[0]?.aborted).toBe(false);
    finish({ok:true,value:4});
    expect(await packet).toMatchObject({ok:true,value:4});
    expect(await stopping).toMatchObject({ok:true});
    expect(r.recorded[0]?.aborted).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("releases sound before a slow final WAV commit, keeping genuine recorded bytes",async()=>{
    const r=rig(),stop=vi.fn(async()=>{});
    let commit!:(value:Result<ClipMeta>)=>void;
    const finish=vi.fn(()=>new Promise<Result<ClipMeta>>(resolve=>{commit=resolve;}));
    const session=new GeneratedPcmSession({...r.sink,stop},{...r.store,finish},DEFAULT_SETTINGS,[]);
    const chunk=new Uint8Array(PCM_TRANSFER_BYTES*16);
    for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/chunk.length;i++)expect((await session.submit(chunk)).ok).toBe(true);
    const stopping=session.stop();
    for(let i=0;i<40&&!commit;i++)await Promise.resolve();
    expect(commit).toBeTypeOf("function");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(session.status.completedClips).toBe(0);
    commit({ok:true,value:{id:"1"} as ClipMeta});
    expect(await stopping).toMatchObject({ok:true});
    expect(session.status.completedClips).toBe(1);
  });

  it("keeps a negative output stop receipt even when WAV cleanup succeeds",async()=>{
    const r=rig(),stop=vi.fn(async()=>{throw Error("native stop failed");});
    const session=new GeneratedPcmSession({...r.sink,stop},r.store,DEFAULT_SETTINGS,[]);
    expect((await session.submit(new Uint8Array(4))).ok).toBe(true);
    expect(await session.stop()).toMatchObject({ok:false,code:"ERROR",message:"native stop failed"});
    expect(r.recorded[0]?.aborted).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});


it("persists only confirmed score genres across WAV boundaries, not initial selections or revoked packets",async()=>{
  const r=rig();
  const finish=vi.fn(async(id:string,_genres?:string[])=>r.store.finish(id));
  const session=new GeneratedPcmSession(r.sink,{...r.store,finish},DEFAULT_SETTINGS,["g01-s01"]);
  const chunk=new Uint8Array(PCM_TRANSFER_BYTES*16);
  expect((await session.submit(chunk,()=>false,"g03-s01")).ok).toBe(false);
  for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/chunk.length;i++)
    expect((await session.submit(chunk,undefined,"g02-s01")).ok).toBe(true);
  for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/chunk.length;i++)
    expect((await session.submit(chunk,undefined,"g06-s01")).ok).toBe(true);
  expect(finish).toHaveBeenNthCalledWith(1,"1",["g02-s01","g06-s01"]);
  for(let i=0;i<PCM_MINIMUM_SAVE_BYTES/chunk.length;i++)
    expect((await session.submit(chunk,undefined,"g08-s01")).ok).toBe(true);
  expect(await session.stop()).toMatchObject({ok:true});
  expect(finish).toHaveBeenNthCalledWith(2,"2",["g08-s01"]);
  expect(r.recorded.map(c=>c.length)).toEqual([PCM_SEGMENT_BYTES,PCM_MINIMUM_SAVE_BYTES]);
});
