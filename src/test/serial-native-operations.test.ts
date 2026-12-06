import {describe,it,expect} from "vitest";
import { NativeSensorOperations, SerialNativeOperations } from "../lib/sw/serial-native-operations";

describe("Android sensor start/stop operation ordering",()=>{
  it("always executes stop after an in-flight start resolves",async()=>{
    const serial=new SerialNativeOperations();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const seen:string[]=[];
    const start=serial.enqueue(async()=>{seen.push("start-enter");await gate;seen.push("start-exit");});
    const stop=serial.enqueue(async()=>{seen.push("stop");});
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual(["start-enter"]);
    release();
    await Promise.all([start,stop]);
    expect(seen).toEqual(["start-enter","start-exit","stop"]);
  });
  it("keeps processing after a failed native operation",async()=>{
    const serial=new SerialNativeOperations();
    await expect(serial.enqueue(async()=>{throw Error("Android microphone error");})).rejects.toThrow();
    const finished=await serial.enqueue(async()=>42);
    expect(finished).toBe(42);
  });
});


describe("independent native sensor lanes with exclusive diagnostics",()=>{
  it("allows motion to finish while microphone is busy, but preserves each lane's order",async()=>{
    const q=new NativeSensorOperations();
    let release!:()=>void;
    const seen:string[]=[];
    const mic=q.enqueueFor("microphone",async()=>{seen.push("mic");await new Promise<void>(r=>{release=r;});seen.push("mic released");});
    const micStop=q.enqueueFor("microphone",async()=>{seen.push("mic stop");});
    await q.enqueueFor("motion",async()=>{seen.push("motion");});
    expect(seen).toEqual(["mic","motion"]);
    release();await Promise.all([mic,micStop]);
    expect(seen).toEqual(["mic","motion","mic released","mic stop"]);
  });
  it("reserves both lanes for a diagnostic before any later live command",async()=>{
    const q=new NativeSensorOperations();
    let release!:()=>void,diagnosticDone!:()=>void;
    const seen:string[]=[];
    const old=q.enqueueFor("microphone",async()=>{await new Promise<void>(r=>{release=r;});});
    const diagnostic=q.enqueue(async()=>{seen.push("diagnostic");await new Promise<void>(r=>{diagnosticDone=r;});throw Error("failed diagnostic");});
    const failed=expect(diagnostic).rejects.toThrow("failed diagnostic");
    const motion=q.enqueueFor("motion",async()=>{seen.push("new motion");});
    const mic=q.enqueueFor("microphone",async()=>{seen.push("new mic");});
    await Promise.resolve();expect(seen).toEqual([]);
    release();await old;
    for(let i=0;i<10&&!diagnosticDone;i++)await Promise.resolve();
    expect(seen).toEqual(["diagnostic"]);
    diagnosticDone();await failed;await Promise.all([motion,mic]);
    expect(seen).toEqual(["diagnostic","new motion","new mic"]);
  });
});
