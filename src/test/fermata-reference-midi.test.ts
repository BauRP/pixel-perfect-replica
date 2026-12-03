import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline} from "../lib/sw/fermata-compatible-timeline";
import {readFermataReferenceMidi,recoverFermataReferenceCalibration,observeFermataReferencePair} from "../../scripts/fermata-reference-midi";

// Synthetic arithmetic controls, not author evidence.
function smf(tracks:number[][],division=24){
  const u32=(n:number)=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];
  return Uint8Array.from([77,84,104,100,0,0,0,6,0,tracks.length>1?1:0,0,tracks.length,division>>8,division&255,
    ...tracks.flatMap(t=>[77,84,114,107,...u32(t.length),...t])]);
}
const end=[0,255,47,0],meta=[0,255,81,3,15,66,64,0,255,88,4,3,2,24,8];
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
const header=h.value;
const table=Array.from({length:16},(_,i)=>4+8*i);
function pair(bins:number[],shift=0,division=24){
  const tokens=["<BAR>","<TRK_0>",...bins.flatMap((bin,i)=>["<BEAT_0>","<SUBPOS_"+i+">","<PITCH_"+(60+i)+">","<DURATION_1>","<VELOCITY_"+bin+">"]),"<EOS>"];
  const body=[0,192,0];
  for(let i=0;i<bins.length;i++){
    body.push(0,144,60+i,table[bins[i]!]!+shift,division/24,60+i,0);
  }
  const midi=readFermataReferenceMidi(smf([meta.concat(end),body.concat(end)],division));
  return {timeline:decodeFermataCompatibleTimeline(tokens,header),midi};
}
describe("paired reference MIDI import",()=>{
  it("recovers all 16 values from short format-1 pairs without the playback length gate",()=>{
    const low=pair([0,1,2,3,4,5,6,7],0,480);
    const high=pair([8,9,10,11,12,13,14,15]);
    expect(low.midi.notes[7]?.startTick).toBe(7);
    expect(recoverFermataReferenceCalibration([low,high])).toEqual(table);
    expect(()=>recoverFermataReferenceCalibration([low])).toThrow("8/16");
    expect(()=>recoverFermataReferenceCalibration([low,pair([0,1],1),high])).toThrow("conflict across");
  });
  it("rejects changed notes, tempo and missing meter evidence",()=>{
    const x=pair([0,1]);
    expect(()=>observeFermataReferencePair(x.timeline,{...x.midi,notes:x.midi.notes.slice(1)})).toThrow("note count");
    expect(()=>observeFermataReferencePair(x.timeline,{...x.midi,tempos:[{tick:0,quarterUs:500000}]})).toThrow("tempo");
    expect(()=>observeFermataReferencePair(x.timeline,{...x.midi,notes:[{...x.midi.notes[0]!,pitch:99},x.midi.notes[1]!]})).toThrow("note differs");
    expect(()=>observeFermataReferencePair(x.timeline,{...x.midi,meters:[]})).toThrow("meter");
  });
  it("recovers equal-note bins across different legitimate transport channels",()=>{
    const note=(bin:number)=>["<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_1>","<VELOCITY_"+bin+">"];
    const timeline=decodeFermataCompatibleTimeline(["<BAR>","<TRK_0>",...note(3),...note(9),"<EOS>"],header);
    const ref=(low:number,high:number)=>readFermataReferenceMidi(smf([
      meta.concat(end),
      [0,193,0,0,145,60,high,1,129,60,0,...end],
      [0,192,0,0,144,60,low,1,128,60,0,...end],
    ]));
    expect([...observeFermataReferencePair(timeline,ref(28,76))]).toEqual([[3,28],[9,76]]);
    expect(()=>observeFermataReferencePair(timeline,ref(67,67))).toThrow("non-increasing");
    const same=decodeFermataCompatibleTimeline(["<BAR>","<TRK_0>",...note(3),...note(3),"<EOS>"],header);
    expect(()=>observeFermataReferencePair(same,ref(28,76))).toThrow("conflicting bin");
  });
  it("rejects overlapping, orphaned, unfinished, off-grid or cross-track notes",()=>{
    for(const input of [
      smf([[0,144,60,67,0,60,68,...end]]),
      smf([[0,128,60,0,...end]]),
      smf([[0,144,60,67,...end]]),
      smf([[0,144,60,67,1,60,0,...end]],480),
      smf([[0,144,60,67,1,60,0,...end],[0,144,61,67,1,61,0,...end]]),
    ])expect(()=>readFermataReferenceMidi(input)).toThrow();
  });
});
