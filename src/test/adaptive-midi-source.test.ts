import {describe,it,expect,vi} from "vitest";
import {AdaptiveMidiSource} from "../lib/sw/adaptive-midi-source";
import {MusicDispatchDeferredError,streamRealMidiScores} from "../lib/sw/continuous-midi-scores";
import {RetainedPlaybackGate} from "../lib/sw/retained-playback-gate";
import {consumePreparedFermataMidi,prepareFermataMidiForRender,readPreparedFermataSchedule} from "../lib/sw/fermata-prepared-midi";
import {renderVerifiedMidiToPcm} from "../lib/sw/verified-midi-pcm-bridge";
import * as midiEvents from "../lib/sw/decoded-midi-events";
import type {MusicRequest} from "../lib/sw/music-preferences";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {MusicControlPlanner} from "../lib/sw/music-control";
const score=()=>({durationUs:60_000_000,notes:[{
  track:0,channel:0,program:4,pitch:60,velocity:96,startUs:0,endUs:60_000_000,
}]});
describe("local, instrument-only adaptive model handoff",()=>{
  const setup=()=>{
    let revision=1;
    const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01"],
      dislikes:{"g01-s01":"excluded" as const,"i1-01":"excluded" as const} as Record<string,"excluded"|"notPreferred">};
    const planner=new MusicControlPlanner();
    const inputs={
      currentSettings:()=>settings,
      currentPlan:()=>planner.plan(settings,1000),
      currentFavorites:()=>[],
      revision:()=>revision,
    };
    return {inputs,settings,change:()=>{revision++;}};
  };
  it("sends hard exclusions, instrument-only request and real genre",async()=>{
    const s=setup(),generate=vi.fn(async(_request:unknown)=>score());
    const source=new AdaptiveMidiSource({generate},s.inputs);
    const result=await source.next();
    expect(result).not.toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
    const req=generate.mock.calls[0]![0] as MusicRequest;
    expect(req.instrumental).toBe(true);
    expect(req.genreCandidates).toContain("g02-s01");
    expect(req.genreCandidates).not.toContain("g01-s01");
    expect(req.excludedInstruments).toContain("i1-01");
    expect(Object.isFrozen(req)).toBe(true);
    expect(source.genreFor(result)).toBe("g02-s01");
    expect(source.genreFor(score())).toBeUndefined();
  });
  it("refuses to generate when all user-selected genres are blocked",async()=>{
    const s=setup();s.settings.dislikes["g02-s01"]="excluded";
    const generate=vi.fn(async(_request:unknown)=>score());
    await expect(new AdaptiveMidiSource({generate},s.inputs).next()).rejects.toThrow("исключены");
    expect(generate).not.toHaveBeenCalled();
  });
  it("revokes an already returned immutable score and discards only its unplayed batch",async()=>{
    const s=setup();
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),score()]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    const prepared=await source.next();
    expect(source.isCurrent(prepared)).toBe(true);
    expect(source.genreFor(prepared)).toBe("g02-s01");
    expect(source.discardStale(prepared)).toBe(false);
    s.change();
    expect(source.isCurrent(prepared)).toBe(false);
    expect(source.genreFor(prepared)).toBe("g02-s01");
    expect(source.discardStale(prepared)).toBe(true);
    const fresh=await source.next();
    expect(generate).toHaveBeenCalledTimes(2);
    expect(source.isCurrent(fresh)).toBe(true);
    expect(source.discardStale({})).toBe(false);
    expect(source.isCurrent({})).toBe(false);
  });
  it("does not dispatch inference if preferences change before the native microtask",async()=>{
    const s=setup(),generate=vi.fn(async()=>score());
    const source=new AdaptiveMidiSource({generate},s.inputs);
    const pending=source.next();
    s.change();
    await expect(pending).rejects.toThrow("Настройки изменились");
    expect(generate).not.toHaveBeenCalled();
    expect(await source.next()).toEqual(score());
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not reinterpret an expired native receipt as a retryable preference revocation",async()=>{
    const s=setup();let now=1000;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const source=new AdaptiveMidiSource({generate:async(_r,_s,_h,deadline)=>{
      now=deadline+1;s.change();return score();
    }},s.inputs,1000);
    try{await expect(source.next()).rejects.toThrow("Истекло время");}
    finally{clock.mockRestore();}
  });
  it("rejects a late score from previous preferences",async()=>{
    const s=setup();let release:(v:unknown)=>void=()=>undefined;
    const source=new AdaptiveMidiSource({generate:()=>new Promise(resolve=>{release=resolve;})},s.inputs);
    const pending=source.next();await Promise.resolve();await Promise.resolve();s.change();release(score());
    await expect(pending).rejects.toThrow("Настройки изменились");
  });
  it("stops waiting if the user cancels a hanging music generation",async()=>{
    const s=setup(),controller=new AbortController();
    const source=new AdaptiveMidiSource({generate:()=>new Promise(()=>{})},s.inputs);
    const pending=source.next(controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow("остановлена");
  });
  it("passes exact original Fermata header to the genuine model adapter",async()=>{
    const s=setup();
    const observed:string[][]=[];
    const source=new AdaptiveMidiSource({generate:async(_request,_signal,conditioning)=>{
      observed.push([...conditioning.tokens]);
      return score();
    }},s.inputs);
    expect(await source.next()).not.toBeNull();
    expect(observed).toHaveLength(1);
    expect(observed[0]).toContain("<GENRE_electronic>");
    expect(observed[0]).toContain("<PLAN_END>");
    expect(observed[0]).not.toContain("<TRACK_0>");
  });
  it("passes one monotonic deadline and rejects a late receipt even before the timer fires",async()=>{
    const clock=vi.spyOn(performance,"now");let time=1000;
    clock.mockImplementation(()=>time);
    try{
      const s=setup();
      const deadlines:number[]=[];
      const source=new AdaptiveMidiSource({generate:async(_r,_s,_h,deadline)=>{
        deadlines.push(deadline);time=deadline+1;return score();
      }},s.inputs,1000);
      await expect(source.next()).rejects.toThrow("Истекло время");
      expect(deadlines).toEqual([2000]);
    }finally{clock.mockRestore();}
  });
  it("rejects a hanging native generator within the time limit",async()=>{
    vi.useFakeTimers();
    try{
      const s=setup();
      const source=new AdaptiveMidiSource({generate:async()=>new Promise<null>(()=>{})},
        s.inputs,1000);
      const task=source.next();
      const assertion=expect(task).rejects.toThrow("не ответила");
      await vi.advanceTimersByTimeAsync(1010);
      await assertion;
    }finally{vi.useRealTimers();}
  });
  it("invalidates a hung generator on preferences revision, without waiting 2min",async()=>{
    vi.useFakeTimers();
    try{
      const s=setup();
      const source=new AdaptiveMidiSource({generate:async()=>new Promise<null>(()=>{})},
        s.inputs,5000);
      const task=source.next();
      const assertion=expect(task).rejects.toThrow("Настройки изменились");
      await vi.advanceTimersByTimeAsync(30);
      s.change();
      await vi.advanceTimersByTimeAsync(280);
      await assertion;
    }finally{vi.useRealTimers();}
  });
  it("recovers one revoked in-flight generation only after actual settlement",async()=>{
    vi.useFakeTimers();
    try{
      const s=setup();
      let release:(v:unknown)=>void=()=>{};
      let oldSignal:AbortSignal|undefined;
      let calls=0;
      const generate=vi.fn(async(_r:unknown,signal:AbortSignal)=>{
        calls++;
        if(calls===1){oldSignal=signal;return new Promise<unknown>(resolve=>{release=resolve;});}
        return score();
      });
      const source=new AdaptiveMidiSource({generate},s.inputs,5000);
      const played=vi.fn(async()=>({ok:true as const,frames:1}));
      const task=streamRealMidiScores(source,played,{maxScores:1,maxScoreWaitMs:5000});
      await vi.advanceTimersByTimeAsync(20);
      s.change();
      await vi.advanceTimersByTimeAsync(280);
      expect(oldSignal?.aborted).toBe(true);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(played).not.toHaveBeenCalled();
      release(score());
      await vi.advanceTimersByTimeAsync(1);
      expect(await task).toMatchObject({ok:true,completedScores:1});
      expect(generate).toHaveBeenCalledTimes(2);
      expect(played).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it("does not start replacement MNN work when revoked native work settles during a hold",async()=>{
    vi.useFakeTimers();
    const abort=new AbortController();
    const gate=new RetainedPlaybackGate(abort.signal,async()=>({ok:true,value:undefined}),async()=>{},()=>{},()=>abort.abort());
    try{
      const s=setup();
      let release!:(v:unknown)=>void;
      let calls=0;
      const generate=vi.fn(async()=>++calls===1?new Promise<unknown>(resolve=>{release=resolve;}):score());
      const source=new AdaptiveMidiSource({generate},s.inputs,5000);
      const play=vi.fn(async()=>({ok:true as const,frames:1}));
      const task=streamRealMidiScores(source,play,{signal:abort.signal,playbackGate:gate,maxScores:1,maxScoreWaitMs:5000});
      await vi.advanceTimersByTimeAsync(20);
      s.change();await vi.advanceTimersByTimeAsync(280);
      expect(await gate.pause()).toMatchObject({ok:true});
      release(score());await vi.advanceTimersByTimeAsync(6000);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();
      expect(await gate.resume()).toMatchObject({ok:true});
      await vi.advanceTimersByTimeAsync(1);
      expect(await task).toMatchObject({ok:true,completedScores:1});
      expect(generate).toHaveBeenCalledTimes(2);
    }finally{abort.abort();gate.close();vi.useRealTimers();}
  });
  it("rechecks actual MNN dispatch and leaves a deferred score available for a fresh request",async()=>{
    const s=setup(),generate=vi.fn(async()=>score());
    const source=new AdaptiveMidiSource({generate},s.inputs);
    let permitted=true;
    const pending=source.next(undefined,()=>{
      if(!permitted)throw new MusicDispatchDeferredError("deferred");
    });
    permitted=false;
    await expect(pending).rejects.toThrow(MusicDispatchDeferredError);
    expect(generate).not.toHaveBeenCalled();
    expect(await source.next()).not.toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("rechecks settings at the actual native boundary even before the revision poll",async()=>{
    const s=setup();
    let ready!:()=>void;
    const encoded=new Promise<void>(resolve=>{ready=resolve;});
    const actual=vi.fn(async()=>score());
    const source=new AdaptiveMidiSource({generate:async(_request,_signal,_header,_deadline,beforeInference)=>{
      await encoded;
      beforeInference?.();
      return actual();
    }},s.inputs);
    const pending=source.next();
    for(let i=0;i<8;i++)await Promise.resolve();
    s.change();ready();
    await expect(pending).rejects.toThrow("Настройки изменились");
    expect(actual).not.toHaveBeenCalled();
    expect(await source.next()).not.toBeNull();
    expect(actual).toHaveBeenCalledTimes(1);
  });
  it("does not consume an already prepared batch part when dispatch is deferred",async()=>{
    const s=setup(),generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),score()]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    expect(await source.next()).not.toBeNull();
    await expect(source.next(undefined,()=>{throw new MusicDispatchDeferredError("deferred");})).rejects.toThrow(MusicDispatchDeferredError);
    expect(await source.next()).not.toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not hand out a stale batch part when dispatch changes preferences synchronously",async()=>{
    const s=setup(),second=score();second.notes[0]!.pitch=67;
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),second]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    await source.next();
    await expect(source.next(undefined,()=>s.change())).rejects.toThrow("Настройки изменились");
    expect(await source.next()).toEqual(score());
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("does not serialize the rest of an expired multi-part composition",async()=>{
    const s=setup();let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const realEncode=midiEvents.encodeDecodedMidiFile;
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile").mockImplementationOnce(value=>{
      const result=realEncode(value);now=1001;return result;
    });
    try{
      const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),score(),score()]}));
      const source=new AdaptiveMidiSource({generate},s.inputs,1000);
      await expect(source.next()).rejects.toThrow("Истекло время");
      expect(encode).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
    }finally{encode.mockRestore();clock.mockRestore();}
  });
  it("stops serializing a batch immediately when its preferences are revoked",async()=>{
    const s=setup(),realEncode=midiEvents.encodeDecodedMidiFile;
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile").mockImplementationOnce(value=>{
      const result=realEncode(value);s.change();return result;
    });
    try{
      const source=new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:[score(),score()]})},s.inputs);
      await expect(source.next()).rejects.toThrow("Настройки изменились");
      expect(encode).toHaveBeenCalledTimes(1);
    }finally{encode.mockRestore();}
  });
  it("stops while waiting for revoked native ownership without starting a second call",async()=>{
    vi.useFakeTimers();
    try{
      const s=setup(),controller=new AbortController();
      const generate=vi.fn(async()=>new Promise<never>(()=>{}));
      const source=new AdaptiveMidiSource({generate},s.inputs,5000);
      const play=vi.fn(async()=>({ok:true as const,frames:1}));
      const task=streamRealMidiScores(source,play,{signal:controller.signal,maxScoreWaitMs:5000});
      await vi.advanceTimersByTimeAsync(20);s.change();
      await vi.advanceTimersByTimeAsync(280);
      controller.abort();
      expect(await task).toMatchObject({ok:false,code:"UNAVAILABLE"});
      expect(generate).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();
    }finally{vi.useRealTimers();}
  });
  it("rejects unsupported favorite timbre instead of silently substituting it",async()=>{
    const s=setup();
    s.settings.favoriteInstrumentIds=["i8-01"];
    const generate=vi.fn(async()=>score());
    await expect(new AdaptiveMidiSource({generate},s.inputs).next())
      .rejects.toThrow("General MIDI");
    expect(generate).not.toHaveBeenCalled();
  });
  it("rejects an actual decoded score containing an excluded piano",async()=>{
    const s=setup();
    const forbidden=score();
    forbidden.notes[0]!.program=0;
    const source=new AdaptiveMidiSource({generate:async()=>forbidden},s.inputs);
    await expect(source.next()).rejects.toThrow("запрещённую");
  });
  it("rejects percussion emitted despite a hard percussion exclusion",async()=>{
    const s=setup();
    s.settings.dislikes["i5-02"]="excluded";
    const forbidden=score();
    forbidden.notes[0]!.channel=9;
    const source=new AdaptiveMidiSource({generate:async()=>forbidden},s.inputs);
    await expect(source.next()).rejects.toThrow("запрещённую");
  });
  it("does not start a second native operation while a cancelled one is still running",async()=>{
    const s=setup(),controller=new AbortController();
    let release:(v:unknown)=>void=()=>undefined;
    const generate=vi.fn(()=>new Promise<unknown>(resolve=>{release=resolve;}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    const pending=source.next(controller.signal);
    const cancelled=expect(pending).rejects.toThrow("остановлена");
    await Promise.resolve();
    await Promise.resolve();
    expect(generate).toHaveBeenCalledTimes(1);
    controller.abort();
    await cancelled;
    await expect(source.next()).rejects.toThrow("Предыдущая генерация");
    expect(generate).toHaveBeenCalledTimes(1);
    release(score());
    await new Promise<void>(resolve=>setTimeout(resolve,0));
    const next=source.next();
    await Promise.resolve();
    await Promise.resolve();
    release(score());
    expect(await next).not.toBeNull();
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("consumes a complete composition batch in order without another model call",async()=>{
    const s=setup();
    const second=score();second.notes[0]!.pitch=64;
    const third=score();third.notes[0]!.pitch=67;
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),second,third]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    expect(await source.next()).toEqual(score());
    expect(await source.next()).toEqual(second);
    expect(await source.next()).toEqual(third);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await source.next()).toEqual(score());
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("passes already serialized immutable scores to the native renderer exactly once",async()=>{
    const s=setup(),first=score(),second=score();
    second.notes[0]!.pitch=67;
    const expectedFirst=Array.from(midiEvents.encodeDecodedMidiFile(first));
    const expectedSecond=Array.from(midiEvents.encodeDecodedMidiFile(second));
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const source=new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:[first,second]})},s.inputs);
      const admitted=await source.next();
      expect(encode).toHaveBeenCalledTimes(2);
      first.notes[0]!.pitch=72;
      expect(Array.from(atob(consumePreparedFermataMidi(admitted)),c=>c.charCodeAt(0))).toEqual(expectedFirst);
      expect(Array.from(atob(consumePreparedFermataMidi(await source.next())),c=>c.charCodeAt(0))).toEqual(expectedSecond);
      expect(encode).toHaveBeenCalledTimes(2);
      expect(Array.from(atob(consumePreparedFermataMidi(admitted)),c=>c.charCodeAt(0))).toEqual(expectedFirst);
      expect(encode).toHaveBeenCalledTimes(3);
    }finally{encode.mockRestore();}
  });
  it("reuses the exact immutable prepared event schedule during rendering and consumes the entry once",async()=>{
    const original=score(),checked=prepareFermataMidiForRender(original);
    if(!checked.ok)throw Error(checked.reason);
    const schedule=readPreparedFermataSchedule(checked.value);
    expect(schedule).toEqual(midiEvents.scheduleDecodedMidiNotes(original));
    expect(Object.isFrozen(schedule)).toBe(true);
    expect(Object.isFrozen(schedule?.events[0])).toBe(true);
    expect(readPreparedFermataSchedule({...checked.value})).toBeUndefined();
    original.notes[0]!.pitch=72;
    const render=vi.fn(async(input:{frameCount:number})=>new Uint8Array(input.frameCount*4));
    const scheduleAgain=vi.spyOn(midiEvents,"scheduleDecodedMidiNotes");
    try{
      const result=await renderVerifiedMidiToPcm(checked.value,{
        ready:async()=>true,
        beginScore:async value=>{consumePreparedFermataMidi(value);},
        endScore:async()=>{},
        render,
      },{submit:async bytes=>({ok:true,value:bytes.length})});
      expect(result).toEqual({ok:true,frames:2_880_000});
      expect(scheduleAgain).not.toHaveBeenCalled();
      expect(render).toHaveBeenCalledTimes(240);
      expect(readPreparedFermataSchedule(checked.value)).toBeUndefined();
    }finally{scheduleAgain.mockRestore();}
  });
  it("does not allow copied or mutated score objects to borrow prepared MIDI",()=>{
    const checked=prepareFermataMidiForRender(score());
    if(!checked.ok)throw Error(checked.reason);
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const invalid={...checked.value,notes:[]};
      expect(()=>consumePreparedFermataMidi(invalid)).toThrow("note count");
      expect(encode).toHaveBeenCalledTimes(1);
      expect(Object.isFrozen(checked.value.notes[0])).toBe(true);
      consumePreparedFermataMidi(checked.value);
      expect(encode).toHaveBeenCalledTimes(1);
    }finally{encode.mockRestore();}
  });
  it("atomically rejects a batch with a forbidden or invalid later part",async()=>{
    const s=setup(),forbidden=score();
    forbidden.notes[0]!.program=0;
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),forbidden]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    await expect(source.next()).rejects.toThrow("запрещённую");
    await expect(source.next()).rejects.toThrow("запрещённую");
    expect(generate).toHaveBeenCalledTimes(2);
    await expect(new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:[score(),{durationUs:1,notes:[]}]})},s.inputs).next()).rejects.toThrow("неправильную партитуру");
  });
  it("rejects an unrenderable later part before returning any music",async()=>{
    const s=setup(),invalid=score();
    invalid.notes.splice(1,0,{...invalid.notes[0]!});
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),invalid]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    await expect(source.next()).rejects.toThrow("Невоспроизводимая партитура");
    await expect(source.next()).rejects.toThrow("Невоспроизводимая партитура");
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("revokes queued parts on explicit settings change instead of playing old instruments",async()=>{
    const s=setup();
    const generate=vi.fn(async()=>({kind:"fermata-score-batch",scores:[score(),score()]}));
    const source=new AdaptiveMidiSource({generate},s.inputs);
    await source.next();s.change();
    await expect(source.next()).rejects.toThrow("Настройки изменились");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await source.next()).toEqual(score());
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("does not consume queued music on cancellation and rejects empty or excessive batches",async()=>{
    const s=setup(),second=score();second.notes[0]!.pitch=65;
    const source=new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:[score(),second]})},s.inputs);
    await source.next();
    const c=new AbortController();c.abort();
    await expect(source.next(c.signal)).rejects.toThrow("остановлена");
    expect(await source.next()).toEqual(second);
    for(const scores of [[],Array.from({length:65},()=>score())]){
      await expect(new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores})},s.inputs).next()).rejects.toThrow("количество частей");
    }
  });
  it("requires explicitly chosen instruments across the whole batch, not each cut",async()=>{
    const s=setup();
    s.settings.favoriteInstrumentIds=["i1-03","i4-03"];
    const cello=score();cello.notes[0]!.program=42;
    const source=new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:[score(),cello]})},s.inputs);
    expect(await source.next()).toEqual(score());
    expect(await source.next()).toEqual(cello);
    const incomplete=new AdaptiveMidiSource({generate:async()=>score()},s.inputs);
    await expect(incomplete.next()).rejects.toThrow("пропустила выбранные инструменты");
  });
  it("rejects invalid 11-second output instead of accepting fabricated music",async()=>{
    const s=setup();
    const source=new AdaptiveMidiSource({
      generate:async()=>({durationUs:11_000_000,notes:[]}),
    },s.inputs);
    await expect(source.next()).rejects.toThrow("неправильную партитуру");
  });
});

