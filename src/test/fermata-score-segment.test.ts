import { describe, it, expect, vi } from "vitest";
import * as midiEvents from "../lib/sw/decoded-midi-events";
import { createFermataHeader } from "../lib/sw/fermata-conditioning";
import { prepareFermataDiagnosticSegment, type FermataSegmentResult } from "../lib/sw/fermata-score-segment";

// Arithmetic and control-flow vectors only, not model-generated music.
const h=createFermataHeader({genre:"popular",ensemble:"solo",tempoBpm:120,keySignature:0,
  mode:"minor",numerator:4,denominator:4,programs:[0],drums:false});
if(!h.ok)throw new Error(h.reason);
const header=h.value;
const calibration=Array.from({length:16},(_,i)=>i*8+4);
const bar=(pitch=60,duration=96)=>["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>",
  `<PITCH_${pitch}>`,`<DURATION_${duration}>`,"<VELOCITY_9>"];
const many=(count:number)=>Array.from({length:count},()=>bar()).flat();
const prepare=(tokens:readonly string[])=>prepareFermataDiagnosticSegment(tokens,header,calibration);
const ready=(x:FermataSegmentResult)=>{
  if(x.status!=="ready")throw new Error(x.reason);
  return x;
};

describe("Fermata diagnostic score segment",()=>{
  it("serializes a complete natural 60-second EOS without appending tokens",()=>{
    const input=[...many(30),"<EOS>"];
    const x=ready(prepare(input));
    expect(x.boundary).toBe("eos");
    expect(x.consumedTokenCount).toBe(input.length);
    expect(x.remainingTokens).toEqual([]);
    expect(x.score.durationUs).toBe(60_000_000);
    expect(x.score.notes).toHaveLength(30);
    expect(Array.from(x.midi.slice(0,4))).toEqual([77,84,104,100]);
  });
  it("retains the real next BAR and the exact entire remaining suffix",()=>{
    const input=[...many(30),...bar(62),"<BAR>","<TRK_0>"];
    const x=ready(prepare(input));
    expect(x.boundary).toBe("bar");
    expect(x.consumedTokenCount).toBe(210);
    expect(x.remainingTokens).toEqual(input.slice(210));
    expect(x.score.notes).toHaveLength(30);
    expect(input[210]).toBe("<BAR>");
  });
  it("moves a cut rather than truncating a sustained note",()=>{
    const x=ready(prepare([...many(29),...bar(60,120),...bar(62),"<BAR>"]));
    expect(x.score.durationUs).toBe(62_000_000);
    expect(x.score.notes).toHaveLength(31);
    expect(x.score.notes[29]?.endUs).toBe(60_500_000);
  });
  it("distinguishes insufficient output from an insufficient natural ending",()=>{
    expect(prepare([...many(29),"<BAR>"]).status).toBe("needs-more");
    expect(prepare([...many(29),"<EOS>"]).status).toBe("rejected");
    expect(prepare([...many(29),...bar(60,120),"<BAR>"]).status).toBe("needs-more");
  });
  it("selects a bounded original BAR when a natural ending exceeds 120 seconds",()=>{
    const x=ready(prepare([...many(61),"<EOS>"]));
    expect(x.boundary).toBe("bar");
    expect(x.score.durationUs).toBe(60_000_000);
    expect(x.remainingTokens.at(-1)).toBe("<EOS>");
  });
  it("retains identical overlapping melodic notes through separate MIDI voices",()=>{
    const b=bar();
    const x=ready(prepare([...b,...b.slice(2),...many(29),"<EOS>"]));
    expect(x.boundary).toBe("eos");
    expect(x.score.notes).toHaveLength(31);
    expect(x.score.notes.slice(0,2).map(n=>n.channel)).toEqual([0,1]);
    expect(x.score.notes.slice(0,2).map(n=>[n.track,n.program,n.pitch,n.velocity,n.startUs,n.endUs]))
      .toEqual([[0,0,60,76,0,2_000_000],[0,0,60,76,0,2_000_000]]);
  });
  it("never reassigns overlapping identical percussion",()=>{
    const h=createFermataHeader({genre:"popular",ensemble:"band",tempoBpm:120,keySignature:0,
      mode:"minor",numerator:4,denominator:4,programs:[0],drums:true});
    if(!h.ok)throw Error(h.reason);
    const drum=["<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_24>","<VELOCITY_9>"];
    const result=prepareFermataDiagnosticSegment([...bar(),"<TRK_1>",...drum,...drum,...many(29),"<EOS>"],h.value,calibration);
    expect(result).toMatchObject({status:"rejected",reason:"Overlapping percussion cannot be reassigned"});
  });
  it("does not misclassify a broken MIDI serializer as an extendable candidate",()=>{
    const spy=vi.spyOn(midiEvents,"encodeDecodedMidiFile").mockImplementation(()=>{throw Error("serializer failure");});
    try{
      expect(()=>prepare([...many(30),"<EOS>"])).toThrow("serializer failure");
      expect(spy).toHaveBeenCalledTimes(1);
    }finally{spy.mockRestore();}
  });
  it("does not repair an invalid closed bar or a missing first BAR",()=>{
    expect(()=>prepare(["<BAR>","<TRK_0>","<BEAT_0>","<EOS>"])).toThrow();
    expect(()=>prepare(many(30).slice(1))).toThrow();
  });
  it("does not ask for an impossible extension after the 4096-token limit",()=>{
    const input=Array(4096-header.tokens.length).fill("<BAR>");
    expect(prepare(input)).toMatchObject({status:"rejected",remainingContext:0});
  });
  it("rejects malformed open receipts even after a valid 60s cut",()=>{
    const encode=vi.spyOn(midiEvents,"encodeDecodedMidiFile");
    try{
      for(const suffix of [
        ["<BAR>","<TRK_1>"],
        ["<BAR>","<TRK_0>","<BEAT_4>"],
        ["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_37>"],
        ["<BAR>","<TRK_0>","<TRK_0>"],
      ])expect(()=>prepare([...many(30),...suffix])).toThrow();
      expect(encode).not.toHaveBeenCalled();
    }finally{encode.mockRestore();}
    const suffix=["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_62>"];
    const result=ready(prepare([...many(30),...suffix]));
    expect(result.remainingTokens).toEqual(suffix);
    expect(result.score.notes).toHaveLength(30);
  });
  it("keeps silence and explicit velocity-calibration checks intact",()=>{
    expect(prepare([...bar(),...Array(29).fill("<BAR>"),"<EOS>"]).status).toBe("rejected");
    expect(()=>prepareFermataDiagnosticSegment([...many(30),"<EOS>"],header,Array(16).fill(1))).toThrow();
  });
});
