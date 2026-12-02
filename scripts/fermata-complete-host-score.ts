/** Developer-only complete real score projection, not a production decoder.
 * Separate melodic channels keep equal-pitch overlaps without dropping notes.
 * This is a diagnostic acoustic experiment, not confirmed author semantics.
 */
import type {FermataHeader} from "../src/lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline,projectFermataDiagnosticScore} from "../src/lib/sw/fermata-compatible-timeline";
import {validateHostDiagnosticMidiScore} from "../src/lib/sw/decoded-midi-score";
import {allocateFermataMidiVoices} from "../src/lib/sw/fermata-midi-voices";
import {encodeHostDiagnosticMidiFile} from "../src/lib/sw/decoded-midi-events";

export function prepareCompleteHostDiagnostic(tokens:readonly string[],header:FermataHeader,calibration:readonly number[]){
  const timeline=decodeFermataCompatibleTimeline(tokens,header);
  if(!timeline.ended||timeline.unfinishedTokens.length)throw Error("Host diagnostic requires a natural complete EOS");
  const raw=projectFermataDiagnosticScore(timeline,calibration);
  const checked=validateHostDiagnosticMidiScore(raw);
  if(!checked.ok)throw Error(checked.reason);
  const {score,reassignedNotes:reassigned}=allocateFermataMidiVoices(checked.value);
  return Object.freeze({score,midi:encodeHostDiagnosticMidiFile(score),reassignedNotes:reassigned,sourceNotes:raw.notes.length,productionApproved:false as const});
}
