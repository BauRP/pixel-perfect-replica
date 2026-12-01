import { describe, it, expect } from "vitest";
import { createFermataHeader, type FermataHeader } from "../lib/sw/fermata-conditioning";
import { decodeFermataCompatibleTimeline, projectFermataDiagnosticScore } from "../lib/sw/fermata-compatible-timeline";
import { validateDecodedMidiScore } from "../lib/sw/decoded-midi-score";
import { encodeDecodedMidiFile } from "../lib/sw/decoded-midi-events";

// Actual output from our CI #36 convert job 142799203008, token indices
// 151..401 inclusive. The full stream starts without BAR; it must still be
// rejected by a live decoder. This explicitly isolated complete bar is a
// diagnostic fixture, not a repaired full generation or third-party sample.
const realBar = [
  "<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_12>","<PITCH_57>","<DURATION_12>","<VELOCITY_9>","<BEAT_0>","<SUBPOS_12>","<PITCH_62>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_0>","<SUBPOS_12>","<PITCH_67>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_0>","<PITCH_57>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_0>","<PITCH_62>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_0>","<PITCH_67>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_12>","<PITCH_57>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_12>","<PITCH_62>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_12>","<PITCH_67>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_0>","<PITCH_57>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_0>","<PITCH_62>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_0>","<PITCH_67>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_12>","<PITCH_57>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_12>","<PITCH_62>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_12>","<PITCH_67>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_0>","<PITCH_57>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_0>","<PITCH_62>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_0>","<PITCH_67>",
  "<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_12>","<PITCH_60>","<DURATION_36>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_12>","<PITCH_65>",
  "<DURATION_36>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_12>","<PITCH_69>","<DURATION_36>","<VELOCITY_9>","<TRK_1>","<BEAT_0>","<SUBPOS_12>",
  "<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_0>","<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_12>",
  "<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_0>","<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_12>",
  "<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_0>","<PITCH_45>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_12>",
  "<PITCH_41>","<DURATION_36>","<VELOCITY_9>","<TRK_2>","<BEAT_0>","<SUBPOS_12>","<PITCH_45>","<DURATION_12>","<VELOCITY_11>","<BEAT_1>",
  "<SUBPOS_0>","<PITCH_45>","<DURATION_12>","<VELOCITY_11>","<BEAT_1>","<SUBPOS_12>","<PITCH_46>","<DURATION_12>","<VELOCITY_11>","<BEAT_2>",
  "<SUBPOS_0>","<PITCH_47>","<DURATION_12>","<VELOCITY_11>","<BEAT_2>","<SUBPOS_12>","<PITCH_48>","<DURATION_12>","<VELOCITY_11>","<BEAT_3>",
  "<SUBPOS_0>","<PITCH_50>","<DURATION_12>","<VELOCITY_11>","<BEAT_3>","<SUBPOS_12>","<PITCH_51>","<DURATION_36>","<VELOCITY_11>","<TRK_3>",
  "<BEAT_0>","<SUBPOS_12>","<DRUM_NOTE_37>","<DURATION_12>","<VELOCITY_9>","<BEAT_0>","<SUBPOS_12>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_1>","<SUBPOS_0>","<DRUM_NOTE_39>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_1>","<SUBPOS_12>","<DRUM_NOTE_37>","<DURATION_12>","<VELOCITY_9>","<BEAT_1>","<SUBPOS_12>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_2>","<SUBPOS_0>","<DRUM_NOTE_37>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_2>","<SUBPOS_12>","<DRUM_NOTE_37>","<DURATION_12>","<VELOCITY_9>","<BEAT_2>","<SUBPOS_12>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_3>","<SUBPOS_0>","<DRUM_NOTE_39>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_0>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BEAT_3>","<SUBPOS_12>","<DRUM_NOTE_37>","<DURATION_12>","<VELOCITY_9>","<BEAT_3>","<SUBPOS_12>","<DRUM_NOTE_43>","<DURATION_12>","<VELOCITY_9>",
  "<BAR>"
];
const header = (overrides: Partial<Parameters<typeof createFermataHeader>[0]> = {}): FermataHeader => {
  const result = createFermataHeader({genre:"popular",ensemble:"band",tempoBpm:130,keySignature:0,
    mode:"minor",numerator:4,denominator:4,programs:[30,29,33],drums:true,...overrides});
  if (!result.ok) throw new Error(result.reason);
  return result.value;
};
const note = (beat:number,sub:number,pitch:number,duration:number,bin:number,drum=false) =>
  [`<BEAT_${beat}>`,`<SUBPOS_${sub}>`,`<${drum?"DRUM_NOTE":"PITCH"}_${pitch}>`,`<DURATION_${duration}>`,`<VELOCITY_${bin}>`];