it("passes base, confirmed rain and expired base through the actual request and conditioning path",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],speed:1,
    diversity:"familiar" as const,directorRules:[{id:"rain-soft",enabled:true}]};
  const planner=new MusicControlPlanner();
  let now=1000;
  const seen:Array<{request:Readonly<MusicRequest>;drums:boolean;programs:readonly number[]}>=[];
  const source=new AdaptiveMidiSource({generate:async(request,_signal,header)=>{
    seen.push({request,drums:header.drums,programs:header.programs});
    return score();
  }},{currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,now),
    currentFavorites:()=>[],revision:()=>0});
  await source.next();
  now=2000;
  expect(planner.observeAmbient({atmosphere:"rain",confidence:.99,timestamp:now},settings)).toBe(true);
  await source.next();
  now=32001;
  await source.next();
  expect(seen.map(s=>s.request.atmosphere)).toEqual(["unknown","rain","unknown"]);
  expect(seen.map(s=>s.drums)).toEqual([true,false,true]);
  expect(seen.map(s=>s.request.compositionBpm)).toEqual([104,104,104]);
  expect(seen.every(s=>s.request.genreCandidates.includes("g02-s01")&&s.programs.includes(4))).toBe(true);
  expect(seen[1]!.request.directorEffects).toContain("soften-arrangement");
  expect(seen[2]!.request.directorEffects).not.toContain("soften-arrangement");
});

