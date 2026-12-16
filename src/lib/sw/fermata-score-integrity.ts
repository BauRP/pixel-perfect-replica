/** Verify decoded parts against the original model timeline before playback.
 * The model's actual notes, timing and instruments are authoritative. A
 * consistent velocity ordering is NOT evidence of the original calibration.
 * This gate never authorizes a diagnostic decoder or a music package.
 */
import type {FermataCompatibleTimeline} from "./fermata-compatible-timeline";
import {fermataMeterTicks} from "./fermata-atomic-notes";
import {validateDecodedMidiScore,readValidatedDecodedMidiScore,fermataTickAtUs,MAX_FERMATA_SCORE_PARTS,type DecodedMidiScore} from "./decoded-midi-score";

function mismatch(detail:string):never{
  throw Error("Fermata decoded score differs from original context: "+detail);
}
/** Explicit immutable 16-bin table; no guessed/default mapping. The caller
 * still needs independent provenance and production admission. */
export function freezeFermataVelocityCalibration(value:unknown):readonly number[]{
  if(!Array.isArray(value)||value.length!==16||
    Array.from(value).some((v,i)=>!Number.isSafeInteger(v)||v<1||v>127||(i>0&&v<=value[i-1])))
    throw Error("Fermata velocity calibration must contain 16 increasing MIDI values");
  return Object.freeze([...value] as number[]);
}
type NoteGroup={bins:number[];velocities:number[]};
const key=(track:number,program:number,drum:boolean,pitch:number,start:number,end:number)=>
  [track,program,drum?1:0,pitch,start,end].join(":");

/** Compare the entire batch before any part enters the live score queue.
 * Transport channels may differ for melodic polyphony; source tracks,
 * programs, percussion, pitch and exact tick spans may not.
 */
export function verifyFermataDecodedParts(
  timeline:FermataCompatibleTimeline,parts:readonly unknown[],
  expectedCalibration?:readonly number[],
):readonly DecodedMidiScore[]{
  const calibration=expectedCalibration===undefined?undefined:freezeFermataVelocityCalibration(expectedCalibration);
  return inspectFermataDecodedParts(timeline,parts,calibration).scores;
}

