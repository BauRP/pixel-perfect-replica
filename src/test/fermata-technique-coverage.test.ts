import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {createFermataTechniqueCoverage} from "../lib/sw/fermata-plan-coverage";
const h=createFermataHeader({genre:"electronic",ensemble:"duo",tempoBpm:120,keySignature:0,
  mode:"major",numerator:4,denominator:4,programs:[81,80],drums:false});
if(!h.ok)throw Error(h.reason);
const header={...h.value,techniques:[{kind:"arpeggio" as const,program:81},{kind:"sequence" as const,program:80}]};
const arps=[60,64,67,72,72,67,64,60],seq=[48,55,52,55,48,55,52,55];
const feed=(coverage:ReturnType<typeof createFermataTechniqueCoverage>,program:number,pitches:number[],step=6,span=3)=>{
  pitches.forEach((pitch,i)=>coverage.observe({channel:0,program,pitch,startTick:i*step,endTick:i*step+span}));
};
describe("actual generated synth techniques",()=>{
  it("recognizes two chord-tone arpeggios and two repetitions on the correct tracks",()=>{
    const c=createFermataTechniqueCoverage(header);feed(c,81,arps);feed(c,80,seq);
    expect(c.missing()).toEqual([]);
  });
  it("rejects scale runs, single pitch, overlapping notes, wrong program and slow notes",()=>{
    for(const [pitches,step,span] of [[Array(8).fill(60),6,3],[[60,61,62,63,64,65,66,67],6,3],[arps,6,7],[arps,72,3]] as const){
      const c=createFermataTechniqueCoverage(header);
      feed(c,81,[...pitches],step,span);feed(c,80,Array(8).fill(48));
      expect(c.missing()).toEqual(["arpeggio","sequence"]);
    }
    const c=createFermataTechniqueCoverage(header);feed(c,80,arps);feed(c,81,seq);
    expect(c.missing()).toContain("arpeggio");
  });
  it("rejects simultaneous chords, not monophonic sequences",()=>{
    const c=createFermataTechniqueCoverage(header);
    arps.forEach((pitch,i)=>{for(const p of [pitch,pitch+1])c.observe({channel:0,program:81,pitch:p,startTick:i*6,endTick:i*6+3});});
    expect(c.missing()).toContain("arpeggio");
  });
});
