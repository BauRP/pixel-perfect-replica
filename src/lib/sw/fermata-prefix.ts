/**
 * Continue the exact generated prefix inside the original 4096-token window.
 * This is ordinary autoregressive extension, NOT the author's separate
 * CONTINUE instruction format, which is still unverified.
 */
import type {FermataHeader} from "./fermata-conditioning";
import {decodeFermataAtomicNotes} from "./fermata-atomic-notes";
export function prepareFermataPrefix(header:Readonly<FermataHeader>,
    previous:readonly string[],maxNewTokens:number):readonly string[]{
  if(!Number.isSafeInteger(maxNewTokens)||maxNewTokens<1||
     header.tokens.length<8||header.tokens.length>32||
     header.tokens[0]!=="<BOS>"||header.tokens[header.tokens.length-1]!=="<PLAN_END>"||
     header.tokens.length+previous.length+maxNewTokens>4096)
    throw new Error("Fermata context exceeds original limit");
  if(previous.length){
    const parsed=decodeFermataAtomicNotes(previous);
    if(parsed.ended)throw new Error("Cannot extend a completed Fermata sequence");
  }
  return Object.freeze([...previous]);
}