it("applies actual smooth, auto and fast atmosphere transitions to serialized original attacks",async()=>{
  const run=async(transition:"smooth"|"auto"|"fast")=>{
    const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i1-03"],
      atmosphereTransition:transition,directorRules:[{id:"rain-soft",enabled:true}]};
    const planner=new MusicControlPlanner();
    let now=1000;
    const original={durationUs:60_000_000,notes:[0,1,4,9].map((sec,i)=>({
      track:0,channel:0,program:4,pitch:60+i,velocity:100,startUs:sec*1_000_000,endUs:[1,4,9,60][i]!*1_000_000,
    }))};
    const source=new AdaptiveMidiSource({generate:async()=>original},{
      currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,now),currentFavorites:()=>[],revision:()=>0});
    const before=await source.next();
    source.confirmQueuedScore(before);
    now=2000;
    expect(planner.observeAmbient({atmosphere:"rain",confidence:.99,timestamp:now},settings)).toBe(true);
    const after=await source.next();
    expect(after).toEqual(original);
    const events=readPreparedFermataSchedule(after)?.events.filter(e=>e.kind==="noteOn")??[];
    expect(events.map(e=>e.atUs)).toEqual([0,1_000_000,4_000_000,9_000_000]);
    const midi=consumePreparedFermataMidi(after);
    source.confirmQueuedScore(after);
    now=32001;
    const expired=await source.next();
    const returnEvents=readPreparedFermataSchedule(expired)?.events.filter(e=>e.kind==="noteOn")??[];
    expect(returnEvents[0]?.velocity).toBe(88);
    expect(returnEvents.at(-1)?.velocity).toBe(100);
    return {velocities:events.map(e=>e.velocity),midi};
  };
  const [smooth,auto,fast]=await Promise.all([run("smooth"),run("auto"),run("fast")]);
  expect(smooth.velocities).toEqual([100,99,94,88]);
  expect(auto.velocities[2]).toBeLessThan(smooth.velocities[2]!);
  expect(fast.velocities[2]).toBe(88);
  expect(new Set([smooth.midi,auto.midi,fast.midi]).size).toBe(3);
});
it("does not seed atmosphere transitions from unqueued or revoked scores",async()=>{
  let revision=0,now=1000;
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i1-03"],
    directorRules:[{id:"rain-soft",enabled:true}]};
  const planner=new MusicControlPlanner();
  const source=new AdaptiveMidiSource({generate:async()=>score()},{
    currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,now),currentFavorites:()=>[],revision:()=>revision});
  await source.next(); // never entered the PCM queue
  now=2000;planner.observeAmbient({atmosphere:"rain",confidence:.99,timestamp:now},settings);
  const rain=await source.next();
  expect(readPreparedFermataSchedule(rain)?.events.find(e=>e.kind==="noteOn")?.velocity).toBe(84);
  source.confirmQueuedScore(rain);
  revision++;
  now=32001;
  source.confirmQueuedScore(rain); // stale receipt cannot renew previous scene
  const baseline=await source.next();
  expect(readPreparedFermataSchedule(baseline)?.events.find(e=>e.kind==="noteOn")?.velocity).toBe(96);
});

