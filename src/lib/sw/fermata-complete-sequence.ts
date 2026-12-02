/** Partition one complete real Fermata context without discarding a suffix.
 * Developer-only until velocity calibration and package admission are settled.
 * No inference reset, fake EOS, time stretching, duplicated notes or padding.
 */
import type {FermataHeader} from "./fermata-conditioning";
import {decodeFermataCompatibleTimeline,projectFermataDiagnosticScore,type FermataTimedNote} from "./fermata-compatible-timeline";
import {fermataMeterTicks} from "./fermata-atomic-notes";
import {validateDecodedMidiScore,type DecodedMidiScore} from "./decoded-midi-score";
import {encodeDecodedMidiFile} from "./decoded-midi-events";
import {allocateFermataMidiVoices,FermataMidiVoiceCapacityError} from "./fermata-midi-voices";
import type {RealScoreSource} from "./continuous-midi-scores";

/** Valid original output that cannot be rendered under the unchanged MIDI
 * contract. Only this explicit candidate failure permits a bounded retry. */
export class FermataUnrenderableCompositionError extends Error{
  constructor(message:string){super(message);this.name="FermataUnrenderableCompositionError";}
}

export type FermataSequencePart=Readonly<{
  fromTick:number; throughTick:number; fromToken:number; throughToken:number;
  score:DecodedMidiScore; midi:Uint8Array;
}>;
export type FermataCompleteSequence=Readonly<{
  parts:readonly FermataSequencePart[]; rawTokens:readonly string[];
  durationTicks:number; noteCount:number; productionApproved:false;
}>;

/** Find a complete partition, preferring the longest valid next segment.
 * Search backwards so an apparently valid first cut cannot strand a short
 * final segment. Bounds follow the original 4096-token context.
 */
