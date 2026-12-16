import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {prepareFermataCompleteSequence,prepareFermataCompleteSequenceFromReceipt,prepareFermataCompleteScores,prepareFermataCompleteScoresFromReceipt,createFermataDiagnosticSequenceSource} from "../lib/sw/fermata-complete-sequence";
import {createCompatibleFermataSessionDecoder,authorizeReviewedCompatibleFermataDecoder} from "../lib/sw/fermata-session-decoder";
import * as nativeFermata from "../lib/sw/fermata-native";
import {splitFermataAtomicBars} from "../lib/sw/fermata-atomic-bars";
import {decodeFermataAtomicNotes} from "../lib/sw/fermata-atomic-notes";
import {fermataRun39} from "./fixtures/fermata-run39";
import run43 from "./fixtures/fermata-run43.json";
import run48 from "./fixtures/fermata-run48.json";
import run49 from "./fixtures/fermata-run49.json";
import {missingFermataPlanParts} from "../lib/sw/fermata-plan-coverage";
import {collectFermataPlayableContext,collectFermataPlayableResult} from "../lib/sw/fermata-diagnostic-collection";
import {FermataUnrenderableCompositionError} from "../lib/sw/fermata-complete-sequence";
import {vi} from "vitest";
import {fermataRun38} from "./fixtures/fermata-run38";
import {allocateFermataMidiVoices,FermataMidiVoiceCapacityError} from "../lib/sw/fermata-midi-voices";
import * as midiEvents from "../lib/sw/decoded-midi-events";
import {decodeFermataCompatibleTimeline,projectFermataDiagnosticScore,createFermataContextReceipt} from "../lib/sw/fermata-compatible-timeline";
import * as timelineProjection from "../lib/sw/fermata-compatible-timeline";
import {verifyFermataDecodedParts,deriveFermataVelocityCandidate,freezeFermataVelocityCalibration} from "../lib/sw/fermata-score-integrity";
import {PROJECT_FERMATA_VELOCITY} from "../lib/sw/fermata-velocity-profile";

const calibration=Array.from({length:16},(_,i)=>4+8*i);
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
const header=h.value;
// Synthetic control-flow vectors only; not model output or generated music.
const bar=(duration=72)=>["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>",`<DURATION_${duration}>`,"<VELOCITY_9>"];
const many=(n:number)=>Array.from({length:n},()=>bar()).flat();
describe("complete Fermata sequence without a discarded suffix",()=>{
  it("cold Play renders the shortest safe opening while retaining the exact whole composition",()=>{
    const raw=[...many(60),"<EOS>"];
    const receipt=createFermataContextReceipt(raw,header);
    const ordinary=prepareFermataCompleteScoresFromReceipt(receipt,calibration);
    const opening=prepareFermataCompleteScoresFromReceipt(receipt,calibration,{
      signal:new AbortController().signal,deadline:performance.now()+10000,preferShortOpening:true,
    });
    expect(ordinary.parts.map(p=>p.score.durationUs)).toEqual([120_000_000,60_000_000]);
    expect(opening.parts.map(p=>p.score.durationUs)).toEqual([60_000_000,120_000_000]);
    expect(opening.parts.flatMap(p=>raw.slice(p.fromToken,p.throughToken))).toEqual(raw);
    expect(opening.noteCount).toBe(ordinary.noteCount);
    expect(verifyFermataDecodedParts(receipt.timeline,opening.parts.map(p=>p.score),calibration)).toHaveLength(2);
  });
  it("cold Play preserves an actual 252-second receipt and never drops a suffix",()=>{
    const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!h.ok)throw Error(h.reason);
    const raw=run43.sequenceEvidence[1]!.tokens;
    const receipt=createFermataContextReceipt(raw,h.value);
    const fast=prepareFermataCompleteScoresFromReceipt(receipt,calibration,{
      signal:new AbortController().signal,deadline:performance.now()+10000,preferShortOpening:true,
    });
    expect(fast.parts[0]!.score.durationUs).toBeLessThan(120_000_000);
    expect(fast.parts.every(p=>p.score.durationUs>=60_000_000&&p.score.durationUs<=120_000_000)).toBe(true);
    expect(fast.parts.flatMap(p=>raw.slice(p.fromToken,p.throughToken))).toEqual(raw);
    expect(fast.parts.reduce((n,p)=>n+p.score.notes.length,0)).toBe(136);
    expect(verifyFermataDecodedParts(receipt.timeline,fast.parts.map(p=>p.score),calibration)).toHaveLength(fast.parts.length);
  });
  it("preserves all 570 actual notes and original 114s timing",async()=>{
    const x=prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration);
    expect(x.parts).toHaveLength(1);
    expect(x.parts[0]?.score.durationUs).toBe(114_000_000);
    expect(x.parts[0]?.score.notes).toHaveLength(570);
    expect(x.parts[0]?.throughToken).toBe(2924);
    expect(x.rawTokens).toEqual(fermataRun39.tokens);
    expect(x.productionApproved).toBe(false);
    const source=createFermataDiagnosticSequenceSource(x);
    expect(await source.next()).toBe(x.parts[0]?.score);
    expect(await source.next()).toBeNull();
  });
  it("does not strand a 3s tail after a 120s first part",()=>{
    const raw=[...many(41),"<EOS>"];
    const x=prepareFermataCompleteSequence(raw,header,calibration);
    expect(x.parts.map(p=>p.score.durationUs)).toEqual([63_000_000,60_000_000]);
    expect(x.parts.flatMap(p=>x.rawTokens.slice(p.fromToken,p.throughToken))).toEqual(raw);
    expect(x.parts.reduce((n,p)=>n+p.score.notes.length,0)).toBe(41);
  });
  it("preserves sustained notes across an unavailable cut",()=>{
    const sustained=bar(96);sustained[4]="<PITCH_61>";
    const raw=[...many(20),...sustained,...many(20),"<EOS>"];
    // The note at bar 21 extends across the only otherwise feasible first cut at 63s.
    // A 60s cut remains safe and preserves the complete note in the second part.
    const x=prepareFermataCompleteSequence(raw,header,calibration);
    expect(x.parts.map(p=>p.score.durationUs)).toEqual([60_000_000,63_000_000]);
    expect(x.parts[1]?.score.notes[0]?.endUs).toBe(4_000_000);
  });
  it("inherits the actual meter when the following fragment starts inside a changed section",()=>{
    const changed=Array.from({length:30},()=>bar(96));
    changed[0]!.splice(1,0,"<METER_4/4>");
    const x=prepareFermataCompleteSequence([...many(10),...changed.flat(),"<EOS>"],header,calibration);
    expect(x.parts.map(p=>p.score.durationUs)).toEqual([90_000_000,60_000_000]);
    expect(x.parts[1]?.score.fermataTiming?.meters).toEqual([{tick:0,numerator:4,denominator:4}]);
  });
  it("rejects open or short natural sequences and respects cancellation",async()=>{
    expect(()=>prepareFermataCompleteSequence(many(40),header,calibration)).toThrow("complete EOS");
    expect(()=>prepareFermataCompleteSequence([...many(19),"<EOS>"],header,calibration)).toThrow("shorter than 60");
    const x=prepareFermataCompleteSequence([...many(41),"<EOS>"],header,calibration);
    const c=new AbortController();c.abort();
    const source=createFermataDiagnosticSequenceSource(x);
    await expect(source.next(c.signal)).rejects.toThrow("cancelled");
    expect(await source.next()).toBe(x.parts[0]?.score);
  });
});