it("admits only original selected drum keys across the whole decoded batch",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i5-02","i5-03"]};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),
    currentFavorites:()=>[],revision:()=>0};
  const drum=(pitch:number)=>({durationUs:60_000_000,notes:[{
    track:0,channel:9,program:0,pitch,velocity:80,startUs:0,endUs:60_000_000,
  }]});
  const make=(pitches:number[])=>new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:pitches.map(drum)})},inputs);
  const accepted=make([36,38]);
  expect(await accepted.next()).toEqual(drum(36));
  expect(await accepted.next()).toEqual(drum(38));
  await expect(make([36]).next()).rejects.toThrow("выбранные ударные");
  await expect(make([36,38,42]).next()).rejects.toThrow("выбранные ударные");
  settings.favoriteInstrumentIds=["i5-01","i5-02"];
  const kit=make([36,42]);expect(await kit.next()).toEqual(drum(36));
  await expect(make([42]).next()).rejects.toThrow("выбранные ударные");
});

it("rejects excluded drum keys in a later cut even with a full-kit favorite",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i5-01"],
    dislikes:{"i5-03":"excluded" as const}};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),
    currentFavorites:()=>[],revision:()=>0};
  const drum=(pitch:number)=>({durationUs:60_000_000,notes:[{
    track:0,channel:9,program:0,pitch,velocity:80,startUs:0,endUs:60_000_000,
  }]});
  const make=(pitches:number[])=>new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:pitches.map(drum)})},inputs);
  await expect(make([36,38]).next()).rejects.toThrow("excluded drum key 38");
  const accepted=make([36,42]);
  expect(await accepted.next()).toEqual(drum(36));
  expect(await accepted.next()).toEqual(drum(42));
});

