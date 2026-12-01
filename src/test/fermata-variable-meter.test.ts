import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline} from "../lib/sw/fermata-compatible-timeline";
import {prepareFermataDiagnosticSegment} from "../lib/sw/fermata-score-segment";
import {fermataRun39} from "./fixtures/fermata-run39";
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
const header=h.value;
const calibration=Array.from({length:16},(_,i)=>4+8*i);
const n=["<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_72>","<VELOCITY_9>"];
describe("real Fermata meter transition",()=>{
  it("decodes all 570 original records and serializes the 114s natural score",()=>{
    expect(header.tokens).toEqual(fermataRun39.header);
    const x=decodeFermataCompatibleTimeline(fermataRun39.tokens,header);
    expect(x.notes).toHaveLength(570);
    expect(x.completeBars).toBe(36);
    expect(x.ended).toBe(true);
    expect(x.meterChanges).toEqual([{bar:30,meter:"<METER_4/4>",atTick:2160}]);
    expect(x.barEndTicks.slice(29,32)).toEqual([2160,2256,2352]);
    expect(x.durationTicks).toBe(2736);
    const score=prepareFermataDiagnosticSegment(fermataRun39.tokens,header,calibration);
    expect(score.status).toBe("ready");
    if(score.status!=="ready")throw Error(score.reason);
    expect(score.boundary).toBe("eos");
    expect(score.score.durationUs).toBe(114_000_000);
    expect(score.score.notes).toHaveLength(570);
    expect(score.consumedTokenCount).toBe(2924);
    expect(Array.from(score.midi.slice(0,4))).toEqual([77,84,104,100]);
  });
  it("uses actual accumulated lengths for a cut after a meter change",()=>{
    const prefix=Array.from({length:10},()=>["<BAR>",...n]).flat();
    const next=Array.from({length:8},()=>["<BAR>",...n.slice(0,-2),"<DURATION_96>","<VELOCITY_9>"]);
    next[0]!.splice(1,0,"<METER_4/4>");
    const tokens=[...prefix,...next.flat(),"<BAR>"];
    const x=prepareFermataDiagnosticSegment(tokens,header,calibration);
    expect(x.status).toBe("ready");
    if(x.status!=="ready")throw Error(x.reason);
    expect(x.score.durationUs).toBe(62_000_000);
    expect(x.remainingTokens).toEqual(["<BAR>"]);
  });
  it("rejects misplaced, duplicate, and unverified meter controls",()=>{
    for(const tokens of [
      ["<BAR>","<METER_5/4>",...n,"<EOS>"],
      ["<BAR>","<METER_4/4>","<METER_3/4>",...n,"<EOS>"],
      ["<BAR>",...n,"<METER_4/4>","<EOS>"],
    ])expect(()=>decodeFermataCompatibleTimeline(tokens,header)).toThrow("meter change");
  });
});
