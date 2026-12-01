/** Developer-only complete real score projection, not a production decoder.
 * Separate melodic channels keep equal-pitch overlaps without dropping notes.
 * This is a diagnostic acoustic experiment, not confirmed author semantics.
 */
import type {FermataHeader} from "../src/lib/sw/fermata-conditioning";
import {decodeFermataCompatibleTimeline,projectFermataDiagnosticScore} from "../src/lib/sw/fermata-compatible-timeline";
import {validateHostDiagnosticMidiScore,type DecodedMidiNote,type DecodedMidiScore} from "../src/lib/sw/decoded-midi-score";
import {encodeHostDiagnosticMidiFile} from "../src/lib/sw/decoded-midi-events";

export function prepareCompleteHostDiagnostic(tokens:readonly string[],header:FermataHeader,calibration:readonly number[]){
  const timeline=decodeFermataCompatibleTimeline(tokens,header);
  if(!timeline.ended||timeline.unfinishedTokens.length)throw Error("Host diagnostic requires a natural complete EOS");
  const raw=projectFermataDiagnosticScore(timeline,calibration);
  const checked=validateHostDiagnosticMidiScore(raw);
  if(!checked.ok)throw Error(checked.reason);
  const reserved=new Set(checked.value.notes.map(n=>n.channel));
  const extras=new Map<string,number[]>();
  const active=new Map<string,number>();
  let reassigned=0;
  const notes:DecodedMidiNote[]=[];
  for(const n of checked.value.notes){
    const key=n.channel+":"+n.track+":"+n.program;
    const start=Math.round(n.startUs/1000),end=Math.round(n.endUs/1000);
    if(end<=start)throw Error("Host diagnostic note shorter than one MIDI tick");
    let channel=[n.channel,...(extras.get(key)??[])].find(c=>(active.get(c+":"+n.pitch)??-1)<=start);
    if(channel===undefined){
      if(n.channel===9)throw Error("Overlapping percussion cannot be reassigned");
      channel=Array.from({length:16},(_,i)=>i).find(i=>i!==9&&!reserved.has(i));
      if(channel===undefined)throw Error("No free melodic channel for overlapping note");
      reserved.add(channel);
      extras.set(key,[...(extras.get(key)??[]),channel]);
    }
    if(channel!==n.channel)reassigned++;
    active.set(channel+":"+n.pitch,end);
    notes.push(Object.freeze({...n,channel}));
  }
  const score:DecodedMidiScore=Object.freeze({durationUs:raw.durationUs,notes:Object.freeze(notes)});
  return Object.freeze({score,midi:encodeHostDiagnosticMidiFile(score),reassignedNotes:reassigned,sourceNotes:raw.notes.length,productionApproved:false as const});
}
