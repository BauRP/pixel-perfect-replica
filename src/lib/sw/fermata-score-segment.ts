/** Prepare a real closed Fermata segment for the existing MIDI file bridge.
 * Diagnostic only until velocity calibration and the musical package pass
 * review. No invented EOS, discarded notes at a cut, or silent padding.
 */
import type { FermataHeader } from "./fermata-conditioning";
import { decodeFermataCompatibleTimeline, projectFermataDiagnosticScore } from "./fermata-compatible-timeline";
import { validateDecodedMidiScore, type DecodedMidiScore } from "./decoded-midi-score";
import { encodeDecodedMidiFile } from "./decoded-midi-events";
import { allocateFermataMidiVoices, FermataMidiVoiceCapacityError, FermataPercussionOverlapError } from "./fermata-midi-voices";

export type FermataSegmentResult =
  | Readonly<{status:"ready"; boundary:"bar"|"eos"; score:DecodedMidiScore;
      midi:Uint8Array; consumedTokenCount:number; remainingTokens:readonly string[]}>
  | Readonly<{status:"needs-more"|"rejected"; reason:string; remainingContext:number}>;

/** The input is the complete untouched output from one original context.
 * Remaining tokens are a receipt, not an instruction to reset model context.
 * A BAR boundary belongs to the next segment; only an actual EOS is consumed.
 */
export function prepareFermataDiagnosticSegment(
  tokens:readonly string[], header:Readonly<FermataHeader>, velocityCalibration:readonly number[],
):FermataSegmentResult {
  const timeline=decodeFermataCompatibleTimeline(tokens,header);
  const remainingContext=4096-header.tokens.length-tokens.length;
  const atUs=(tick:number)=>Math.round(tick*60_000_000/(24*timeline.tempoBpm));
  const candidates:{boundary:"bar"|"eos";tick:number;index:number}[]=[];
  // Prefer a genuine natural ending in the supported duration range.
  if(timeline.ended)candidates.push({boundary:"eos",tick:timeline.durationTicks,index:tokens.length});
  let bar=0;
  for(let i=0;i<tokens.length;i++){
    if(tokens[i]!=="<BAR>")continue;
    if(bar>0)candidates.push({boundary:"bar",tick:timeline.barEndTicks[bar-1]!,index:i});
    bar++;
  }
  let reason="Not enough complete musical bars for a 60–120 second score";
  for(const candidate of candidates){
    const durationUs=atUs(candidate.tick);
    if(durationUs<60_000_000||durationUs>120_000_000)continue;
    const notes=timeline.notes.filter(n=>n.startTick<candidate.tick);
    // A cut must not shorten a sounding note or lose its note-off.
    if(notes.some(n=>n.endTick>candidate.tick)){
      reason="A sounding note crosses the proposed segment boundary";continue;
    }
    if(!notes.length){reason="No closed notes at segment boundary";continue;}
    const projected=projectFermataDiagnosticScore({...timeline,durationTicks:candidate.tick,notes},velocityCalibration);
    const checked=validateDecodedMidiScore(projected);
    if(!checked.ok){reason=checked.reason;continue;}
    let midi:Uint8Array,score:DecodedMidiScore;
    try{
      // Same exact original-grid voice allocation as the complete-context
      // decoder. Distinct transport channels preserve overlapping melodic
      // notes, without changing the instrument, pitch, velocity or timing.
      score=allocateFermataMidiVoices(checked.value).score;
      midi=encodeDecodedMidiFile(score);
    }catch(error){
      if(!(error instanceof FermataMidiVoiceCapacityError||error instanceof FermataPercussionOverlapError))throw error;
      reason=error.message;continue;
    }
    return Object.freeze({status:"ready",boundary:candidate.boundary,score,midi,
      consumedTokenCount:candidate.index,remainingTokens:Object.freeze(tokens.slice(candidate.index))});
  }
  // A full window, real EOS or already-overlong closed prefix cannot be
  // fixed by appending more tokens within this same context.
  const canExtend=!timeline.ended&&remainingContext>0&&atUs(timeline.closedTicks)<120_000_000;
  return Object.freeze({status:canExtend?"needs-more":"rejected",reason,remainingContext});
}
