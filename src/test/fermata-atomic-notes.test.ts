import {describe,it,expect} from "vitest";
import {decodeFermataAtomicNotes} from "../lib/sw/fermata-atomic-notes";
describe("original Fermata note records from observed inference grammar",()=>{
  it("preserves raw melodic and drum notes, simultaneous positions and unfinished suffix",()=>{
    const tokens=["<BAR>","<TRK_2>","<BEAT_0>","<SUBPOS_0>","<PITCH_36>","<DURATION_12>","<VELOCITY_11>",
      "<TRK_3>","<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_37>","<DURATION_24>","<VELOCITY_9>",
      "<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
      "<BAR>","<TRK_2>","<BEAT_0>","<SUBPOS_12>","<PITCH_35>"];
    const x=decodeFermataAtomicNotes(tokens);
    expect(x.completeBars).toBe(1);expect(x.ended).toBe(false);
    expect(x.notes).toEqual([
      {bar:0,track:2,beat:0,subposition:0,pitch:36,kind:"melodic",duration:12,velocityBin:11,correctedDrumKey:null},
      {bar:0,track:3,beat:0,subposition:0,pitch:37,kind:"drum",duration:24,velocityBin:9,correctedDrumKey:36},
      {bar:0,track:3,beat:0,subposition:0,pitch:43,kind:"drum",duration:12,velocityBin:9,correctedDrumKey:42},
    ]);
    expect(x.unfinishedTokens).toEqual(tokens.slice(tokens.lastIndexOf("<BAR>")));
  });
  it("does not silently repair incomplete notes or unsupported syntax in closed bars",()=>{
    for(const tail of [
      ["<TRK_0>","<BEAT_0>","<EOS>"],
      ["<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_128>","<DURATION_12>","<VELOCITY_9>","<EOS>"],
      ["<TRK_0>","<TEMPO_120>","<EOS>"],
    ])expect(()=>decodeFermataAtomicNotes(["<BAR>",...tail])).toThrow();
  });
  it("preserves long notes without shortening them at a bar boundary",()=>{
    const x=decodeFermataAtomicNotes(["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_62>","<DURATION_192>","<VELOCITY_9>","<EOS>"]);
    expect(x.notes[0]?.duration).toBe(192);expect(x.ended).toBe(true);
  });
});
