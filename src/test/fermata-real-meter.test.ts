import {describe,it,expect} from "vitest";
import {createFermataHeader, type HeaderInput} from "../lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline, projectFermataDiagnosticScore} from "../lib/sw/fermata-compatible-timeline";
import {prepareFermataDiagnosticSegment} from "../lib/sw/fermata-score-segment";
import {fermataRun37} from "./fixtures/fermata-run37";

const header=(overrides:Partial<HeaderInput>={})=>{
  const result=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:90,keySignature:0,
    mode:"major",numerator:3,denominator:4,programs:[0],drums:false,...overrides});
  if(!result.ok)throw Error(result.reason);
  return result.value;
};
// Explicit diagnostic test calibration, not original-model velocity evidence.
const calibration=Array.from({length:16},(_,i)=>4+8*i);
const note=(beat:number,sub:number)=>[`<BEAT_${beat}>`,`<SUBPOS_${sub}>`,"<PITCH_60>","<DURATION_12>","<VELOCITY_9>"];

describe("real Fermata run 37 meter evidence",()=>{
  it("retains the complete original 4/4 natural EOS and rejects its short duration",()=>{
    const trace=fermataRun37[0];
    const h=header({tempoBpm:120,numerator:4});
    expect(h.tokens).toEqual(trace.header);
    expect(trace.ids).toHaveLength(trace.tokens.length);
    const x=decodeFermataCompatibleTimeline(trace.tokens,h);
    expect(x.notes).toHaveLength(80);
    expect(x.completeBars).toBe(12);
    expect(x.ended).toBe(true);
    expect(x.durationTicks).toBe(1152);
    expect(projectFermataDiagnosticScore(x,calibration).durationUs).toBe(24_000_000);
    expect(prepareFermataDiagnosticSegment(trace.tokens,h,calibration).status).toBe("rejected");
  });
  it("decodes all 140 closed 3/4 note records without touching the open suffix",()=>{
    const trace=fermataRun37[1],h=header();
    expect(h.tokens).toEqual(trace.header);
    const x=decodeFermataCompatibleTimeline(trace.tokens,h);
    expect(x.ticksPerBar).toBe(72);
    expect(x.completeBars).toBe(16);
    expect(x.notes).toHaveLength(140);
    expect(x.closedTicks).toBe(1152);
    expect(x.ended).toBe(false);
    expect(x.unfinishedTokens).toEqual(trace.tokens.slice(732));
    expect(x.notes.find(n=>n.startTick===72)?.startTick).toBe(72);
    expect(projectFermataDiagnosticScore(x,calibration).durationUs).toBe(32_000_000);
    expect(prepareFermataDiagnosticSegment(trace.tokens,h,calibration).status).toBe("needs-more");
  });
  it("rejects the actual 6/8 generation's undeclared third track",()=>{
    const trace=fermataRun37[2],h=header({numerator:6,denominator:8,ensemble:"chamber",programs:[40,42]});
    expect(h.tokens).toEqual(trace.header);
    expect(trace.tokens).toContain("<TRK_2>");
    expect(()=>decodeFermataCompatibleTimeline(trace.tokens,h)).toThrow("Undeclared Fermata track slot");
  });
  it("uses 72 ticks for both observed meters and rejects beat 3, not as 6/4",()=>{
    for(const h of [header(),header({numerator:6,denominator:8})]){
      const x=decodeFermataCompatibleTimeline(["<BAR>","<TRK_0>",...note(2,18),
        "<BAR>","<TRK_0>",...note(0,0),"<EOS>"],h);
      expect(x.ticksPerBar).toBe(72);
      expect(x.notes.map(n=>[n.startTick,n.endTick])).toEqual([[66,78],[72,84]]);
      expect(()=>decodeFermataCompatibleTimeline(["<BAR>","<TRK_0>",...note(3,0),"<EOS>"],h)).toThrow("outside declared bar");
    }
  });
});