// Artificial calibration solely to test arithmetic; not an approved codec map.
const calibration = Array.from({length:16},(_,i)=>i*8+4);

describe("independent Fermata compatible timeline",()=>{
  it("preserves all 49 actual records, plan slots, polyphony and drum correction",()=>{
    const x=decodeFermataCompatibleTimeline(realBar,header());
    expect(x.notes).toHaveLength(49);
    expect(x.notes.filter(n=>n.channel===9)).toHaveLength(14);
    expect(x.notes.filter(n=>n.track===0)).toHaveLength(21);
    expect(x.notes.filter(n=>n.track===1)).toHaveLength(7);
    expect(x.notes.filter(n=>n.track===2)).toHaveLength(7);
    expect(x.notes[0]).toEqual({track:0,channel:0,program:30,pitch:57,startTick:12,endTick:24,velocityBin:9});
    expect(x.notes.find(n=>n.track===1)?.program).toBe(29);
    expect(x.notes.find(n=>n.track===2)?.program).toBe(33);
    expect(x.notes.find(n=>n.channel===9)?.pitch).toBe(36);
    expect(x.closedTicks).toBe(96);
    expect(x.durationTicks).toBe(120); // real sustaining notes cross the BAR
    expect(x.ended).toBe(false);
    expect(x.unfinishedTokens).toEqual(["<BAR>"]);
    expect(Object.isFrozen(x.notes)).toBe(true);
    const score=projectFermataDiagnosticScore(x,calibration);
    expect(score.durationUs).toBe(2307692);
    expect(score.notes[0]?.startUs).toBe(230769);
    expect(score.notes).toHaveLength(49);
    expect(validateDecodedMidiScore(score).ok).toBe(false); // not 60 seconds
  });
  it("rejects a missing first BAR instead of repairing the model output",()=>{
    expect(()=>decodeFermataCompatibleTimeline(realBar.slice(1),header())).toThrow();
  });
  it("rejects undeclared slots, wrong event type, and out-of-bar beats",()=>{
    for(const body of [
      ["<BAR>","<TRK_4>","<EOS>"],
      ["<BAR>","<TRK_0>",...note(0,0,37,12,9,true),"<EOS>"],
      ["<BAR>","<TRK_3>",...note(0,0,60,12,9),"<EOS>"],
      ["<BAR>","<TRK_0>",...note(4,0,60,12,9),"<EOS>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<EOS>"],
    ])expect(()=>decodeFermataCompatibleTimeline(body,header())).toThrow();
  });
  it("rejects plan tampering and unverified meter rather than treating 6/8 as 6/4",()=>{
    expect(()=>decodeFermataCompatibleTimeline(realBar,{...header(),programs:[29,30,33]})).toThrow();
    expect(()=>decodeFermataCompatibleTimeline(realBar,header({numerator:6,denominator:8}))).toThrow();
  });
  it("requires explicit valid calibration; keeps 16th melodic voice out of percussion channel",()=>{
    const x=decodeFermataCompatibleTimeline(realBar,header());
    expect(()=>projectFermataDiagnosticScore(x,Array(16).fill(40))).toThrow();
    expect(()=>projectFermataDiagnosticScore(x,calibration.slice(1))).toThrow();
    const programs=Array.from({length:15},(_,i)=>i);
    const y=decodeFermataCompatibleTimeline(["<BAR>","<TRK_14>",...note(0,0,60,12,9),
      "<TRK_15>",...note(0,0,37,12,9,true),"<EOS>"],header({programs}));
    expect(y.notes.map(n=>n.channel)).toEqual([15,9]);
  });
  it("connects a synthetic arithmetic vector to existing score validation and MIDI serialization",()=>{
    // Unit test only; not model output or a production composition.
    const body=Array.from({length:30},()=>["<BAR>","<TRK_0>",...note(0,0,60,96,9)]).flat();
    const x=decodeFermataCompatibleTimeline([...body,"<EOS>"],header({tempoBpm:120,programs:[0],drums:false}));
    expect(x.ended).toBe(true);
    const score=projectFermataDiagnosticScore(x,calibration);
    expect(score.durationUs).toBe(60_000_000);
    expect(score.notes).toHaveLength(30);
    expect(validateDecodedMidiScore(score).ok).toBe(true);
    expect(Array.from(encodeDecodedMidiFile(score).slice(0,4))).toEqual([77,84,104,100]);
  });
});