it("preserves the actual 252-second run43 sequence in three complete parts",async()=>{
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  const raw=run43.sequenceEvidence[1]!;
  expect(raw.header).toEqual(h.value.tokens);
  const seq=prepareFermataCompleteSequence(raw.tokens,h.value,calibration);
  expect(seq.parts.map(p=>p.score.durationUs)).toEqual([120000000,72000000,60000000]);
  expect(seq.parts.map(p=>p.score.notes.length)).toEqual([67,38,31]);
  expect(seq.parts.flatMap(p=>seq.rawTokens.slice(p.fromToken,p.throughToken))).toEqual(raw.tokens);
  expect(seq.durationTicks).toBe(4536);
  expect(seq.productionApproved).toBe(false);
  const source=createFermataDiagnosticSequenceSource(seq);
  for(const part of seq.parts)expect(await source.next()).toBe(part.score);
  expect(await source.next()).toBeNull();
});

describe("independent original-grid melodic voice allocation",()=>{
  it("keeps the original score identity unless a melodic transport channel changes",()=>{
    const raw=prepareFermataCompleteScores([...many(20),"<EOS>"],header,calibration).parts[0]!.score;
    const result=allocateFermataMidiVoices(raw);
    expect(result.reassignedNotes).toBe(0);
    expect(result.score).toBe(raw);
    expect(result.score.notes).toBe(raw.notes);
  });
  it("reuses existing extra voices in original priority order and preserves unchanged note identities",()=>{
    const raw=prepareFermataCompleteScores([...many(20),"<EOS>"],header,calibration).parts[0]!.score;
    const first=raw.notes[0]!;
    const spans=[[0,4],[1,3],[2,3],[3,4],[4,5]] as const;
    const notes=Object.freeze(spans.map(([start,end])=>Object.freeze({...first,startUs:start*1_000_000,endUs:end*1_000_000})));
    const result=allocateFermataMidiVoices(Object.freeze({...raw,notes}));
    expect(result.score.notes.map(n=>n.channel)).toEqual([0,1,2,1,0]);
    expect(result.reassignedNotes).toBe(3);
    expect(result.score.notes[0]).toBe(notes[0]);
    expect(result.score.notes[4]).toBe(notes[4]);
    expect(Object.isFrozen(result.score.notes)).toBe(true);
    expect(result.score.notes.map(({channel,...n})=>n)).toEqual(notes.map(({channel,...n})=>n));
  });
  it("keeps the actual #38 overlapping note and every original note field",()=>{
    const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:90,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!h.ok)throw Error(h.reason);
    const raw=projectFermataDiagnosticScore(decodeFermataCompatibleTimeline(fermataRun38.tokens,h.value),calibration);
    const result=allocateFermataMidiVoices(raw);
    expect(result.reassignedNotes).toBe(1);
    expect(result.score.notes).toHaveLength(194);
    expect(result.score.notes.map(({channel,...n})=>n)).toEqual(raw.notes.map(({channel,...n})=>n));
    expect(result.score.fermataTiming).toEqual(raw.fermataTiming);
  });
  it("keeps an overlapping melodic note in the complete sequence rather than dropping it",()=>{
    // Control vector only; not a generated composition.
    const raw=[...bar(),...bar().slice(2),...many(19),"<EOS>"];
    const result=prepareFermataCompleteSequence(raw,header,calibration);
    expect(result.noteCount).toBe(21);
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]?.score.notes.slice(0,2).map(n=>n.channel)).toEqual([0,1]);
    expect(result.parts[0]?.score.notes.slice(0,2).map(n=>[n.pitch,n.program,n.startUs,n.endUs])).toEqual([[60,0,0,3000000],[60,0,0,3000000]]);
  });
  it("never reassigns percussion or substitutes a channel owned by another instrument",()=>{
    const raw=projectFermataDiagnosticScore(decodeFermataCompatibleTimeline([...many(20),"<EOS>"],header),calibration);
    const first=raw.notes[0]!;
    expect(()=>allocateFermataMidiVoices({...raw,notes:[{...first,channel:9},{...first,channel:9}]})).toThrow("percussion");
    const full=Array.from({length:16},(_,i)=>({...first,channel:i===15?0:i<9?i:i+1,track:i===15?0:i,program:i===15?0:i}));
    expect(()=>allocateFermataMidiVoices({...raw,notes:full})).toThrow("No free melodic channel");
  });
});

