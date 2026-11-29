import {describe,it,expect} from "vitest";
import {splitFermataAtomicBars} from "../lib/sw/fermata-atomic-bars";
describe("original atomic bar boundary stage",()=>{
  it("preserves every body token and track marker in order",()=>{
    const source=["<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_24>","<VELOCITY_10>","<BAR>","<TRK_1>","<DRUM_NOTE_36>","<EOS>"];
    const parsed=splitFermataAtomicBars(source);
    expect(parsed.ended).toBe(true);
    expect(parsed.openBar).toBeNull();
    expect(parsed.closedBars.flatMap(b=>b.tokens)).toEqual(source.slice(0,-1));
    expect(parsed.closedBars.map(b=>b.trackMarkers)).toEqual([[0],[1]]);
    source[1]="<TRK_9>";
    expect(parsed.closedBars[0]?.trackMarkers).toEqual([0]);
  });
  it("retains an unfinished bar separately",()=>{
    const parsed=splitFermataAtomicBars(["<BAR>","<TRK_0>","<BAR>","<PITCH_60>"]);
    expect(parsed.ended).toBe(false);
    expect(parsed.closedBars).toHaveLength(1);
    expect(parsed.openBar?.tokens).toEqual(["<BAR>","<PITCH_60>"]);
  });
  it("rejects BPE, task markers and data after EOS",()=>{
    for(const bad of ["<BPE_0>","<MASK>","<CONTINUE>","<SUBPOS_24>","<TRK_24>","<PAD>"])
      expect(()=>splitFermataAtomicBars(["<BAR>",bad])).toThrow();
    expect(()=>splitFermataAtomicBars(["<BAR>","<EOS>","<BAR>"])).toThrow();
    expect(()=>splitFermataAtomicBars(["<TRK_0>"])).toThrow();
  });
});
