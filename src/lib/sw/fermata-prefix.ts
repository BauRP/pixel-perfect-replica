/**
 * Continue the exact generated prefix inside the original 4096-token window.
 * This is ordinary autoregressive extension, NOT the author's separate
 * CONTINUE instruction format, which is still unverified.
 */
import type {FermataHeader} from "./fermata-conditioning";
import {fermataMeterTicks,validateFermataOpenBar} from "./fermata-atomic-notes";
import {decodeFermataCompatibleTimeline} from "./fermata-compatible-timeline";
export function prepareFermataPrefix(header:Readonly<FermataHeader>,
    previous:readonly string[],maxNewTokens:number):readonly string[]{
  if(!Number.isSafeInteger(maxNewTokens)||maxNewTokens<1||
     header.tokens.length<8||header.tokens.length>32||
     header.tokens[0]!=="<BOS>"||header.tokens[header.tokens.length-1]!=="<PLAN_END>"||
     header.tokens.length+previous.length+maxNewTokens>4096)
    throw new Error("Fermata context exceeds original limit");
  if(previous.length){
    // Check the closed bars against their actual instrument plan/timing,
    // then validate the present fields of the final incomplete bar.
    // Never ask MNN to continue an already irreparable original prefix.
    const timeline=decodeFermataCompatibleTimeline(previous,header);
    if(timeline.ended)throw new Error("Cannot extend a completed Fermata sequence");
    const meter=fermataMeterTicks(timeline.meterChanges.at(-1)?.meter??timeline.initialMeter);
    if(meter===undefined)throw Error("Unsupported Fermata continuation meter");
    validateFermataOpenBar(timeline.unfinishedTokens,{meterTicks:meter,
      melodicSlots:header.programs.length,drums:header.drums});
  }
  return Object.freeze([...previous]);
}