describe("real ensemble receipts and exact selected instrument coverage",()=>{
  const duo=createFermataHeader({genre:"classical",ensemble:"duo",tempoBpm:60,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0,42],drums:false});
  if(!duo.ok)throw Error(duo.reason);
  it("retains all 194 original piano/cello notes and exact 75 seconds",()=>{
    const raw=run48.sequenceEvidence[0]!;
    expect(raw.header).toEqual(duo.value.tokens);
    const seq=prepareFermataCompleteSequence(raw.tokens,duo.value,calibration);
    expect(seq.parts).toHaveLength(1);
    expect(seq.noteCount).toBe(194);
    expect(seq.durationTicks).toBe(1800);
    expect(seq.parts[0]?.score.durationUs).toBe(75_000_000);
    expect(missingFermataPlanParts(duo.value,seq.parts.flatMap(p=>p.score.notes))).toEqual([]);
    expect(seq.rawTokens).toEqual(raw.tokens);
    expect(seq.productionApproved).toBe(false);
  });
  it("allows one new full composition after a valid long output omits a selected instrument",async()=>{
    let calls=0;
    const original=run48.sequenceEvidence[0]!.tokens;
    // Control vector only: first response is piano-only; the second is the
    // unchanged real duo receipt, not a repaired version of the first.
    const result=await collectFermataPlayableContext(duo.value,async(previous)=>{
      expect(previous).toEqual([]);
      return ++calls===1?[...many(25),"<EOS>"]:original;
    },new AbortController().signal,true);
    expect(result).toEqual(original);
    expect(calls).toBe(2);
  });
  it("does not count a percussion channel as the requested melodic program",()=>{
    const h=createFermataHeader({genre:"popular",ensemble:"band",tempoBpm:60,keySignature:0,mode:"major",numerator:4,denominator:4,programs:[0,33],drums:true});
    if(!h.ok)throw Error(h.reason);
    const raw=run48.sequenceEvidence[1]!;
    const timeline=decodeFermataCompatibleTimeline(raw.tokens,h.value);
    expect(timeline.ended).toBe(true);
    expect(timeline.notes.some(n=>n.channel===9)).toBe(true);
    expect(()=>prepareFermataCompleteSequence(raw.tokens,h.value,calibration)).toThrow("shorter than 60");
    expect(missingFermataPlanParts(h.value,[{channel:9,program:0},{channel:1,program:33}])).toEqual(["<TRACK_0>"]);
    expect(missingFermataPlanParts(h.value,[{channel:0,program:0},{channel:1,program:33}])).toEqual(["<DRUM_TRACK>"]);
  });
});

describe("actual 4/4–2/4–4/4 Fermata jazz ensemble",()=>{
  it("preserves all 516 notes, 2256 ticks and both actual meter changes",()=>{
    const h=createFermataHeader({genre:"jazz",ensemble:"band",tempoBpm:50,keySignature:0,mode:"major",numerator:4,denominator:4,programs:[0,33],drums:true});
    if(!h.ok)throw Error(h.reason);
    const raw=run49.sequenceEvidence[1]!;
    expect(raw.header).toEqual(h.value.tokens);
    const timeline=decodeFermataCompatibleTimeline(raw.tokens,h.value);
    expect(timeline.meterChanges.map(m=>m.meter)).toEqual(["<METER_2/4>","<METER_4/4>"]);
    expect(timeline.durationTicks).toBe(2256);
    expect(timeline.notes).toHaveLength(516);
    const seq=prepareFermataCompleteSequence(raw.tokens,h.value,calibration);
    expect(seq.parts).toHaveLength(1);
    expect(seq.parts[0]?.score.durationUs).toBe(112_800_000);
    expect(seq.parts[0]?.score.fermataTiming?.meters.map(m=>m.numerator)).toEqual([4,2,4]);
    expect(seq.noteCount).toBe(516);
    expect(missingFermataPlanParts(h.value,seq.parts.flatMap(p=>p.score.notes))).toEqual([]);
    expect(seq.rawTokens).toEqual(raw.tokens);
    expect(seq.productionApproved).toBe(false);
  });
  it("retains rejection of actual overlapping percussion without shortening notes",()=>{
    const h=createFermataHeader({genre:"popular",ensemble:"band",tempoBpm:45,keySignature:0,mode:"major",numerator:4,denominator:4,programs:[0,33],drums:true});
    if(!h.ok)throw Error(h.reason);
    const raw=run49.sequenceEvidence[0]!;
    expect(raw.header).toEqual(h.value.tokens);
    const timeline=decodeFermataCompatibleTimeline(raw.tokens,h.value);
    expect(timeline.notes).toHaveLength(594);
    expect(()=>prepareFermataCompleteSequence(raw.tokens,h.value,calibration)).toThrow("No complete");
  });
});

