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
