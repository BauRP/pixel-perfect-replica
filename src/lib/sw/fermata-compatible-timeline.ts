/** Independent diagnostic projection of Fermata's observed atomic grammar.
 * Evidence: CI #36 job 142799203008 and #37 job 142843960195.
 * 3/4 and 6/8 output uses quarter-note BEAT positions within 72 ticks;
 * the complete 6/8 sample violates its plan and must still be rejected.
 * Actual run #49 jazz output changes 4/4 -> 2/4 -> 4/4;
 * 2/4 is exactly 48 ticks at original 24 TPQN.
 * This is not the author's decoder. No velocity calibration or production
 * admission is inferred from the third-party reconstruction.
 */
import type { FermataHeader } from "./fermata-conditioning";
import { splitFermataAtomicBars } from "./fermata-atomic-bars";
import { decodeFermataAtomicNotes, fermataMeterTicks, validateFermataOpenBar } from "./fermata-atomic-notes";
import {parseFermataScoreKey,type DecodedMidiScore,type FermataScoreTiming,type FermataScoreKey} from "./decoded-midi-score";

export type FermataTimedNote = Readonly<{
  track: number; channel: number; program: number; pitch: number;
  startTick: number; endTick: number; velocityBin: number;
}>;
export type FermataCompatibleTimeline = Readonly<{
  tempoBpm: number; ticksPerQuarter: 24; ticksPerBar: 48|72|96;
  initialMeter:string;
  keySignature?:FermataScoreKey;
  completeBars: number; closedTicks: number; durationTicks: number;
  barEndTicks: readonly number[];
  meterChanges: readonly Readonly<{bar:number;meter:string;atTick:number}>[];
  ended: boolean; unfinishedTokens: readonly string[];
  notes: readonly FermataTimedNote[];
}>;
const melodicChannels = [0,1,2,3,4,5,6,7,8,10,11,12,13,14,15] as const;
const validProgram = (p: number) => Number.isSafeInteger(p) && p >= 0 && p <= 127 && !(p >= 52 && p <= 55);

/** Closed bars only: preserve exact pitches, durations, bins and plan slots.
 * Unknown meter semantics, plan mismatches and invalid positions fail closed.
 * A final open bar is retained, not repaired or declared complete.
 */
export function decodeFermataCompatibleTimeline(
  tokens: readonly string[], header: Readonly<FermataHeader>,
): FermataCompatibleTimeline {
  const h = header.tokens;
  const tempo = /^<TEMPO_([1-9][0-9]{0,2})>$/.exec(h[3] ?? "");
  // Only observed meters. 6/8 spans three quarter notes, not six.
  const ticksPerBar = fermataMeterTicks(h[5]);
  const keySignature=parseFermataScoreKey(h[4]);
  if (!tempo || Number(tempo[1]) < 5 || h[0] !== "<BOS>" ||
      h[1] !== `<GENRE_${header.genre}>` || h[2] !== `<ENSEMBLE_${header.ensemble}>` ||
      header.ensemble === "choir" || !keySignature ||
      ticksPerBar === undefined || h[6] !== "<PLAN>" ||
      !Array.isArray(header.programs) || header.programs.length > melodicChannels.length ||
      !Array.from(header.programs).every(validProgram) || new Set(header.programs).size !== header.programs.length ||
      typeof header.drums !== "boolean" || (!header.programs.length && !header.drums)) {
    throw new Error("Unsupported or invalid Fermata meter/header");
  }
  const plan = [...header.programs.map(p => `<TRACK_${p}>`), ...(header.drums ? ["<DRUM_TRACK>"] : []), "<PLAN_END>"];
  if (h.length !== 7 + plan.length || plan.some((token, i) => h[i + 7] !== token) || h.length + tokens.length > 4096) {
    throw new Error("Fermata plan or context mismatch");
  }
  const structure = splitFermataAtomicBars(tokens);
  const slots = header.programs.length + (header.drums ? 1 : 0);
  if (structure.closedBars.some(bar => bar.trackMarkers.some(slot => slot >= slots))) {
    throw new Error("Undeclared Fermata track slot");
  }
  const parsed = decodeFermataAtomicNotes(tokens);
  const notes: FermataTimedNote[] = [];
  // An actual METER token immediately after BAR changes the length of
  // that bar and subsequent bars. Evidence: real #39, BAR 31, 3/4 -> 4/4.
  const changes=new Map(parsed.meterChanges.map(m=>[m.bar,m.meter]));
  const barStarts:number[]=[],barLengths:number[]=[],barEndTicks:number[]=[];
  const meterChanges:{bar:number;meter:string;atTick:number}[]=[];
  let closedTicks=0,currentTicks=ticksPerBar;
  for(let i=0;i<parsed.completeBars;i++){
    const change=changes.get(i);
    if(change!==undefined){
      const length=fermataMeterTicks(change);
      if(length===undefined)throw Error("Unsupported Fermata meter change");
      currentTicks=length;
      meterChanges.push(Object.freeze({bar:i,meter:change,atTick:closedTicks}));
    }
    barStarts.push(closedTicks);
    barLengths.push(currentTicks);
    closedTicks+=currentTicks;
    barEndTicks.push(closedTicks);
  }
  // Preserve the unfinished bar without exporting its notes, but reject
  // malformed fields even when an earlier closed segment is playable.
  if(structure.openBar){
    validateFermataOpenBar(structure.openBar.tokens,{
      meterTicks:currentTicks,melodicSlots:header.programs.length,drums:header.drums,
    });
  }
  let durationTicks = closedTicks;
  for (const n of parsed.notes) {
    const drum = header.drums && n.track === header.programs.length;
    const program = drum ? 0 : header.programs[n.track];
    if (program === undefined || drum !== (n.kind === "drum")) throw new Error("Fermata note does not match declared plan slot");
    const offset = n.beat * 24 + n.subposition;
    if (offset >= barLengths[n.bar]!) throw new Error("Fermata position outside declared bar");
    const startTick = barStarts[n.bar]! + offset;
    const endTick = startTick + n.duration;
    const pitch = drum ? n.correctedDrumKey : n.pitch;
    const channel = drum ? 9 : melodicChannels[n.track];
    if (pitch === null || channel === undefined || pitch < 0 || pitch > 127) throw new Error("Invalid Fermata MIDI address");
    notes.push(Object.freeze({track:n.track, channel, program, pitch, startTick, endTick, velocityBin:n.velocityBin}));
    durationTicks = Math.max(durationTicks, endTick);
  }
  notes.sort((a,b) => a.startTick-b.startTick || a.track-b.track);
  return Object.freeze({tempoBpm:Number(tempo[1]), ticksPerQuarter:24, ticksPerBar,initialMeter:h[5]!,keySignature,
    completeBars:parsed.completeBars, closedTicks, durationTicks,
    barEndTicks:Object.freeze(barEndTicks),meterChanges:Object.freeze(meterChanges),
    ended:parsed.ended, unfinishedTokens:parsed.unfinishedTokens, notes:Object.freeze(notes)});
}

