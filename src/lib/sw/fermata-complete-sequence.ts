/** Partition one complete real Fermata context without discarding a suffix.
 * Developer-only until velocity calibration and package admission are settled.
 * No inference reset, fake EOS, time stretching, duplicated notes or padding.
 */
import type {FermataHeader} from "./fermata-conditioning";
import {createFermataContextReceipt,assertFermataContextReceipt,projectFermataDiagnosticScore,type FermataContextReceipt,type FermataTimedNote} from "./fermata-compatible-timeline";
import {fermataMeterTicks} from "./fermata-atomic-notes";
import {validateDecodedMidiScore,MAX_EDGE_REST_US,MAX_INTERNAL_REST_US,MAX_FERMATA_SCORE_PARTS,type DecodedMidiScore} from "./decoded-midi-score";
import {encodeDecodedMidiFile} from "./decoded-midi-events";
import {allocateFermataMidiVoices,FermataMidiVoiceCapacityError} from "./fermata-midi-voices";
import type {RealScoreSource} from "./continuous-midi-scores";
import {assertFermataDecodeBudget,type FermataDecodeBudget} from "./fermata-generation-deadline";

/** Valid original output that cannot be rendered under the unchanged MIDI
 * contract. Only this explicit candidate failure permits a bounded retry. */
export class FermataUnrenderableCompositionError extends Error{
  constructor(message:string){super(message);this.name="FermataUnrenderableCompositionError";}
}

export type FermataScorePart=Readonly<{
  fromTick:number; throughTick:number; fromToken:number; throughToken:number;
  score:DecodedMidiScore;
}>;
export type FermataSequencePart=FermataScorePart&Readonly<{midi:Uint8Array}>;
export type FermataCompleteScores=Readonly<{
  parts:readonly FermataScorePart[]; rawTokens:readonly string[];
  durationTicks:number; noteCount:number; productionApproved:false;
}>;
export type FermataCompleteSequence=Omit<FermataCompleteScores,"parts">&Readonly<{
  parts:readonly FermataSequencePart[];
}>;

/** Find a complete partition, preferring the longest valid next segment.
 * Search only from the original start, backtracking on an impossible suffix.
 * Memoize dead suffixes. Retain only validated score parts while searching,
 * so abandoned branches never allocate MIDI buffers. The native score
 * consumer serializes the selected scores when it actually renders them.
 * Bounds follow the original 4096-token context.
 */
export function prepareFermataCompleteScores(
  tokens:readonly string[],header:FermataHeader,calibration:readonly number[],budget?:FermataDecodeBudget,
):FermataCompleteScores{
  assertFermataDecodeBudget(budget);
  return prepareFermataCompleteScoresFromReceipt(createFermataContextReceipt(tokens,header),calibration,budget);
}

/** The exact same partition algorithm, with no second parse of a validated
 * collector receipt. The receipt cannot be constructed by a decoder. */
