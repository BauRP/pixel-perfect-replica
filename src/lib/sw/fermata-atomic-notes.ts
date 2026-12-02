/**
 * Observed original atomic note records, verified against Fermata run #17.
 * Retain raw beat/subposition/duration and velocity bins. This is NOT a
 * complete REMI+ to MIDI decoder: no guessed velocity or track mapping.
 * https://github.com/BauRP/pixel-perfect-replica/actions/runs/46314814574
 * The upstream model card documents the one-key drum offset.
 */
import {splitFermataAtomicBars} from "./fermata-atomic-bars";
export type FermataAtomicNote=Readonly<{
  bar:number;track:number;beat:number;subposition:number;
  pitch:number;kind:"melodic"|"drum";duration:number;velocityBin:number;
  correctedDrumKey:number|null;
}>;
export type FermataAtomicNotes=Readonly<{
  notes:readonly FermataAtomicNote[];
  completeBars:number;
  meterChanges:readonly Readonly<{bar:number;meter:string}>[];
  unfinishedTokens:readonly string[];
  ended:boolean;
}>;
function numberToken(token:string|undefined,prefix:string,min:number,max:number):number{
  if(typeof token!=="string"||!token.startsWith("<"+prefix+"_")||!token.endsWith(">"))
    throw new Error("Expected original Fermata "+prefix);
  const raw=token.slice(prefix.length+2,-1);
  const value=Number(raw);
  if(!/^(0|[1-9][0-9]*)$/.test(raw)||!Number.isSafeInteger(value)||value<min||value>max)
    throw new Error("Invalid original Fermata "+prefix);
  return value;
}
/** Only explicit, observed meters; no implicit tempo or key changes. */
export function fermataMeterTicks(token:string|undefined):48|72|96|undefined{
  return token==="<METER_2/4>"?48:token==="<METER_4/4>"?96:
    token==="<METER_3/4>"||token==="<METER_6/8>"?72:undefined;
}
type OpenBarContext=Readonly<{meterTicks:48|72|96;melodicSlots:number;drums:boolean}>;
function parseBar(tokens:readonly string[],index:number,notes:FermataAtomicNote[],meterChanges:{bar:number;meter:string}[],open?:OpenBarContext):void{
  let track:number|null=null;
  let previous=-1;
  const seen=new Set<number>();
  let meterTicks=open?.meterTicks;
  for(let i=1;i<tokens.length;){
    const token=tokens[i]!;
    if(token.startsWith("<METER_")){
      if(i!==1||fermataMeterTicks(token)===undefined)throw new Error("Unsupported Fermata meter change position or value");
      meterChanges.push(Object.freeze({bar:index,meter:token}));
      if(open)meterTicks=fermataMeterTicks(token);
      i++;continue;
    }
    if(token.startsWith("<TRK_")){
      track=numberToken(token,"TRK",0,23);
      if(seen.has(track))throw new Error("Repeated Fermata track in bar");
      if(open&&track>=open.melodicSlots+(open.drums?1:0))throw Error("Undeclared Fermata track slot");
      seen.add(track);previous=-1;i++;continue;
    }
    if(track===null||(!open&&i+4>=tokens.length))
      throw new Error("Incomplete original Fermata note in closed bar");
    const beat=numberToken(tokens[i],"BEAT",0,4095);
    if(meterTicks!==undefined&&beat*24>=meterTicks)throw Error("Fermata position outside declared bar");
    if(open&&i+1>=tokens.length)return;
    const subposition=numberToken(tokens[i+1],"SUBPOS",0,23);
    const position=beat*24+subposition;
    if(meterTicks!==undefined&&position>=meterTicks)throw Error("Fermata position outside declared bar");
    if(position<previous)throw new Error("Fermata track moves backwards inside bar");
    if(open&&i+2>=tokens.length)return;
    const pitchToken=tokens[i+2]!;
    const kind=pitchToken.startsWith("<DRUM_NOTE_")?"drum":"melodic";
    const pitch=numberToken(pitchToken,kind==="drum"?"DRUM_NOTE":"PITCH",kind==="drum"?1:0,127);
    if(open&&(open.drums&&track===open.melodicSlots)!==(kind==="drum"))
      throw Error("Fermata note does not match declared plan slot");
    if(open&&i+3>=tokens.length)return;
    const duration=numberToken(tokens[i+3],"DURATION",1,1_000_000);
    if(open&&i+4>=tokens.length)return;
    const velocityBin=numberToken(tokens[i+4],"VELOCITY",0,15);
    previous=position;
    notes.push(Object.freeze({bar:index,track,beat,subposition,pitch,kind,duration,velocityBin,
      correctedDrumKey:kind==="drum"?pitch-1:null}));
    i+=5;
  }
}
/** Only closed bars are parsed; preserve the entire unfinished suffix.
 * Unsupported syntax (including unknown control changes) fails closed. */
export function decodeFermataAtomicNotes(tokens:readonly string[]):FermataAtomicNotes{
  const structure=splitFermataAtomicBars(tokens);
  const notes:FermataAtomicNote[]=[];
  const meterChanges:{bar:number;meter:string}[]=[];
  structure.closedBars.forEach((bar,index)=>parseBar(bar.tokens,index,notes,meterChanges));
  return Object.freeze({notes:Object.freeze(notes),completeBars:structure.closedBars.length,meterChanges:Object.freeze(meterChanges),
    unfinishedTokens:structure.openBar?.tokens??Object.freeze([] as string[]),ended:structure.ended});
}

/** Validate every actually present field in a still-open bar. A missing
 * suffix is legal only at the end of the token array, not a malformed
 * already-returned field. No partial event is exported as a real note. */
export function validateFermataOpenBar(tokens:readonly string[],context:OpenBarContext):void{
  if(tokens[0]!=="<BAR>")throw Error("Invalid original open Fermata bar");
  parseBar(tokens,0,[],[],context);
}