it("requires the Japanese flute across the complete automatic batch, without requiring optional pads",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g13-s05"]};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>({...planner.plan(settings,1000),directorEffects:["wind-air"]}),
    currentFavorites:()=>[],revision:()=>0};
  const part=(program:number)=>({durationUs:60_000_000,notes:[{
    track:0,channel:0,program,pitch:60,velocity:80,startUs:0,endUs:60_000_000,
  }]});
  const make=(programs:number[])=>new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:programs.map(part)})},inputs);
  await expect(make([89]).next()).rejects.toThrow("<TRACK_77>");
  const accepted=make([89,77]);
  expect(await accepted.next()).toEqual(part(89));
  expect(await accepted.next()).toEqual(part(77));
  expect(await make([77]).next()).toEqual(part(77));
});

it("requires every selected ensemble member across the original decoded batch",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g08-s01"],favoriteInstrumentIds:["i7-04"]};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),
    currentFavorites:()=>[],revision:()=>0};
  const part=(program:number)=>({durationUs:60_000_000,notes:[{
    track:0,channel:0,program,pitch:60,velocity:80,startUs:0,endUs:60_000_000,
  }]});
  const make=(programs:number[])=>new AdaptiveMidiSource({generate:async()=>({kind:"fermata-score-batch",scores:programs.map(part)})},inputs);
  await expect(make([47,9]).next()).rejects.toThrow("<TRACK_13>");
  const accepted=make([47,9,13]);
  expect(await accepted.next()).toEqual(part(47));
  expect(await accepted.next()).toEqual(part(9));
  expect(await accepted.next()).toEqual(part(13));
});