export function prepareFermataCompleteScoresFromReceipt(
  receipt:FermataContextReceipt,calibration:readonly number[],budget?:FermataDecodeBudget,
):FermataCompleteScores{
  assertFermataDecodeBudget(budget);
  assertFermataContextReceipt(receipt);
  const {raw:tokens,timeline}=receipt;
  if(!timeline.ended||timeline.unfinishedTokens.length)
    throw Error("Fermata sequence requires original complete EOS");
  const atUs=(ticks:number)=>Math.round(ticks*60_000_000/(24*timeline.tempoBpm));
  if(atUs(timeline.durationTicks)<60_000_000)throw Error("Complete Fermata sequence is shorter than 60 seconds");
  // Validate calibration once, including empty or unrepresentable input.
  if(!Array.isArray(calibration)||calibration.length!==16||
    Array.from(calibration).some((v,i)=>!Number.isSafeInteger(v)||v<1||v>127||(i>0&&v<=calibration[i-1]!)))
    throw Error("Invalid Fermata velocity calibration");
  const frozen=Object.freeze([...calibration]);
  if(!timeline.notes.length)
    throw new FermataUnrenderableCompositionError("No complete Fermata partition: no closed notes");
  // Every legal cut is outside active notes, so an overlapping identical
  // percussion key anywhere in the original context cannot be repaired by
  // partitioning. Reject once, before costly repeated score projection.
  // Channel 9 and original durations are never altered.
  const activeDrums=new Map<number,number>();
  let soundingUntil=0,excessiveGap=false;
  for(const n of timeline.notes){
    assertFermataDecodeBudget(budget);
    // An internal gap longer than the existing score limit cannot be
    // fixed by a legal cut: two allowed edge rests sum to only 4 seconds.
    // Keep a one-microsecond margin for relative-tick rounding.
    if(atUs(n.startTick)-atUs(soundingUntil)>MAX_INTERNAL_REST_US+1)
      excessiveGap=true;
    soundingUntil=Math.max(soundingUntil,n.endTick);
    if(n.channel!==9)continue;
    if((activeDrums.get(n.pitch)??-1)>n.startTick)
      throw new FermataUnrenderableCompositionError("No complete 60–120 second Fermata partition: overlapping percussion");
    activeDrums.set(n.pitch,n.endTick);
  }
  if(excessiveGap)throw new FermataUnrenderableCompositionError("No complete Fermata partition: excessive original silent gap");
  const starts=tokens.flatMap((t,i)=>t==="<BAR>"?[i]:[]);
  const boundaries=[0,...timeline.barEndTicks.slice(0,-1),timeline.durationTicks];
  const tokenOffsets=[...starts,tokens.length];
  // A cut is legal only if no note is still active at that tick. Keep
  // note indices alongside the boundary, including multiple equal onsets.
  const safe:boolean[]=[],indices:number[]=[],ends:number[]=[];
  let noteIndex=0,latestEnd=0;
  for(const tick of boundaries){
    assertFermataDecodeBudget(budget);
    while(noteIndex<timeline.notes.length&&timeline.notes[noteIndex]!.startTick<tick){
      latestEnd=Math.max(latestEnd,timeline.notes[noteIndex++]!.endTick);
    }
    safe.push(latestEnd<=tick);indices.push(noteIndex);ends.push(latestEnd);
  }
  const last=boundaries.length-1;
  // Exact inherited meter and first strictly later change at each boundary.
  // Candidate branches then visit only the changes that belong to that part.
  const inheritedMeters:string[]=[],nextMeterChange:number[]=[];
  let meterIndex=0,inherited=timeline.initialMeter;
  for(const tick of boundaries){
    assertFermataDecodeBudget(budget);
    while(meterIndex<timeline.meterChanges.length&&timeline.meterChanges[meterIndex]!.atTick<=tick){
      assertFermataDecodeBudget(budget);
      inherited=timeline.meterChanges[meterIndex++]!.meter;
    }
    inheritedMeters.push(inherited);nextMeterChange.push(meterIndex);
  }
  // Normally prefer the longest feasible part; cold Play may prioritize
  // the shortest feasible opening to reduce work before genuine PCM.
  // In either mode, follow only the path
  // reached from tick zero. An explicit stack avoids recursion depth and
  // stores only scores for the current candidate path.
  // Duration-legal endpoints are monotone as the start advances.
  // Compute each once with a linear scan, rather than binary searching
  // the same boundaries in both the suffix pass and backtracking.
  const farthest:number[]=[];
  let far=0;
  for(let i=0;i<=last;i++){
    assertFermataDecodeBudget(budget);
    far=Math.max(far,i);
    while(far<last&&atUs(boundaries[far+1]!-boundaries[i]!)<=120_000_000){
      assertFermataDecodeBudget(budget);
      far++;
    }
    farthest.push(far);
  }
  const furthest=(i:number)=>farthest[i]!;
  // Lower bound on the number of remaining parts, ignoring musical
  // constraints. Taking the farthest duration-legal bar is optimal for
  // this relaxed problem; a real partition cannot use fewer cuts.
  const minParts=Array<number>(last+1).fill(Infinity);
  minParts[last]=0;
  for(let i=last-1;i>=0;i--){
    assertFermataDecodeBudget(budget);
    const far=furthest(i);
    if(far>i)minParts[i]=1+minParts[far]!;
  }
  if(minParts[0]!>MAX_FERMATA_SCORE_PARTS)
    throw new FermataUnrenderableCompositionError("No complete Fermata partition within 64 score parts");
  // Failure depends on the remaining part allowance, not just the start.
  // A suffix rejected with a smaller allowance may succeed with more.
  const dead=new Map<number,number>();
  const parts:FermataScorePart[]=[];
  const shortOpening=budget?.preferShortOpening===true;
  const rootLimit=furthest(0);
  // At cold Play, try legal opening boundaries in ascending order. All
  // suffixes still use the existing complete longest-first backtracking.
  const rootStart=shortOpening?boundaries.findIndex((tick,i)=>i>0&&atUs(tick)>=60_000_000):rootLimit;
  const stack=[{i:0,j:rootStart}];
  let attempts=0;
  let complete=false;
  while(stack.length){
    assertFermataDecodeBudget(budget);
    const frame=stack[stack.length-1]!;
    const i=frame.i,j=frame.j;
    frame.j+=i===0&&shortOpening?1:-1;
    const remaining=MAX_FERMATA_SCORE_PARTS-parts.length;
    const start=boundaries[i]!;
    if(j<=i||(i===0&&j>rootLimit)||atUs(boundaries[j]!-start)<60_000_000){
      // All duration-legal alternatives at this start were exhausted. Its
      // independent suffix cannot be made playable by a different prefix.
      dead.set(i,Math.max(dead.get(i)??0,remaining));
      stack.pop();
      if(parts.length)parts.pop();
      continue;
    }
    if(!safe[j]||minParts[j]!>remaining-1||(dead.get(j)??-1)>=remaining-1||indices[j]===indices[i]||
      (j!==last&&atUs(timeline.durationTicks-boundaries[j]!)<60_000_000))continue;
    const end=boundaries[j]!;
    // Exact same relative-tick rounding and edge-rest limit as the score
    // validator. A safe start has no note carried in from its predecessor;
    // with at least one new note, the maximum end belongs to this part.
    // Reject impossible cuts before copying, projecting or encoding notes.
    if(atUs(timeline.notes[indices[i]!]!.startTick-start)>MAX_EDGE_REST_US||
       atUs(end-start)-atUs(ends[j]!-start)>MAX_EDGE_REST_US)continue;
    if(++attempts>8192)throw Error("Fermata sequence partition complexity limit");
    const notes: FermataTimedNote[]=timeline.notes.slice(indices[i],indices[j]).map(n=>
      Object.freeze({...n,startTick:n.startTick-start,endTick:n.endTick-start}));
    if(!notes.length)continue;
    const initialMeter=inheritedMeters[i]!;
    const ticksPerBar=fermataMeterTicks(initialMeter);
    if(ticksPerBar===undefined)throw Error("Invalid inherited Fermata meter");
    const meterChanges=[];
    for(let k=nextMeterChange[i]!;k<timeline.meterChanges.length;k++){
      const m=timeline.meterChanges[k]!;
      if(m.atTick>=end)break;
      assertFermataDecodeBudget(budget);
      meterChanges.push(Object.freeze({...m,bar:m.bar-i,atTick:m.atTick-start}));
    }
    const sub={...timeline,initialMeter,ticksPerBar,durationTicks:end-start,
      closedTicks:end-start,completeBars:j-i,
      barEndTicks:Object.freeze(boundaries.slice(i+1,j+1).map(t=>t-start)),
      meterChanges:Object.freeze(meterChanges),notes:Object.freeze(notes)};
    const checked=validateDecodedMidiScore(projectFermataDiagnosticScore(sub,frozen));
    assertFermataDecodeBudget(budget);
    if(!checked.ok)continue;
    let score:DecodedMidiScore;
    try{
      score=allocateFermataMidiVoices(checked.value).score;
    }catch(error){
      // Only known musical voice capacity can make another cut useful.
      // Unexpected programming failures still propagate.
      if(error instanceof FermataMidiVoiceCapacityError)continue;
      throw error;
    }
    assertFermataDecodeBudget(budget);
    parts.push(Object.freeze({fromTick:start,throughTick:end,
      fromToken:tokenOffsets[i]!,throughToken:tokenOffsets[j]!,score}));
    if(j===last){complete=true;break;}
    stack.push({i:j,j:furthest(j)});
  }
  assertFermataDecodeBudget(budget);
  if(!complete)throw new FermataUnrenderableCompositionError("No complete 60–120 second Fermata partition without lost notes or suffix");
  if(parts.reduce((n,p)=>n+p.score.notes.length,0)!==timeline.notes.length)
    throw Error("Fermata partition lost note records");
  return Object.freeze({parts:Object.freeze(parts),rawTokens:tokens,
    durationTicks:timeline.durationTicks,noteCount:timeline.notes.length,productionApproved:false});
}

