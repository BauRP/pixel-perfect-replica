/** Prepared MIDI handoff for Fermata only. Cache only immutable snapshots
 * minted by the existing score validator, never arbitrary caller bytes.
 * Weak keys do not retain discarded batches. A render consumes the exact
 * prepared string once; direct/legacy callers retain full serialization.
 * This neither approves a music package nor authorizes native playback.
 */
import {validateDecodedMidiScore,type DecodedMidiScore,type ScoreCheck} from "./decoded-midi-score";
import {encodeDecodedMidiFile} from "./decoded-midi-events";

const prepared=new WeakMap<DecodedMidiScore,string>();
const MAX_NATIVE_MIDI_BYTES=1_000_000;
function encodeForNative(score:unknown):string{
  const midi=encodeDecodedMidiFile(score);
  if(midi.length>MAX_NATIVE_MIDI_BYTES)throw Error("MIDI exceeds native file limit");
  let binary="";
  for(let i=0;i<midi.length;i+=8192)
    binary+=String.fromCharCode(...midi.subarray(i,i+8192));
  return btoa(binary);
}

/** Validate and serialize every batch member before returning any of them.
 * The native renderer still validates actual MIDI independently. */
export function prepareFermataMidiForRender(input:unknown):ScoreCheck{
  const checked=validateDecodedMidiScore(input);
  if(!checked.ok)return checked;
  try{prepared.set(checked.value,encodeForNative(checked.value));}
  catch(error){throw Error("Невоспроизводимая партитура Fermata: "+(error instanceof Error?error.message:String(error)));}
  return checked;
}

/** The original score identity is required: copied/modified/foreign inputs
 * must pass the complete existing serializer rather than borrowing bytes. */
export function consumePreparedFermataMidi(score:unknown):string{
  if(score&&typeof score==="object"){
    const key=score as DecodedMidiScore;
    const encoded=prepared.get(key);
    if(encoded!==undefined){
      prepared.delete(key);
      return encoded;
    }
  }
  return encodeForNative(score);
}
