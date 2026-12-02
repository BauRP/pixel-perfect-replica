import type {FermataHeader} from "./fermata-conditioning";
import type {DecodedMidiNote} from "./decoded-midi-score";

/** Whole-composition coverage, not a requirement to play every instrument
 * in every measure or partition. Channel 9 is percussion, never a melodic
 * program. No notes are added or substituted. */
export function missingFermataPlanParts(
  header:Readonly<FermataHeader>,notes:Iterable<Pick<DecodedMidiNote,"channel"|"program">>,
):readonly string[]{
  const heard=new Set<number>();
  let drums=false;
  for(const note of notes){
    if(note.channel===9)drums=true;
    else heard.add(note.program);
  }
  return Object.freeze([
    ...header.programs.filter(p=>!heard.has(p)).map(p=>`<TRACK_${p}>`),
    ...(header.drums&&!drums?["<DRUM_TRACK>"]:[]),
  ]);
}
