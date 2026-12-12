/** Prepared MIDI handoff for Fermata only. Cache only immutable snapshots
 * minted by the existing score validator, never arbitrary caller bytes.
 * Weak keys do not retain discarded batches. A render consumes the exact
 * prepared string once; direct/legacy callers retain full serialization.
 * This neither approves a music package nor authorizes native playback.
 */
import {validateDecodedMidiScore,forkValidatedDecodedMidiScore,type DecodedMidiScore,type ScoreCheck} from "./decoded-midi-score";
import type {FermataPerformanceExpression} from "./fermata-performance-expression";
import {encodeDecodedMidiFile,type PreparedMidiSchedule} from "./decoded-midi-events";

const prepared=new WeakMap<DecodedMidiScore,{encoded:string;schedule:PreparedMidiSchedule|undefined}>();
const expressions=new WeakMap<DecodedMidiScore,FermataPerformanceExpression>();
const MAX_NATIVE_MIDI_BYTES=1_000_000;
function encodeForNative(score:unknown,onScheduled?:(schedule:PreparedMidiSchedule)=>void,expression?:FermataPerformanceExpression):string{
  const midi=expression?encodeDecodedMidiFile(score,onScheduled,expression):encodeDecodedMidiFile(score,onScheduled);
  if(midi.length>MAX_NATIVE_MIDI_BYTES)throw Error("MIDI exceeds native file limit");
  let binary="";
  for(let i=0;i<midi.length;i+=8192)
    binary+=String.fromCharCode(...midi.subarray(i,i+8192));
  return btoa(binary);
}

/** Validate and serialize every batch member before returning any of them.
 * The native renderer still validates actual MIDI independently. */
export function prepareFermataMidiForRender(input:unknown,expression?:FermataPerformanceExpression):ScoreCheck{
  const fork=forkValidatedDecodedMidiScore(input);
  const checked:ScoreCheck=fork?{ok:true,value:fork}:validateDecodedMidiScore(input);
  if(!checked.ok)return checked;
  try{
    let schedule:PreparedMidiSchedule|undefined;
    const encoded=encodeForNative(checked.value,value=>{schedule=value;},expression);
    prepared.set(checked.value,{encoded,schedule});
    if(expression)expressions.set(checked.value,Object.freeze({...expression}));
  }
  catch(error){throw Error("Невоспроизводимая партитура Fermata: "+(error instanceof Error?error.message:String(error)));}
  return checked;
}

/** Read only the immutable schedule belonging to this exact prepared score.
 * The native MIDI consumption below removes the combined entry as before. */
export function readPreparedFermataSchedule(score:unknown):PreparedMidiSchedule|undefined{
  return score&&typeof score==="object"?prepared.get(score as DecodedMidiScore)?.schedule:undefined;
}

/** The original score identity is required: copied/modified/foreign inputs
 * must pass the complete existing serializer rather than borrowing bytes. */
export function consumePreparedFermataMidi(score:unknown):string{
  if(score&&typeof score==="object"){
    const key=score as DecodedMidiScore;
    const entry=prepared.get(key);
    if(entry!==undefined){
      prepared.delete(key);
      return entry.encoded;
    }
  }
  const expression=score&&typeof score==="object"?expressions.get(score as DecodedMidiScore):undefined;
  if(expression)return encodeForNative(score,undefined,expression);
  return encodeForNative(score);
}