/** Materialize MIDI only after the entire partition is selected. Do not
 * catch serialization errors as retryable musical failures. The diagnostic
 * file bridge still returns all MIDI bytes or nothing.
 */
export function prepareFermataCompleteSequence(
  tokens:readonly string[],header:FermataHeader,calibration:readonly number[],
):FermataCompleteSequence{
  return prepareFermataCompleteSequenceFromReceipt(createFermataContextReceipt(tokens,header),calibration);
}

/** Materialize a complete immutable original receipt without reparsing it.
 * Developer callers and the session share the same partition implementation.
 */
export function prepareFermataCompleteSequenceFromReceipt(
  receipt:FermataContextReceipt,calibration:readonly number[],budget?:FermataDecodeBudget,
):FermataCompleteSequence{
  const sequence=prepareFermataCompleteScoresFromReceipt(receipt,calibration,budget);
  const parts=sequence.parts.map(part=>{
    assertFermataDecodeBudget(budget);
    const midi=encodeDecodedMidiFile(part.score);
    assertFermataDecodeBudget(budget);
    return Object.freeze({...part,midi});
  });
  return Object.freeze({...sequence,parts:Object.freeze(parts)});
}

/** Feed the existing continuous-score contract once, in order. Diagnostic
 * source only; no registration, live activation, or native calls here.
 */
export function createFermataDiagnosticSequenceSource(sequence:FermataCompleteScores):RealScoreSource{
  let index=0;
  return {async next(signal){
    if(signal?.aborted)throw Error("Fermata sequence cancelled");
    if(index>=sequence.parts.length)return null;
    return sequence.parts[index++]!.score;
  }};
}
