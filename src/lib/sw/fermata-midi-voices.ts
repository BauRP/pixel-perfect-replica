/** Allocate independent MIDI voices for exact original Fermata note records.
 * A channel is transport, not a new instrument or a new note. Keep the
 * source track, program, pitch, velocity and both original times unchanged.
 * Never move percussion away from GM channel 9 or discard a voice.
 */
import {fermataTickAtUs,type DecodedMidiScore,type DecodedMidiNote} from "./decoded-midi-score";

export class FermataMidiVoiceCapacityError extends Error{
  constructor(message:string){super(message);this.name="FermataMidiVoiceCapacityError";}
}
export class FermataPercussionOverlapError extends Error{
  constructor(message:string){super(message);this.name="FermataPercussionOverlapError";}
}
const MELODIC=[0,1,2,3,4,5,6,7,8,10,11,12,13,14,15] as const;
export function allocateFermataMidiVoices(score:DecodedMidiScore):Readonly<{score:DecodedMidiScore;reassignedNotes:number}>{
  const timing=score.fermataTiming;
  if(!timing||timing.ticksPerQuarter!==24)throw Error("Original Fermata timing required for voice allocation");
  const reserved=new Map<number,string>();
  const voiceKey=(n:DecodedMidiNote)=>n.track+":"+n.program+":"+n.channel;
  // Preserve all original channel assignments before allocating extra ones.
  for(const n of score.notes){
    if(n.channel===9)continue;
    const key=voiceKey(n),owner=reserved.get(n.channel);
    if(owner!==undefined&&owner!==key)throw Error("Conflicting original melodic channel ownership");
    reserved.set(n.channel,key);
  }
  const extras=new Map<string,number[]>();
  const activeUntil=new Map<string,number>();
  // Allocate a replacement note array only if a channel actually changes.
  let notes:DecodedMidiNote[]|undefined;
  let reassignedNotes=0;
  for(let i=0;i<score.notes.length;i++){
    const n=score.notes[i]!;
    const start=fermataTickAtUs(n.startUs,timing.tempoBpm);
    const end=fermataTickAtUs(n.endUs,timing.tempoBpm);
    if(end<=start)throw Error("Original Fermata note shorter than one MIDI tick");
    const key=voiceKey(n),pitchKey=(c:number)=>c+":"+n.pitch;
    // The original channel has priority; only inspect existing extra
    // channels when its exact pitch is still active.
    let channel:number|undefined=n.channel;
    if(!((activeUntil.get(pitchKey(channel))??-1)<=start))
      channel=extras.get(key)?.find(c=>(activeUntil.get(pitchKey(c))??-1)<=start);
    if(channel===undefined){
      if(n.channel===9)throw new FermataPercussionOverlapError("Overlapping percussion cannot be reassigned");
      channel=MELODIC.find(c=>!reserved.has(c));
      if(channel===undefined)throw new FermataMidiVoiceCapacityError("No free melodic channel for overlapping Fermata note");
      reserved.set(channel,key);
      const channels=extras.get(key);
      if(channels)channels.push(channel);
      else extras.set(key,[channel]);
    }
    activeUntil.set(pitchKey(channel),end);
    if(channel!==n.channel){
      reassignedNotes++;
      notes??=score.notes.slice(0,i);
      notes.push(Object.freeze({...n,channel}));
    }else notes?.push(n);
  }
  return Object.freeze({score:notes?Object.freeze({...score,notes:Object.freeze(notes)}):score,reassignedNotes});
}