it("delivers distinct original style headers to the actual generator without changing selected piano",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g10-s01","g10-s02","g10-s05","g10-s07"],
    favoriteInstrumentIds:["i1-01"],mood:0,diversity:"experimental" as const};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),
    currentFavorites:()=>[],revision:()=>0};
  const original={durationUs:60_000_000,notes:[{
    track:0,channel:0,program:0,pitch:60,velocity:80,startUs:0,endUs:60_000_000,
  }]};
  const keys:string[]=[];
  const source=new AdaptiveMidiSource({generate:async(_request,_signal,header)=>{
    keys.push(header.tokens.find(token=>token.startsWith("<KEY_"))!);
    expect(header.programs).toEqual([0]);
    return original;
  }},inputs);
  const ids:string[]=[];
  for(let i=0;i<4;i++){
    const result=await source.next();
    expect(result).toEqual(original);
    ids.push(source.genreFor(result)!);
  }
  expect(keys).toEqual(["<KEY_0:minor>","<KEY_0:none>","<KEY_0:major>","<KEY_0:lydian>"]);
  expect(ids).toEqual(["g10-s01","g10-s02","g10-s05","g10-s07"]);
});

it("rejects a generated synth part without the chosen technique before any audio can play",async()=>{
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"],favoriteInstrumentIds:["i2-05","i2-06"]};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),
    currentFavorites:()=>[],revision:()=>0};
  const bpm=planner.plan(settings,1000).tempoBpm;
  const at=(tick:number)=>Math.round(tick*60_000_000/(24*bpm));
  const note=(program:number,pitch:number,start:number,end:number)=>({
    track:program===81?0:1,channel:program===81?0:1,program,pitch,velocity:80,
    startUs:at(start),endUs:at(end),
  });
  const pitches=[60,64,67,72,60,64,67,72];
  const seq=[48,55,52,55,48,55,52,55];
  const make=(valid:boolean)=>{
    const notes=pitches.flatMap((pitch,i)=>[note(81,valid?pitch:60,i*6,i*6+3),note(80,seq[i]!,i*6,i*6+3)]);
    const durationUs=60_000_000;
    notes.push({...note(81,60,48,49),endUs:durationUs});
    const score={durationUs,notes};
    return {score,source:new AdaptiveMidiSource({generate:async()=>score},inputs)};
  };
  await expect(make(false).source.next()).rejects.toThrow("arpeggio");
  const accepted=make(true);expect(await accepted.source.next()).toEqual(accepted.score);
});


