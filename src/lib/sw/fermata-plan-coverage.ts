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