/** A receipt is minted only after the original grammar and plan have
 * been parsed. Identity (not merely matching fields) prevents an arbitrary
 * timeline or a structurally similar object from entering the fast path.
 * Weak membership retains no finished composition or global token cache. */
export type FermataContextReceipt=Readonly<{
  raw:readonly string[];
  timeline:FermataCompatibleTimeline;
}>;
const validatedReceipts=new WeakSet<FermataContextReceipt>();
export function createFermataContextReceipt(tokens:readonly string[],header:Readonly<FermataHeader>):FermataContextReceipt{
  if(!Array.isArray(tokens)||tokens.length<1||tokens.length>4096)
    throw Error("Invalid original Fermata context");
  const raw=Object.freeze([...tokens]);
  const timeline=decodeFermataCompatibleTimeline(raw,header);
  const receipt=Object.freeze({raw,timeline});
  validatedReceipts.add(receipt);
  return receipt;
}
export function assertFermataContextReceipt(receipt:FermataContextReceipt):void{
  if(!validatedReceipts.has(receipt))throw Error("Unverified Fermata context receipt");
}

/** Diagnostic projection only: caller explicitly supplies a 16-bin velocity
 * calibration. The original calibration remains unverified. This does not
 * bypass the 60–120 s production score gate, synth licensing or LIVE guard.
 * The incomplete suffix remains visible in the returned timeline separately.
 */
export function projectFermataDiagnosticScore(
  timeline: FermataCompatibleTimeline, velocityCalibration: readonly number[],
): DecodedMidiScore {
  if (!Array.isArray(velocityCalibration) || velocityCalibration.length !== 16 ||
      Array.from(velocityCalibration).some((v,i) => !Number.isSafeInteger(v) || v < 1 || v > 127 || (i > 0 && v <= velocityCalibration[i-1]!))) {
    throw new Error("Fermata velocity calibration must contain 16 increasing MIDI values");
  }
  if (!timeline.notes.length) throw new Error("No closed Fermata notes to project");
  const atUs = (tick: number) => Math.round(tick * 60_000_000 / (24 * timeline.tempoBpm));
  const meters:FermataScoreTiming["meters"][number][]=[];
  const addMeter=(tick:number,token:string)=>{
    const parts=/^<METER_(2|3|4|6)\/(4|8)>$/.exec(token);
    if(!parts||fermataMeterTicks(token)===undefined)throw Error("Unsupported original meter");
    const numerator=Number(parts[1]) as 2|3|4|6,denominator=Number(parts[2]) as 4|8;
    const entry=Object.freeze({tick,numerator,denominator});
    if(meters.at(-1)?.tick===tick)meters[meters.length-1]=entry;
    else meters.push(entry);
  };
  addMeter(0,timeline.initialMeter);
  for(const m of timeline.meterChanges)if(m.atTick<timeline.durationTicks)addMeter(m.atTick,m.meter);
  const fermataTiming:FermataScoreTiming=Object.freeze({tempoBpm:timeline.tempoBpm,ticksPerQuarter:24,meters:Object.freeze(meters),
    ...(timeline.keySignature?{keySignature:timeline.keySignature}:{})});
  return Object.freeze({durationUs:atUs(timeline.durationTicks),fermataTiming, notes:Object.freeze(timeline.notes.map(n => Object.freeze({
    track:n.track, channel:n.channel, program:n.program, pitch:n.pitch,
    velocity:velocityCalibration[n.velocityBin]!, startUs:atUs(n.startTick), endUs:atUs(n.endTick),
  })))});
}