it("passes differentiated soundtrack requests to the actual generator with the same favorite",async()=>{
  const ids=["g09-s01","g09-s03","g09-s05","g09-s06","g09-s07"];
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"],mood:0,diversity:"experimental" as const};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),currentFavorites:()=>[],revision:()=>0};
  const original={durationUs:60_000_000,notes:[{track:0,channel:0,program:0,pitch:60,velocity:80,startUs:0,endUs:60_000_000}]};
  const keys:string[]=[];
  const source=new AdaptiveMidiSource({generate:async(_request,_signal,header)=>{
    keys.push(header.tokens.find(token=>token.startsWith("<KEY_"))!);
    expect(header.programs).toEqual([0]);
    return original;
  }},inputs);
  for(const id of ids){const score=await source.next();expect(score).toEqual(original);expect(source.genreFor(score)).toBe(id);}
  expect(keys).toEqual(["<KEY_0:none>","<KEY_0:minor>","<KEY_0:lydian>","<KEY_0:major>","<KEY_0:dorian>"]);
});


it("rejects a decoded automatic koto or sitar composition that omits its defining part",async()=>{
  for(const [id,program] of [["g13-s04",107],["g13-s08",104]] as const){
    const settings={...DEFAULT_SETTINGS,chosenGenreIds:[id]};
    const planner=new MusicControlPlanner();
    planner.observeAmbient({atmosphere:"nature",confidence:.99,timestamp:1000},settings);
    const inputs={currentSettings:()=>settings,currentPlan:()=>({...planner.plan(settings,1000),directorEffects:["wind-air"]}),
      currentFavorites:()=>[],revision:()=>0};
    const part=(p:number)=>({durationUs:60_000_000,notes:[{
      track:0,channel:0,program:p,pitch:60,velocity:80,startUs:0,endUs:60_000_000,
    }]});
    const rejected=new AdaptiveMidiSource({generate:async()=>part(89)},inputs);
    await expect(rejected.next()).rejects.toThrow("пропустила выбранные инструменты");
    const accepted=new AdaptiveMidiSource({generate:async()=>part(program)},inputs);
    expect(await accepted.next()).toEqual(part(program));
  }
});


