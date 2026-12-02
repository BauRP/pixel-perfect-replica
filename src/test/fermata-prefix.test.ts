import {describe,it,expect} from "vitest";
import {createFermataHeader} from "../lib/sw/fermata-conditioning";
import {prepareFermataPrefix} from "../lib/sw/fermata-prefix";
const result=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:96,keySignature:0,
  mode:"major",numerator:4,denominator:4,programs:[0],drums:false});
if(!result.ok)throw Error(result.reason);
const header=result.value;
describe("exact within-window continuation",()=>{
  it("retains even an incomplete final note without adding any special task token",()=>{
    const prefix=["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>"];
    const prepared=prepareFermataPrefix(header,prefix,512);
    expect(prepared).toEqual(prefix);
    prefix[1]="<TRK_1>";
    expect(prepared[1]).toBe("<TRK_0>");
  });
  it("rejects broken closed note records before spending another inference pass",()=>{
    const valid=["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_24>","<VELOCITY_9>","<BAR>","<TRK_0>"];
    expect(prepareFermataPrefix(header,valid,512)).toEqual(valid);
    const broken=["<BAR>","<TRK_0>","<BEAT_0>","<BAR>","<TRK_0>"];
    expect(()=>prepareFermataPrefix(header,broken,512)).toThrow("Incomplete original Fermata note");
  });
  it("rejects EOS, invalid syntax and context overflow",()=>{
    expect(()=>prepareFermataPrefix(header,["<BAR>","<EOS>"],1)).toThrow();
    expect(()=>prepareFermataPrefix(header,["<BAR>","<BPE_0>"],1)).toThrow();
    expect(()=>prepareFermataPrefix(header,["<BAR>"],4096)).toThrow();
    expect(()=>prepareFermataPrefix(header,[],0)).toThrow();
    expect(prepareFermataPrefix(header,[],4096-header.tokens.length)).toEqual([]);
  });
});

describe("early rejection of irreparable original continuations",()=>{
  it("allows every genuinely incomplete prefix of a valid note",()=>{
    const note=["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_12>","<PITCH_60>","<DURATION_24>","<VELOCITY_9>"];
    for(let i=1;i<=note.length;i++)expect(prepareFermataPrefix(header,note.slice(0,i),32)).toEqual(note.slice(0,i));
  });
  it("rejects wrong instrument slots, repeated tracks, invalid positions and wrong fields before inference",()=>{
    for(const body of [
      ["<BAR>","<TRK_1>"],
      ["<BAR>","<TRK_0>","<TRK_0>"],
      ["<BAR>","<TRK_0>","<BEAT_4>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<PITCH_60>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_37>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_128>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_0>"],
      ["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_24>","<METER_3/4>"],
    ])expect(()=>prepareFermataPrefix(header,body,32)).toThrow();
  });
  it("preserves the inherited real meter and checks a new actual change",()=>{
    const start=["<BAR>","<METER_3/4>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_72>","<VELOCITY_9>","<BAR>"];
    expect(()=>prepareFermataPrefix(header,[...start,"<TRK_0>","<BEAT_3>"],32)).toThrow("outside declared bar");
    const next=[...start,"<METER_4/4>","<TRK_0>","<BEAT_3>","<SUBPOS_12>"];
    expect(prepareFermataPrefix(header,next,32)).toEqual(next);
  });
  it("checks closed plan slots even if the final open bar is empty",()=>{
    expect(()=>prepareFermataPrefix(header,["<BAR>","<TRK_1>","<BAR>"],32)).toThrow("Undeclared Fermata track slot");
  });
});

it("checks the actual 2/4 meter before spending another inference pass",()=>{
  const open=["<BAR>","<METER_2/4>","<TRK_0>","<BEAT_1>","<SUBPOS_23>"];
  expect(prepareFermataPrefix(header,open,32)).toEqual(open);
  expect(()=>prepareFermataPrefix(header,["<BAR>","<METER_2/4>","<TRK_0>","<BEAT_2>"],32)).toThrow("outside declared bar");
});