describe("bounded complete admission after actual unrenderable output",()=>{
  it("allows one independent real composition after a structurally valid silent EOS",async()=>{
    const silence=[...Array(40).fill("<BAR>"),"<EOS>"];
    let calls=0;
    const admit=vi.fn(async (tokens:readonly string[])=>prepareFermataCompleteSequence(tokens,header,calibration));
    const result=await collectFermataPlayableResult(header,async(previous)=>{
      expect(previous).toEqual([]);return ++calls===1?silence:fermataRun39.tokens;
    },new AbortController().signal,false,admit);
    expect(calls).toBe(2);
    expect(admit).toHaveBeenCalledTimes(1);
    expect(result.noteCount).toBe(570);
    expect(result.rawTokens).toEqual(fermataRun39.tokens);
    const silentGenerator=vi.fn(async()=>silence);
    await expect(collectFermataPlayableResult(header,silentGenerator,new AbortController().signal,false,admit))
      .rejects.toThrow("no valid closed notes");
    expect(silentGenerator).toHaveBeenCalledTimes(2);
    expect(admit).toHaveBeenCalledTimes(1);
  });
  it("does not retry malformed notes or a silent result after the retry time bound",async()=>{
    const invalid=vi.fn(async()=>["<BAR>","<TRK_0>","<BEAT_0>","<EOS>"]);
    const admit=vi.fn(async (tokens:readonly string[])=>tokens);
    await expect(collectFermataPlayableResult(header,invalid,new AbortController().signal,false,admit)).rejects.toThrow();
    expect(invalid).toHaveBeenCalledTimes(1);
    const clock=vi.spyOn(performance,"now");
    let now=0;
    clock.mockImplementation(()=>now);
    try{
      const late=vi.fn(async()=>{now=20_001;return ["<BAR>","<EOS>"];});
      await expect(collectFermataPlayableResult(header,late,new AbortController().signal,false,admit))
        .rejects.toThrow("no valid closed notes");
      expect(late).toHaveBeenCalledTimes(1);
      expect(admit).not.toHaveBeenCalled();
    }finally{clock.mockRestore();}
  });
  it("rejects the original overlapping percussion early and never repairs it",async()=>{
    const h=createFermataHeader({genre:"popular",ensemble:"band",tempoBpm:45,keySignature:0,mode:"major",numerator:4,denominator:4,programs:[0,33],drums:true});
    if(!h.ok)throw Error(h.reason);
    const raw=run49.sequenceEvidence[0]!.tokens;
    expect(()=>prepareFermataCompleteSequence(raw,h.value,calibration)).toThrow(FermataUnrenderableCompositionError);
    let calls=0;
    const admit=vi.fn(async (tokens:readonly string[])=>prepareFermataCompleteSequence(tokens,h.value,calibration));
    await expect(collectFermataPlayableResult(h.value,async(previous)=>{
      expect(previous).toEqual([]);calls++;return raw;
    },new AbortController().signal,false,admit)).rejects.toThrow("overlapping percussion");
    expect(calls).toBe(2);
    expect(admit).toHaveBeenCalledTimes(2);
    expect(raw).toEqual(run49.sequenceEvidence[0]!.tokens);
  });
  it("returns the exact successful jazz decoder result after one rejected candidate",async()=>{
    const h=createFermataHeader({genre:"jazz",ensemble:"band",tempoBpm:50,keySignature:0,mode:"major",numerator:4,denominator:4,programs:[0,33],drums:true});
    if(!h.ok)throw Error(h.reason);
    const raw=run49.sequenceEvidence[1]!.tokens;
    const overlap=["<BAR>","<TRK_2>","<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_24>","<VELOCITY_8>","<BEAT_0>","<SUBPOS_12>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_8>"];
    // Control input only, not generated music. It is long enough but has
    // an impossible identical percussion overlap, unlike the real receipt.
    const control=[...Array.from({length:16},()=>overlap).flat(),"<EOS>"];
    let calls=0;
    const admit=vi.fn(async (tokens:readonly string[])=>prepareFermataCompleteSequence(tokens,h.value,calibration));
    const result=await collectFermataPlayableResult(h.value,async(previous)=>{
      expect(previous).toEqual([]);return ++calls===1?control:raw;
    },new AbortController().signal,false,admit);
    expect(calls).toBe(2);
    expect(admit).toHaveBeenCalledTimes(2);
    expect(result.rawTokens).toEqual(raw);
    expect(result.noteCount).toBe(516);
    expect(result.parts[0]?.score.durationUs).toBe(112_800_000);
  });
  it("never retries a programming failure, cancellation or late candidate",async()=>{
    const raw=fermataRun39.tokens;
    const generator=vi.fn(async()=>raw);
    await expect(collectFermataPlayableResult(header,generator,new AbortController().signal,false,
      async()=>{throw Error("unexpected decoder failure");})).rejects.toThrow("unexpected decoder failure");
    expect(generator).toHaveBeenCalledTimes(1);
    const controller=new AbortController();
    await expect(collectFermataPlayableResult(header,generator,controller.signal,false,async()=>{
      controller.abort();throw new FermataUnrenderableCompositionError("candidate");
    })).rejects.toThrow("cancelled");
    expect(generator).toHaveBeenCalledTimes(2);
    const clock=vi.spyOn(performance,"now");
    let time=0;
    clock.mockImplementation(()=>time);
    try{
      await expect(collectFermataPlayableResult(header,generator,new AbortController().signal,false,async()=>{
        time=20_001;throw new FermataUnrenderableCompositionError("late candidate");
      })).rejects.toThrow("late candidate");
      expect(generator).toHaveBeenCalledTimes(3);
    }finally{clock.mockRestore();}
  });
});