it("passes differentiated rock and electronic requests to the generator with unchanged piano and tempo",async()=>{
  const groups=[{"ids":["g02-s01","g02-s02","g02-s03","g02-s04","g02-s05","g02-s06"],"modes":["none","dorian","lydian","minor","phrygian","major"]},{"ids":["g05-s01","g05-s02","g05-s04","g05-s05","g05-s06","g05-s07"],"modes":["none","major","lydian","mixolydian","dorian","phrygian"]}];
  for(const {ids,modes} of groups){
    const settings={...DEFAULT_SETTINGS,chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"],mood:0,diversity:"experimental" as const};
    const planner=new MusicControlPlanner();
    const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),currentFavorites:()=>[],revision:()=>0};
    const original={durationUs:60_000_000,notes:[{track:0,channel:0,program:0,pitch:60,velocity:80,startUs:0,endUs:60_000_000}]};
    const keys:string[]=[];
    const source=new AdaptiveMidiSource({generate:async(request,_signal,header)=>{
      keys.push(header.tokens.find(token=>token.startsWith("<KEY_"))!);
      expect(header.programs).toEqual([0]);expect(header.drums).toBe(false);
      expect(header.tokens).toContain(`<TEMPO_${request.compositionBpm}>`);
      return original;
    }},inputs);
    for(const id of ids){const score=await source.next();expect(score).toEqual(original);expect(source.genreFor(score)).toBe(id);}
    expect(keys).toEqual(modes.map(mode=>`<KEY_0:${mode}>`));
  }
});


it("delivers genuine distinct folk meter requests to the live generator while preserving piano and BPM",async()=>{
  const ids=["g12-s01","g12-s03","g12-s06","g12-s09"];
  const settings={...DEFAULT_SETTINGS,chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"],mood:0,diversity:"experimental" as const};
  const planner=new MusicControlPlanner();
  const inputs={currentSettings:()=>settings,currentPlan:()=>planner.plan(settings,1000),currentFavorites:()=>[],revision:()=>0};
  const original={durationUs:60_000_000,notes:[{track:0,channel:0,program:0,pitch:60,velocity:80,startUs:0,endUs:60_000_000}]};
  const meters:string[]=[];
  const source=new AdaptiveMidiSource({generate:async(request,_signal,header)=>{
    expect(header.programs).toEqual([0]);expect(header.drums).toBe(false);
    expect(header.tokens).toContain(`<TEMPO_${request.compositionBpm}>`);
    meters.push(header.tokens.find(token=>token.startsWith("<METER_"))!);
    return original;
  }},inputs);
  for(const id of ids){const result=await source.next();expect(result).toEqual(original);expect(source.genreFor(result)).toBe(id);}
  expect(meters).toEqual(["<METER_4/4>","<METER_6/8>","<METER_3/4>","<METER_2/4>"]);
});
