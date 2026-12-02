import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline} from "../lib/sw/fermata-compatible-timeline";
import {prepareFermataDiagnosticSegment} from "../lib/sw/fermata-score-segment";
import {fermataRun39} from "./fixtures/fermata-run39";
import {validateDecodedMidiScore} from "../lib/sw/decoded-midi-score";
import {createCompatibleFermataSessionDecoder} from "../lib/sw/fermata-session-decoder";
import {splitFermataAtomicBars} from "../lib/sw/fermata-atomic-bars";
import {decodeFermataAtomicNotes} from "../lib/sw/fermata-atomic-notes";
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
    expect(Array.from(score.midi.slice(12,14))).toEqual([0,24]);
    expect(score.score.fermataTiming).toEqual({tempoBpm:60,ticksPerQuarter:24,
      keySignature:{fifths:0,mode:"major"},
      meters:[{tick:0,numerator:3,denominator:4},{tick:2160,numerator:4,denominator:4}]});
    // Parse the actual SMF stream and independently verify tempo, meter and
    // count of note on/off records (no invented/deleted musical events).
    const midi=score.midi;let i=22,tick=0,on=0,off=0;
    const timing:number[][]=[];
    const readVlq=()=>{let v=0,b:number;do{b=midi[i++]!;v=(v<<7)|(b&127);}while(b&128);return v;};
    while(i<midi.length){
      tick+=readVlq();const status=midi[i++]!;
      if(status===255){
        const type=midi[i++]!,len=readVlq();
        if(type===0x51||type===0x58||type===0x59)timing.push([tick,type,...midi.slice(i,i+len)]);
        i+=len;
      }else if((status&240)===0xc0)i++;
      else if((status&240)===0x90||(status&240)===0x80){
        if((status&240)===0x90)on++;else off++;i+=2;
      }else throw Error("Unexpected MIDI event");
    }
    expect(timing).toEqual([[0,0x51,15,66,64],[0,0x59,0,0],[0,0x58,3,2,24,8],[2160,0x58,4,2,24,8]]);
    expect([on,off,tick]).toEqual([570,570,2736]);
    expect(validateDecodedMidiScore({...score.score,fermataTiming:{...score.score.fermataTiming!,meters:[{tick:0,numerator:3,denominator:4},{tick:1,numerator:4,denominator:4}]}}).ok).toBe(false);
  });
  it("implements the real session decoder contract without allowing diagnostic playback",async()=>{
    const decoder=createCompatibleFermataSessionDecoder(calibration);
    expect(decoder.diagnosticOnly).toBe(true);
    const raw=fermataRun39.tokens;
    const result=await decoder.decode(raw,header,splitFermataAtomicBars(raw),decodeFermataAtomicNotes(raw));
    expect(validateDecodedMidiScore(result)).toMatchObject({ok:true,value:{durationUs:114_000_000}});
    const prefix=raw.slice(0,2485+1);
    await expect(decoder.decode(prefix,header,splitFermataAtomicBars(prefix),decodeFermataAtomicNotes(prefix))).rejects.toThrow("retained continuation receipt");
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