describe("reachable partition and error isolation",()=>{
  it("rejects an all-rest complete context as an unrenderable musical candidate",()=>{
    expect(()=>prepareFermataCompleteSequence([...Array(20).fill("<BAR>"),"<EOS>"],header,calibration))
      .toThrow(FermataUnrenderableCompositionError);
  });
  it("skips impossible edge rests before projecting any MIDI notes",()=>{
    const project=vi.spyOn(timelineProjection,"projectFermataDiagnosticScore");
    try{
      expect(()=>prepareFermataCompleteSequence(["<BAR>",...many(39),"<EOS>"],header,calibration))
        .toThrow(FermataUnrenderableCompositionError);
      expect(project).not.toHaveBeenCalled();
      expect(()=>prepareFermataCompleteSequence([...many(19),"<BAR>","<EOS>"],header,calibration))
        .toThrow(FermataUnrenderableCompositionError);
      // A 60s natural ending with a 3s silent tail cannot be projected.
      expect(project).not.toHaveBeenCalled();
    }finally{project.mockRestore();}
  });
  it("rejects an impossible internal silence before projecting any candidate",()=>{
    const project=vi.spyOn(timelineProjection,"projectFermataDiagnosticScore");
    try{
      const raw=[...many(20),"<BAR>","<BAR>","<BAR>",...many(20),"<EOS>"];
      expect(()=>prepareFermataCompleteScores(raw,header,calibration)).toThrow("excessive original silent gap");
      expect(project).not.toHaveBeenCalled();
    }finally{project.mockRestore();}
  });
  it("enforces the shared 64-part limit before projection, including bar boundaries",()=>{
    const slow=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:5,keySignature:0,
      mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!slow.ok)throw Error(slow.reason);
    const project=vi.spyOn(timelineProjection,"projectFermataDiagnosticScore");
    try{
      // At 5 BPM a 3/4 bar lasts 36s; at most three bars fit in one part.
      expect(()=>prepareFermataCompleteScores([...many(193),"<EOS>"],slow.value,calibration))
        .toThrow("within 64 score parts");
      expect(project).not.toHaveBeenCalled();
      const exact=prepareFermataCompleteScores([...many(192),"<EOS>"],slow.value,calibration);
      expect(exact.parts).toHaveLength(64);
      expect(exact.parts.every(p=>p.score.durationUs===108_000_000)).toBe(true);
      expect(exact.noteCount).toBe(192);
      expect(verifyFermataDecodedParts(decodeFermataCompatibleTimeline(exact.rawTokens,slow.value),
        exact.parts.map(p=>p.score),calibration)).toHaveLength(64);
    }finally{project.mockRestore();}
  });
  it("preserves the exact two-second leading rest admitted by the shared score gate",()=>{
    const first=bar(24);first[2]="<BEAT_2>";
    const x=prepareFermataCompleteSequence([...first,...many(19),"<EOS>"],header,calibration);
    expect(x.parts[0]?.score.notes[0]?.startUs).toBe(2_000_000);
    expect(x.parts[0]?.score.durationUs).toBe(60_000_000);
    expect(x.noteCount).toBe(20);
  });
  it("serializes only the three selected parts of the actual 252s composition",()=>{
    const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!h.ok)throw Error(h.reason);
    const raw=run43.sequenceEvidence[1]!.tokens;
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const result=prepareFermataCompleteSequence(raw,h.value,calibration);
      expect(result.parts.map(p=>p.score.durationUs)).toEqual([120000000,72000000,60000000]);
      expect(result.parts.flatMap(p=>result.rawTokens.slice(p.fromToken,p.throughToken))).toEqual(raw);
      expect(result.noteCount).toBe(136);
      expect(encode).toHaveBeenCalledTimes(3);
    }finally{encode.mockRestore();}
  });
  it("serializes a normal actual 114s composition only once",()=>{
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const x=prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration);
      expect(x.parts).toHaveLength(1);
      expect(x.noteCount).toBe(570);
      expect(encode).toHaveBeenCalledTimes(1);
    }finally{encode.mockRestore();}
  });
  it("preserves the original exact 120s boundary",()=>{
    const x=prepareFermataCompleteSequence([...many(40),"<EOS>"],header,calibration);
    expect(x.parts.map(p=>p.score.durationUs)).toEqual([120_000_000]);
    expect(x.noteCount).toBe(40);
  });
  it("does not mask an unexpected serializer failure as a rejected composition",()=>{
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile").mockImplementation(()=>{throw Error("serializer programming failure");});
    try{
      expect(()=>prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration)).toThrow("serializer programming failure");
      expect(encode).toHaveBeenCalledTimes(1);
    }finally{encode.mockRestore();}
  });
  it("distinguishes true voice exhaustion from invalid caller state",()=>{
    const raw=projectFermataDiagnosticScore(decodeFermataCompatibleTimeline([...many(20),"<EOS>"],header),calibration);
    const first=raw.notes[0]!;
    const full=Array.from({length:16},(_,i)=>({...first,channel:i===15?0:i<9?i:i+1,track:i===15?0:i,program:i===15?0:i}));
    expect(()=>allocateFermataMidiVoices({...raw,notes:full})).toThrow(FermataMidiVoiceCapacityError);
    expect(()=>allocateFermataMidiVoices({durationUs:raw.durationUs,notes:raw.notes})).toThrow("Original Fermata timing");
  });
});

describe("original-context integrity before live admission",()=>{
  it("accepts exact real 252s multi-part and 516-note jazz results",()=>{
    const cases=[
      {genre:"classical",ensemble:"solo",tempoBpm:45,numerator:3,programs:[0],drums:false,raw:run43.sequenceEvidence[1]!.tokens},
      {genre:"jazz",ensemble:"band",tempoBpm:50,numerator:4,programs:[0,33],drums:true,raw:run49.sequenceEvidence[1]!.tokens},
    ] as const;
    for(const c of cases){
      const h=createFermataHeader({...c,keySignature:0,mode:"major",denominator:4});
      if(!h.ok)throw Error(h.reason);
      const timeline=decodeFermataCompatibleTimeline(c.raw,h.value);
      const seq=prepareFermataCompleteSequence(c.raw,h.value,calibration);
      expect(verifyFermataDecodedParts(timeline,seq.parts.map(p=>p.score))).toEqual(seq.parts.map(p=>p.score));
      if(seq.parts.length>1)expect(()=>verifyFermataDecodedParts(timeline,seq.parts.slice(0,-1).map(p=>p.score))).toThrow("partition boundary");
    }
  });
  it("rejects loss, replacement, timing change or inconsistent velocity in a real score",()=>{
    const timeline=decodeFermataCompatibleTimeline(fermataRun39.tokens,header);
    const score=prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration).parts[0]!.score;
    const first=score.notes[0]!;
    expect(()=>verifyFermataDecodedParts(timeline,[{...score,notes:score.notes.slice(1)}])).toThrow();
    for(const changed of [
      {...first,pitch:(first.pitch+1)%128},
      {...first,program:1},
      {...first,endUs:first.endUs+125000},
      {...first,velocity:first.velocity+1},
    ]){
      expect(()=>verifyFermataDecodedParts(timeline,[{...score,notes:[changed,...score.notes.slice(1)]}])).toThrow();
    }
    expect(()=>verifyFermataDecodedParts(timeline,[{durationUs:score.durationUs,notes:score.notes}])).toThrow("original timing missing");
  });
  it("accepts independent melodic transport channels but not remapped percussion",()=>{
    const raw=[...bar(),...bar().slice(2),...many(19),"<EOS>"];
    const timeline=decodeFermataCompatibleTimeline(raw,header);
    const score=prepareFermataCompleteSequence(raw,header,calibration).parts[0]!.score;
    expect(verifyFermataDecodedParts(timeline,[score])[0]?.notes[1]?.channel).toBe(1);
    const first=score.notes[0]!;
    expect(()=>verifyFermataDecodedParts(timeline,[{...score,notes:[{...first,channel:9},...score.notes.slice(1)]}])).toThrow("changed or extra note");
  });
});