function inspectFermataDecodedParts(
  timeline:FermataCompatibleTimeline,parts:readonly unknown[],calibration?:readonly number[],
):Readonly<{scores:readonly DecodedMidiScore[];observed:ReadonlyMap<number,number>}>{
  if(!timeline.ended||timeline.unfinishedTokens.length||!timeline.notes.length||
     !Array.isArray(parts)||parts.length<1||parts.length>MAX_FERMATA_SCORE_PARTS)mismatch("incomplete score batch");
  const boundaries=new Set(timeline.barEndTicks.slice(0,-1));
  const bpm=timeline.tempoBpm;
  const us=(tick:number)=>Math.round(tick*60_000_000/(24*bpm));
  const groups=new Map<string,NoteGroup>();
  // With a reviewed calibration the exact velocity belongs to the note key.
  // Count its multiplicity directly; only uncalibrated diagnostic derivation
  // needs per-group sorted bin/velocity arrays.
  const calibratedCounts=new Map<string,number>();
  const observed=new Map<number,number>();
  for(const n of timeline.notes){
    const k=key(n.track,n.program,n.channel===9,n.pitch,n.startTick,n.endTick);
    if(calibration){
      const velocity=calibration[n.velocityBin];
      if(velocity===undefined)mismatch("velocity differs from the explicit calibration");
      const exact=k+":"+velocity;
      calibratedCounts.set(exact,(calibratedCounts.get(exact)??0)+1);
      observed.set(n.velocityBin,velocity);
      continue;
    }
    let group=groups.get(k);
    if(!group){group={bins:[],velocities:[]};groups.set(k,group);}
    group.bins.push(n.velocityBin);
  }
  const scores:DecodedMidiScore[]=[];
  let from=0,noteIndex=0,meterIndex=0,initial=timeline.initialMeter;
  for(let i=0;i<parts.length;i++){
    // Reuse only the validator's actual immutable production snapshot.
    // The independent original-token, duration, note and velocity comparisons
    // below still run in full; a foreign object is always fully validated.
    const validated=readValidatedDecodedMidiScore(parts[i]);
    const checked=validated?{ok:true as const,value:validated}:validateDecodedMidiScore(parts[i]);
    if(!checked.ok)mismatch(checked.reason);
    const score=checked.value,timing=score.fermataTiming;
    if(!timing||timing.tempoBpm!==bpm||timing.ticksPerQuarter!==24)mismatch("original timing missing");
    if(timing.keySignature?.fifths!==timeline.keySignature?.fifths||
       timing.keySignature?.mode!==timeline.keySignature?.mode)mismatch("original key signature");
    const span=fermataTickAtUs(score.durationUs,bpm);
    const through=from+span;
    if(span<1||score.durationUs!==us(span)||through>timeline.durationTicks||
       (i===parts.length-1?through!==timeline.durationTicks:!boundaries.has(through)))
      mismatch("invalid original partition boundary");
    // Each real note belongs to one part. A cut through a sounding note is
    // never equivalent, even if the two pieces have the same total duration.
    let expectedCount=0;
    while(noteIndex<timeline.notes.length&&timeline.notes[noteIndex]!.startTick<through){
      if(timeline.notes[noteIndex]!.endTick>through)mismatch("cut crosses original note");
      noteIndex++;expectedCount++;
    }
    if(score.notes.length!==expectedCount)mismatch("part note count");
    // Each original meter change belongs to just one monotonically advancing
    // part. Avoid scanning the full composition twice for every part.
    while(meterIndex<timeline.meterChanges.length&&timeline.meterChanges[meterIndex]!.atTick<=from)
      initial=timeline.meterChanges[meterIndex++]!.meter;
    const meters=[{tick:0,meter:initial}];
    while(meterIndex<timeline.meterChanges.length&&timeline.meterChanges[meterIndex]!.atTick<through){
      const m=timeline.meterChanges[meterIndex++]!;
      meters.push({tick:m.atTick-from,meter:m.meter});initial=m.meter;
    }
    if(timing.meters.length!==meters.length||meters.some((m,j)=>{
      const actual=timing.meters[j]!;
      return fermataMeterTicks(m.meter)===undefined||actual.tick!==m.tick||
        m.meter!==`<METER_${actual.numerator}/${actual.denominator}>`;
    }))mismatch("original meter changes");
    for(const n of score.notes){
      const start=fermataTickAtUs(n.startUs,bpm),end=fermataTickAtUs(n.endUs,bpm);
      if(n.startUs!==us(start)||n.endUs!==us(end)||end>span)mismatch("original note timing");
      const k=key(n.track,n.program,n.channel===9,n.pitch,from+start,from+end);
      if(calibration){
        const exact=k+":"+n.velocity,count=calibratedCounts.get(exact)??0;
        if(count<1)mismatch("changed or extra note or velocity differs from the explicit calibration");
        if(count===1)calibratedCounts.delete(exact);else calibratedCounts.set(exact,count-1);
        continue;
      }
      const group=groups.get(k);
      if(!group||group.velocities.length>=group.bins.length)mismatch("changed or extra note");
      group.velocities.push(n.velocity);
    }
    scores.push(score);from=through;
  }
  if(noteIndex!==timeline.notes.length||from!==timeline.durationTicks)mismatch("discarded original suffix");
  if(calibratedCounts.size)mismatch("missing original note");
  // Equal musical records can have different velocity bins. Match the
  // sorted multiplicities, rather than depending on note array tie order.
  for(const group of groups.values()){
    if(group.bins.length!==group.velocities.length)mismatch("missing original note");
    group.bins.sort((a,b)=>a-b);group.velocities.sort((a,b)=>a-b);
    for(let i=0;i<group.bins.length;i++){
      const bin=group.bins[i]!,velocity=group.velocities[i]!;
      const prior=observed.get(bin);
      if(prior!==undefined&&prior!==velocity)mismatch("inconsistent velocity bin");
      observed.set(bin,velocity);
    }
  }
  const ordered=[...observed].sort(([a],[b])=>a-b);
  if(ordered.some(([,v],i)=>i>0&&v<=ordered[i-1]![1]))mismatch("non-increasing velocity bins");
  return Object.freeze({scores:Object.freeze(scores),observed});
}

/** Derive an exact candidate table from externally supplied paired original
 * timelines and reference MIDI-derived scores, never from unpaired demo
 * histograms. Every bin must have an observation; conflicting evidence
 * is rejected instead of averaged or interpolated. This is only arithmetic
 * evidence: independently establish the actual origin of every pair.
 */
export function deriveFermataVelocityCandidate(
  pairs:readonly Readonly<{timeline:FermataCompatibleTimeline;parts:readonly unknown[]}>[],
):readonly number[]{
  if(!Array.isArray(pairs)||pairs.length<1||pairs.length>64)
    throw Error("Fermata requires bounded paired velocity evidence");
  const observed=new Map<number,number>();
  for(const pair of pairs){
    const result=inspectFermataDecodedParts(pair.timeline,pair.parts);
    for(const [bin,velocity] of result.observed){
      if(observed.has(bin)&&observed.get(bin)!==velocity)mismatch("conflicting velocity across reference pairs");
      observed.set(bin,velocity);
    }
  }
  if(observed.size!==16)throw Error("Incomplete Fermata velocity evidence: "+observed.size+"/16 bins");
  return freezeFermataVelocityCalibration(Array.from({length:16},(_,i)=>observed.get(i)));
}
