import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {prepareFermataCompleteSequence,createFermataDiagnosticSequenceSource} from "../lib/sw/fermata-complete-sequence";
import {fermataRun39} from "./fixtures/fermata-run39";
import run43 from "./fixtures/fermata-run43.json";

const calibration=Array.from({length:16},(_,i)=>4+8*i);
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
const header=h.value;
// Synthetic control-flow vectors only; not model output or generated music.
const bar=(duration=72)=>["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>",`<DURATION_${duration}>`,"<VELOCITY_9>"];
const many=(n:number)=>Array.from({length:n},()=>bar()).flat();
describe("complete Fermata sequence without a discarded suffix",()=>{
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