describe("exact velocity table binding and paired candidate recovery",()=>{
  // Synthetic arithmetic controls only; no claim of original author mapping.
  const pair=(bins:readonly number[],table:readonly number[]=calibration)=>{
    const raw=[...Array.from({length:20},(_,i)=>{
      const b=bar();b[6]="<VELOCITY_"+bins[i%bins.length]+">";return b;
    }).flat(),"<EOS>"];
    return {timeline:decodeFermataCompatibleTimeline(raw,header),
      parts:prepareFermataCompleteSequence(raw,header,table).parts.map(p=>p.score)};
  };
  it("requires actual observations of all sixteen bins across paired references",()=>{
    const low=pair(Array.from({length:8},(_,i)=>i));
    const high=pair(Array.from({length:8},(_,i)=>i+8));
    expect(()=>deriveFermataVelocityCandidate([low])).toThrow("8/16");
    const result=deriveFermataVelocityCandidate([low,high]);
    expect(result).toEqual(calibration);
    expect(Object.isFrozen(result)).toBe(true);
  });
  it("rejects conflicting pairs and a consistent but different calibration",()=>{
    const shifted=calibration.map(v=>v+1);
    const first=pair([0,1,2]);
    const second=pair([0,1,2],shifted);
    expect(()=>deriveFermataVelocityCandidate([first,second])).toThrow("conflicting velocity");
    expect(()=>verifyFermataDecodedParts(second.timeline,second.parts,calibration)).toThrow("explicit calibration");
    expect(verifyFermataDecodedParts(first.timeline,first.parts,calibration)).toEqual(first.parts);
  });
  it("snapshots the explicit table and rejects incomplete or invalid values",()=>{
    const values=[...calibration];const frozen=freezeFermataVelocityCalibration(values);
    values[0]=1;
    expect(frozen[0]).toBe(4);
    for(const bad of [undefined,calibration.slice(1),Array(16).fill(67),[...calibration.slice(0,15),128]])
      expect(()=>freezeFermataVelocityCalibration(bad)).toThrow();
  });
});

describe("score-only session preparation",()=>{
  it("retains exact real multipart results without encoding discarded or unused MIDI",()=>{
    const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,keySignature:0,
      mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!h.ok)throw Error(h.reason);
    const raw=run43.sequenceEvidence[1]!.tokens;
    const expected=prepareFermataCompleteSequence(raw,h.value,calibration);
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const scores=prepareFermataCompleteScores(raw,h.value,calibration);
      expect(scores.parts).toEqual(expected.parts.map(({midi,...part})=>part));
      expect(scores.noteCount).toBe(136);
      expect(encode).not.toHaveBeenCalled();
      expect(prepareFermataCompleteSequence(raw,h.value,calibration).parts.map(p=>p.midi)).toEqual(expected.parts.map(p=>p.midi));
      expect(encode).toHaveBeenCalledTimes(3);
    }finally{encode.mockRestore();}
  });
  it("reuses the actual immutable 114s context receipt and rejects fabricated receipts",async()=>{
    const decoder=createCompatibleFermataSessionDecoder(calibration);
    const original=[...fermataRun39.tokens];
    const expected=prepareFermataCompleteScores(original,header,calibration);
    const receipt=createFermataContextReceipt(original,header);
    original[0]="<EOS>";
    expect(receipt.raw).toEqual(fermataRun39.tokens);
    expect(Object.isFrozen(receipt.raw)).toBe(true);
    expect(prepareFermataCompleteScoresFromReceipt(receipt,calibration)).toEqual(expected);
    expect(()=>prepareFermataCompleteScoresFromReceipt({...receipt},calibration)).toThrow("Unverified Fermata context receipt");
    const partial=createFermataContextReceipt(fermataRun39.tokens.slice(0,-1),header);
    expect(()=>prepareFermataCompleteScoresFromReceipt(partial,calibration)).toThrow("complete EOS");
    const parts=await collectFermataPlayableResult(header,async()=>fermataRun39.tokens,
      new AbortController().signal,false,async(raw,timeline,verified)=>{
        expect(verified.raw).toBe(raw);
        expect(verified.timeline).toBe(timeline);
        return verifyFermataDecodedParts(timeline,await decoder.decodeValidatedContext!(verified),calibration);
      });
    expect(parts).toEqual(expected.parts.map(p=>p.score));
    expect(parts[0]?.notes.length).toBe(570);
    expect(decoder.diagnosticOnly).toBe(true);
  });
  it("runs the real 114-second session decoder without allocating any unused MIDI",async()=>{
    const decoder=createCompatibleFermataSessionDecoder(calibration);
    const raw=fermataRun39.tokens;
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      const parts=await decoder.decodeSequence!(raw,header,splitFermataAtomicBars(raw),decodeFermataAtomicNotes(raw));
      const timeline=decodeFermataCompatibleTimeline(raw,header);
      expect(verifyFermataDecodedParts(timeline,parts,calibration)[0]?.notes.length).toBe(570);
      expect(encode).not.toHaveBeenCalled();
      expect(decoder.diagnosticOnly).toBe(true);
      expect(decoder.velocityCalibration).toEqual(calibration);
    }finally{encode.mockRestore();}
  });
});

