/**
 * Structural stage of the original Fermata atomic REMI+ decoder.
 * Only documented BAR/EOS boundaries and known vocabulary families.
 * No guessed timing, velocity mapping, note events or sound.
 */
export type AtomicFermataBar=Readonly<{
  tokens:readonly string[];
  trackMarkers:readonly number[];
}>;
export type AtomicFermataSequence=Readonly<{
  closedBars:readonly AtomicFermataBar[];
  openBar:AtomicFermataBar|null;
  ended:boolean;
}>;
const atom=/^<(?:TRK_(?:[0-9]|1[0-9]|2[0-3])|BEAT_[0-9]+|SUBPOS_(?:[0-9]|1[0-9]|2[0-3])|PITCH_[0-9]+|DRUM_NOTE_(?:[0-9]+|B4)|DURATION_[0-9]+|VELOCITY_(?:[0-9]|1[0-5])|TEMPO_[0-9]+|KEY_-?[0-9]+:[a-z]+|METER_[0-9]+\/[0-9]+|TRACK_[0-9]+|DRUM_TRACK)>$/;
function freezeBar(tokens:string[]):AtomicFermataBar{
  return Object.freeze({tokens:Object.freeze(tokens.slice()),
    trackMarkers:Object.freeze(tokens.flatMap(token=>{
      const m=/^<TRK_([0-9]+)>$/.exec(token);
      return m?[Number(m[1])]:[];
    }))});
}
/** Only for strings decoded by the exact native vocabulary. Boundaries
 * alone do not prove complete notes or valid musical timing. */
export function splitFermataAtomicBars(tokens:readonly string[]):AtomicFermataSequence{
  if(!Array.isArray(tokens)||tokens.length<1||tokens.length>4096||tokens[0]!=="<BAR>")
    throw new Error("Fermata continuation must start with an original BAR");
  const closed:AtomicFermataBar[]=[];
  let current:string[]=[];
  let ended=false;
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i]!;
    if(token==="<BAR>"){
      if(current.length)closed.push(freezeBar(current));
      current=[token];
    }else if(token==="<EOS>"){
      if(i!==tokens.length-1)throw new Error("Tokens after Fermata EOS");
      closed.push(freezeBar(current));
      current=[];
      ended=true;
    }else{
      if(typeof token!=="string"||!atom.test(token))
        throw new Error("Unsupported atomic Fermata body token: "+String(token).slice(0,80));
      current.push(token);
    }
  }
  return Object.freeze({closedBars:Object.freeze(closed),
    openBar:current.length?freezeBar(current):null,ended});
}
