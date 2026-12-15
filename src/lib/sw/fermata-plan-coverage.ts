import type {FermataHeader} from "./fermata-conditioning";
import type {DecodedMidiNote} from "./decoded-midi-score";

/** Whole-composition coverage, not a requirement to play every instrument
 * in every measure or partition. Channel 9 is percussion, never a melodic
 * program. No notes are added or substituted. */
export function missingFermataPlanParts(
  header:Readonly<FermataHeader>,notes:Iterable<Pick<DecodedMidiNote,"channel"|"program">>,requireAll=true,
):readonly string[]{
  const heard=new Set<number>();
  let drums=false;
  for(const note of notes){
    if(note.channel===9)drums=true;
    else heard.add(note.program);
  }
  return Object.freeze([
    ...(requireAll?header.programs:header.requiredPrograms??[]).filter(p=>!heard.has(p)).map(p=>`<TRACK_${p}>`),
    ...(requireAll&&header.drums&&!drums?["<DRUM_TRACK>"]:[]),
  ]);
}

/** Validate the actual corrected MIDI drum keys, not a generic track label.
 * A selected family must really occur. Without a full-kit favorite, all
 * other drum keys are rejected. Never delete, remap or manufacture notes. */
export function fermataDrumSelectionProblems(header:Readonly<FermataHeader>,keys:ReadonlySet<number>):readonly string[]{
  const families=header.drumFamilies??[];
  const problems:string[]=[];
  for(const family of families){
    if(!family.keys.some(key=>keys.has(key)))problems.push("missing "+family.id);
  }
  // A full kit favorite does not override a specific hard exclusion.
  for(const key of header.excludedDrumKeys??[]){
    if(keys.has(key))problems.push("excluded drum key "+key);
  }
  if(header.restrictDrumKeys){
    const allowed=new Set(families.flatMap(f=>f.keys));
    for(const key of keys)if(!allowed.has(key))problems.push("unselected drum key "+key);
  }
  return Object.freeze(problems);
}

/** Constant-size per-technique observation of actual original note attacks.
 * No transformation of the score. Times are original 24-PPQ ticks, so the
 * same policy is applied before decoding and after the complete decoded batch.
 * Polyphonic chords, irregular gaps and sustained/overlapping notes cannot
 * count as a monophonic arpeggiator or repeated step sequence. */
type TechniqueNote=Readonly<{channel:number;program:number;pitch:number;startTick:number;endTick:number}>;
const regular=(notes:readonly TechniqueNote[]):boolean=>{
  const step=notes[1]!.startTick-notes[0]!.startTick;
  return step>=3&&step<=24&&notes.every((n,i)=>i===0||
    n.startTick-notes[i-1]!.startTick===step&&notes[i-1]!.endTick<=n.startTick);
};
function triadArpeggio(notes:readonly TechniqueNote[]):boolean{
  if(notes.length!==4||!regular(notes))return false;
  const pitches=notes.map(n=>n.pitch);
  const direction=Math.sign(pitches[1]!-pitches[0]!);
  if(!direction||!pitches.every((p,i)=>i===0||Math.sign(p-pitches[i-1]!)===direction))return false;
  const pcs=new Set(pitches.map(p=>p%12));
  if(pcs.size!==3)return false;
  return [...pcs].some(root=>[[0,3,7],[0,4,7],[0,3,6],[0,4,8]].some(
    intervals=>intervals.every(interval=>pcs.has((root+interval)%12))));
}
function repeatedSequence(notes:readonly TechniqueNote[]):boolean{
  return notes.length===8&&regular(notes)&&new Set(notes.slice(0,4).map(n=>n.pitch)).size>=2&&
    notes.slice(4).every((n,i)=>n.pitch===notes[i]!.pitch);
}
export function createFermataTechniqueCoverage(header:Readonly<FermataHeader>){
  const states=(header.techniques??[]).map(technique=>({
    technique,window:[] as TechniqueNote[],pending:undefined as TechniqueNote|undefined,
    chord:false,blockedUntil:-1,hits:0,
  }));
  type State=typeof states[number];
  const flush=(state:State)=>{
    const note=state.pending;
    if(!note)return;
    if(state.chord||note.startTick<state.blockedUntil){
      state.window=[];
      state.blockedUntil=Math.max(state.blockedUntil,note.endTick);
    }else{
      state.window.push(note);
      const length=state.technique.kind==="arpeggio"?4:8;
      if(state.window.length>length)state.window.shift();
      const hit=state.technique.kind==="arpeggio"?triadArpeggio(state.window):repeatedSequence(state.window);
      if(hit){state.hits++;state.window=[];}
      state.blockedUntil=note.endTick;
    }
    state.pending=undefined;state.chord=false;
  };
  return {
    observe(note:TechniqueNote){
      if(note.channel===9)return;
      for(const state of states){
        if(state.technique.program!==note.program)continue;
        if(state.pending?.startTick===note.startTick){
          state.chord=true;
          if(note.endTick>state.pending.endTick)state.pending=note;
          continue;
        }
        flush(state);
        state.pending=note;
      }
    },
    missing(){
      for(const state of states)flush(state);
      return Object.freeze(states.filter(state=>state.hits<(state.technique.kind==="arpeggio"?2:1))
        .map(state=>state.technique.kind));
    },
  };
}