describe("original key conditioning survives MIDI projection and partitioning",()=>{
  it("preserves E-flat major in every part without changing notes",()=>{
    const keyHeader=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:-3,
      mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
    if(!keyHeader.ok)throw Error(keyHeader.reason);
    const raw=[...many(41),"<EOS>"];
    const timeline=decodeFermataCompatibleTimeline(raw,keyHeader.value);
    const sequence=prepareFermataCompleteSequence(raw,keyHeader.value,calibration);
    expect(sequence.parts).toHaveLength(2);
    expect(verifyFermataDecodedParts(timeline,sequence.parts.map(p=>p.score),calibration)).toHaveLength(2);
    expect(sequence.parts.flatMap(p=>p.score.notes)).toHaveLength(41);
    const other=prepareFermataCompleteSequence(raw,header,calibration);
    for(const [i,p] of sequence.parts.entries()){
      expect(p.score.fermataTiming?.keySignature).toEqual({fifths:-3,mode:"major"});
      expect(p.score.notes).toEqual(other.parts[i]?.score.notes);
      expect(Array.from(p.midi.slice(29,35))).toEqual([0,255,89,2,253,0]);
    }
    const changed=sequence.parts.map(p=>p.score);
    changed[1]={...changed[1]!,fermataTiming:{...changed[1]!.fermataTiming!,keySignature:{fifths:0,mode:"major"}}};
    expect(()=>verifyFermataDecodedParts(timeline,changed,calibration)).toThrow("original key signature");
  });
  it("preserves real run39 notes and distinguishes minor/modal MIDI metadata",()=>{
    const original=prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration);
    expect(original.noteCount).toBe(570);
    for(const mode of ["minor","dorian","none"] as const){
      const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:2,
        mode,numerator:3,denominator:4,programs:[0],drums:false});
      if(!h.ok)throw Error(h.reason);
      const p=prepareFermataCompleteSequence(fermataRun39.tokens,h.value,calibration).parts[0]!;
      expect(p.score.notes).toEqual(original.parts[0]?.score.notes);
      expect(p.score.fermataTiming?.keySignature).toEqual({fifths:2,mode});
      if(mode==="minor")expect(Array.from(p.midi.slice(29,35))).toEqual([0,255,89,2,2,1]);
      else {
        const label="<KEY_2:"+mode+">";
        expect(Array.from(p.midi.slice(29,33))).toEqual([0,255,1,label.length]);
        expect(String.fromCharCode(...p.midi.slice(33,33+label.length))).toBe(label);
      }
    }
  });
});


describe("bounded synchronous Fermata partition",()=>{
  it("stops before projecting a score when its original budget expires",()=>{
    const receipt=createFermataContextReceipt(fermataRun39.tokens,header);
    const clock=vi.spyOn(performance,"now").mockReturnValue(100);
    const project=vi.spyOn(timelineProjection,"projectFermataDiagnosticScore");
    try{
      expect(()=>prepareFermataCompleteScoresFromReceipt(receipt,calibration,{signal:new AbortController().signal,deadline:100})).toThrow("Истекло время");
      expect(project).not.toHaveBeenCalled();
    }finally{project.mockRestore();clock.mockRestore();}
  });
  it("stops immediately after an expensive projection consumes the budget",()=>{
    const receipt=createFermataContextReceipt(fermataRun39.tokens,header);
    let now=0;
    const clock=vi.spyOn(performance,"now").mockImplementation(()=>now);
    const original=timelineProjection.projectFermataDiagnosticScore;
    const project=vi.spyOn(timelineProjection,"projectFermataDiagnosticScore").mockImplementation((...args)=>{
      const score=original(...args);now=100;return score;
    });
    try{
      expect(()=>prepareFermataCompleteScoresFromReceipt(receipt,calibration,{signal:new AbortController().signal,deadline:100})).toThrow("Истекло время");
      expect(project).toHaveBeenCalledTimes(1);
    }finally{project.mockRestore();clock.mockRestore();}
  });
  it("keeps all actual notes with a valid budget and rejects an already cancelled request",async()=>{
    const decoder=createCompatibleFermataSessionDecoder(calibration);
    const receipt=createFermataContextReceipt(fermataRun39.tokens,header);
    const controller=new AbortController();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const decoded=await decoder.decodeValidatedContext!(receipt,{signal:controller.signal,deadline:100});
      expect(verifyFermataDecodedParts(receipt.timeline,decoded,calibration)[0]?.notes).toHaveLength(570);
      controller.abort();
      await expect(decoder.decodeValidatedContext!(receipt,{signal:controller.signal,deadline:100})).rejects.toThrow("cancelled");
    }finally{clock.mockRestore();}
  });
});


describe("generic original receipt MIDI handoff",()=>{
  it("uses the same validated receipt and preserves every actual run39 note and MIDI byte",()=>{
    const receipt=createFermataContextReceipt(fermataRun39.tokens,header);
    const a=prepareFermataCompleteSequence(fermataRun39.tokens,header,calibration);
    const b=prepareFermataCompleteSequenceFromReceipt(receipt,calibration);
    expect(b.rawTokens).toBe(receipt.raw);
    expect(b.noteCount).toBe(570);
    expect(b.parts.map(p=>Array.from(p.midi))).toEqual(a.parts.map(p=>Array.from(p.midi)));
    expect(()=>prepareFermataCompleteSequenceFromReceipt({...receipt},calibration)).toThrow("Unverified");
  });
});


