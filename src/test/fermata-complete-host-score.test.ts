import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {prepareCompleteHostDiagnostic} from "../../scripts/fermata-complete-host-score";
import {validateDecodedMidiScore} from "../lib/sw/decoded-midi-score";
import {encodeDecodedMidiFile} from "../lib/sw/decoded-midi-events";
import {decodeFermataCompatibleTimeline,projectFermataDiagnosticScore} from "../lib/sw/fermata-compatible-timeline";
import {fermataRun37} from "./fixtures/fermata-run37";
import {fermataRun38} from "./fixtures/fermata-run38";
const calibration=Array.from({length:16},(_,i)=>4+8*i);
const header=(tempoBpm:number,numerator:number)=>{
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm,keySignature:0,mode:"major",numerator,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  return h.value;
};
describe("real complete host scores",()=>{
  it("exports 24 seconds and 80 real notes but preserves production's minimum",()=>{
    const x=prepareCompleteHostDiagnostic(fermataRun37[0].tokens,header(120,4),calibration);
    expect(x.score.durationUs).toBe(24_000_000);
    expect(x.score.notes).toHaveLength(80);
    expect(x.reassignedNotes).toBe(0);
    expect(x.productionApproved).toBe(false);
    expect(Array.from(x.midi.slice(0,4))).toEqual([77,84,104,100]);
    expect(validateDecodedMidiScore(x.score).ok).toBe(false);
    expect(()=>encodeDecodedMidiFile(x.score)).toThrow("60-120");
  });
  it("preserves all 194 note records, including the identical overlapping pitches",()=>{
    const h=header(90,3);
    expect(fermataRun38.header).toEqual(h.tokens);
    expect(fermataRun38.ids.slice(0,768)).toEqual(fermataRun37[1].ids);
    expect(fermataRun38.tokens.slice(0,768)).toEqual(fermataRun37[1].tokens);
    const raw=projectFermataDiagnosticScore(decodeFermataCompatibleTimeline(fermataRun38.tokens,h),calibration);
    const x=prepareCompleteHostDiagnostic(fermataRun38.tokens,h,calibration);
    expect(x.score.durationUs).toBe(44_000_000);
    expect(x.score.notes).toHaveLength(194);
    expect(x.reassignedNotes).toBe(1);
    expect(new Set(x.score.notes.map(n=>n.channel)).size).toBe(2);
    expect(x.score.notes.map(({channel,...n})=>n)).toEqual(raw.notes.map(({channel,...n})=>n));
    expect(validateDecodedMidiScore(x.score).ok).toBe(false);
  });
  it("rejects an open sequence rather than adding EOS",()=>{
    expect(()=>prepareCompleteHostDiagnostic(fermataRun37[1].tokens,header(90,3),calibration)).toThrow("natural complete EOS");
  });
});