export function prepareFermataCompleteSequence(
  tokens:readonly string[],header:FermataHeader,calibration:readonly number[],
):FermataCompleteSequence{
  const timeline=decodeFermataCompatibleTimeline(tokens,header);
  if(!timeline.ended||timeline.unfinishedTokens.length)
    throw Error("Fermata sequence requires original complete EOS");
  const atUs=(ticks:number)=>Math.round(ticks*60_000_000/(24*timeline.tempoBpm));
  if(atUs(timeline.durationTicks)<60_000_000)throw Error("Complete Fermata sequence is shorter than 60 seconds");
  // Validate calibration once, including empty or unrepresentable input.
  if(!Array.isArray(calibration)||calibration.length!==16||
    Array.from(calibration).some((v,i)=>!Number.isSafeInteger(v)||v<1||v>127||(i>0&&v<=calibration[i-1]!)))
    throw Error("Invalid Fermata velocity calibration");
  const frozen=Object.freeze([...calibration]);
  // Every legal cut is outside active notes, so an overlapping identical
  // percussion key anywhere in the original context cannot be repaired by
  // partitioning. Reject once, before costly repeated score projection.
  // Channel 9 and original durations are never altered.
  const activeDrums=new Map<number,number>();
  for(const n of timeline.notes){
    if(n.channel!==9)continue;
    if((activeDrums.get(n.pitch)??-1)>n.startTick)
      throw new FermataUnrenderableCompositionError("No complete 60–120 second Fermata partition: overlapping percussion");
    activeDrums.set(n.pitch,n.endTick);
  }
  const starts=tokens.flatMap((t,i)=>t==="<BAR>"?[i]:[]);
  const boundaries=[0,...timeline.barEndTicks.slice(0,-1),timeline.durationTicks];
  const tokenOffsets=[...starts,tokens.length];
  // A cut is legal only if no note is still active at that tick. Keep
  // note indices alongside the boundary, including multiple equal onsets.
  const safe:boolean[]=[],indices:number[]=[];
  let noteIndex=0,latestEnd=0;
  for(const tick of boundaries){
    while(noteIndex<timeline.notes.length&&timeline.notes[noteIndex]!.startTick<tick){
      latestEnd=Math.max(latestEnd,timeline.notes[noteIndex++]!.endTick);
    }
    safe.push(latestEnd<=tick);indices.push(noteIndex);
  }
  const last=boundaries.length-1;
  const choices=new Map<number,{next:number;part:FermataSequencePart}>();
  // Bound expensive projections even for pathological all-rest inputs.
  let attempts=0;
  for(let i=last-1;i>=0;i--){
    if(!safe[i])continue;
    const start=boundaries[i]!;
    // A reachable intermediate cut needs at least 60 seconds on both
    // sides. In particular, a normal <120s composition has only one
    // possible partition; never serialize its unreachable suffixes.
    if(i!==0&&(atUs(start)<60_000_000||atUs(timeline.durationTicks-start)<60_000_000))continue;
    // Locate the furthest allowed boundary without serializing shorter
    // alternatives. Descending search preserves the exact previous preference
    // while avoiding repeated projection of already feasible candidates.
    let lo=i+1,hi=last+1;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(atUs(boundaries[mid]!-start)<=120_000_000)lo=mid+1;
      else hi=mid;
    }
    for(let j=lo-1;j>i;j--){
      if(atUs(boundaries[j]!-start)<60_000_000)break;
      if(!safe[j]||(j!==last&&!choices.has(j)))continue;
      if(++attempts>8192)throw Error("Fermata sequence partition complexity limit");
      const end=boundaries[j]!;
      const notes: FermataTimedNote[]=timeline.notes.slice(indices[i],indices[j]).map(n=>
        Object.freeze({...n,startTick:n.startTick-start,endTick:n.endTick-start}));
      if(!notes.length)continue;
      let initialMeter=timeline.initialMeter;
      for(const m of timeline.meterChanges)if(m.atTick<=start)initialMeter=m.meter;
      const ticksPerBar=fermataMeterTicks(initialMeter);
      if(ticksPerBar===undefined)throw Error("Invalid inherited Fermata meter");
      const meterChanges=timeline.meterChanges.filter(m=>m.atTick>start&&m.atTick<end)
        .map(m=>Object.freeze({...m,bar:m.bar-i,atTick:m.atTick-start}));
      const sub={...timeline,initialMeter,ticksPerBar,durationTicks:end-start,
        closedTicks:end-start,completeBars:j-i,
        barEndTicks:Object.freeze(boundaries.slice(i+1,j+1).map(t=>t-start)),
        meterChanges:Object.freeze(meterChanges),notes:Object.freeze(notes)};
      const checked=validateDecodedMidiScore(projectFermataDiagnosticScore(sub,frozen));
      if(!checked.ok)continue;
      let midi:Uint8Array,score:DecodedMidiScore;
      try{
        score=allocateFermataMidiVoices(checked.value).score;
        midi=encodeDecodedMidiFile(score);
      }catch(error){
        // Only a known musical voice-capacity limitation can make an
        // alternative cut useful. Programming/serializer failures must
        // propagate, not become a false candidate failure and retry.
        if(error instanceof FermataMidiVoiceCapacityError)continue;
        throw error;
      }
      choices.set(i,{next:j,part:Object.freeze({fromTick:start,throughTick:end,
        fromToken:tokenOffsets[i]!,throughToken:tokenOffsets[j]!,score,midi})});
      // This is the furthest feasible end; shorter cuts cannot improve it.
      break;
    }
  }
  if(!choices.has(0))throw new FermataUnrenderableCompositionError("No complete 60–120 second Fermata partition without lost notes or suffix");
  const parts:FermataSequencePart[]=[];
  for(let i=0;i<last;){
    const choice=choices.get(i);
    if(!choice)throw Error("Incomplete Fermata partition");
    parts.push(choice.part);i=choice.next;
  }
  if(parts.reduce((n,p)=>n+p.score.notes.length,0)!==timeline.notes.length)
    throw Error("Fermata partition lost note records");
  return Object.freeze({parts:Object.freeze(parts),rawTokens:Object.freeze([...tokens]),
    durationTicks:timeline.durationTicks,noteCount:timeline.notes.length,productionApproved:false});
}

/** Feed the existing continuous-score contract once, in order. Diagnostic
 * source only; no registration, live activation, or native calls here.
 */
export function createFermataDiagnosticSequenceSource(sequence:FermataCompleteSequence):RealScoreSource{
  let index=0;
  return {async next(signal){
    if(signal?.aborted)throw Error("Fermata sequence cancelled");
    if(index>=sequence.parts.length)return null;
    return sequence.parts[index++]!.score;
  }};
}