describe("explicit reviewed compatible decoder admission",()=>{
  const pack:nativeFermata.FermataPackageStatus={model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",manifestPresent:true,modelPackaged:true,tokenizerPackaged:true,mnnPackaged:true,synthPackaged:true,soundbankPackaged:true,licenseEvidencePackaged:true,packageComplete:true,arm64Supported:true,generationReady:false,velocityCalibration:calibration};
  it("does not promote a calibration or an unverified codec",async()=>{
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage");
    try{
      inspect.mockResolvedValue(null);
      expect(await authorizeReviewedCompatibleFermataDecoder(calibration)).toMatchObject({ok:false});
      inspect.mockResolvedValue(pack);
      expect(await authorizeReviewedCompatibleFermataDecoder(calibration)).toMatchObject({ok:false});
      inspect.mockResolvedValue({...pack,decoderStatus:"verified-original",velocityCalibration:calibration.map(x=>x-1)});
      expect(await authorizeReviewedCompatibleFermataDecoder(calibration)).toMatchObject({ok:false});
      expect(createCompatibleFermataSessionDecoder(calibration).diagnosticOnly).toBe(true);
    }finally{inspect.mockRestore();}
  });
  it("decodes all 652 original classical and jazz notes with the authorized project profile",async()=>{
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage").mockResolvedValue({
      ...pack,velocityCalibration:PROJECT_FERMATA_VELOCITY,decoderStatus:"verified-compatible-v1",
    });
    try{
      const result=await authorizeReviewedCompatibleFermataDecoder(PROJECT_FERMATA_VELOCITY,"verified-compatible-v1");
      if(!result.ok)throw Error(result.message);
      expect(result.value.decoderStatus).toBe("verified-compatible-v1");
      const cases=[
        {genre:"classical",ensemble:"solo",tempoBpm:45,numerator:3,programs:[0],drums:false,raw:run43.sequenceEvidence[1]!.tokens,count:136},
        {genre:"jazz",ensemble:"band",tempoBpm:50,numerator:4,programs:[0,33],drums:true,raw:run49.sequenceEvidence[1]!.tokens,count:516},
      ] as const;
      for(const c of cases){
        const h=createFermataHeader({genre:c.genre,ensemble:c.ensemble,tempoBpm:c.tempoBpm,numerator:c.numerator,
          denominator:4,keySignature:0,mode:"major",programs:[...c.programs],drums:c.drums});
        if(!h.ok)throw Error(h.reason);
        const receipt=createFermataContextReceipt(c.raw,h.value);
        const decoded=await result.value.decodeValidatedContext!(receipt);
        const verified=verifyFermataDecodedParts(receipt.timeline,decoded,PROJECT_FERMATA_VELOCITY);
        expect(verified.flatMap(part=>part.notes)).toHaveLength(c.count);
        const baseline=prepareFermataCompleteSequence(c.raw,h.value,PROJECT_FERMATA_VELOCITY);
        expect(verified.map(part=>Array.from(midiEvents.encodeDecodedMidiFile(part)))).toEqual(baseline.parts.map(part=>Array.from(part.midi)));
      }
    }finally{inspect.mockRestore();}
  });
  it("connects an explicitly reviewed table to the complete original receipt path",async()=>{
    const values=[...calibration];
    const inspect=vi.spyOn(nativeFermata,"inspectFermataPackage").mockResolvedValue({...pack,decoderStatus:"verified-original"});
    try{
      const result=await authorizeReviewedCompatibleFermataDecoder(values);
      expect(result.ok).toBe(true);
      if(!result.ok)throw Error(result.message);
      values[0]=1;
      expect(result.value.diagnosticOnly).toBeUndefined();
      expect(result.value.velocityCalibration).toEqual(calibration);
      const receipt=createFermataContextReceipt(fermataRun39.tokens,header);
      const decoded=await result.value.decodeValidatedContext!(receipt);
      expect(verifyFermataDecodedParts(receipt.timeline,decoded,calibration).flatMap(p=>p.notes)).toHaveLength(570);
      expect(pack.generationReady).toBe(false);
    }finally{inspect.mockRestore();}
  });
});


it("retains three exact original meters at and within a cold opening partition",()=>{
  // Control-flow vector only: original token grammar, not generated music.
  const middle=Array.from({length:30},()=>bar(48));middle[0]!.splice(1,0,"<METER_2/4>");
  const final=Array.from({length:20},()=>bar(72));final[0]!.splice(1,0,"<METER_6/8>");
  const raw=[...many(20),...middle.flat(),...final.flat(),"<EOS>"];
  const receipt=createFermataContextReceipt(raw,header);
  const result=prepareFermataCompleteScoresFromReceipt(receipt,calibration,{
    signal:new AbortController().signal,deadline:performance.now()+10000,preferShortOpening:true,
  });
  expect(result.parts.map(p=>p.score.durationUs)).toEqual([60_000_000,120_000_000]);
  expect(result.parts[0]?.score.fermataTiming?.meters).toEqual([{tick:0,numerator:3,denominator:4}]);
  expect(result.parts[1]?.score.fermataTiming?.meters).toEqual([{tick:0,numerator:2,denominator:4},{tick:1440,numerator:6,denominator:8}]);
  expect(result.parts.flatMap(p=>raw.slice(p.fromToken,p.throughToken))).toEqual(raw);
  expect(result.noteCount).toBe(70);
  expect(verifyFermataDecodedParts(receipt.timeline,result.parts.map(p=>p.score),calibration)).toHaveLength(2);
});


it("preserves calibrated duplicate note multiplicities independent of transport channel order",()=>{
  const raw=[...many(20),"<EOS>"];
  const timeline=decodeFermataCompatibleTimeline(raw,header);
  const sequence=prepareFermataCompleteSequence(raw,header,calibration);
  const score=sequence.parts[0]!.score;
  const first=timeline.notes[0]!;
  const extra={...first,velocityBin:8};
  const combined={...timeline,notes:[first,extra,...timeline.notes.slice(1)]};
  const n=score.notes[0]!;
  const valid={...score,notes:[{...n,channel:1,velocity:calibration[8]!},n,...score.notes.slice(1)]};
  expect(verifyFermataDecodedParts(combined,[valid],calibration)[0]?.notes.length).toBe(timeline.notes.length+1);
  const invalid={...valid,notes:[{...valid.notes[0]!,velocity:calibration[9]!},...valid.notes.slice(1)]};
  expect(()=>verifyFermataDecodedParts(combined,[invalid],calibration)).toThrow("explicit calibration");
});
