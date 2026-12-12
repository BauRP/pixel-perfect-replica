/**
 * Validation boundary AFTER a future genuine Fermata tokenizer/REMI+ decoder
 * and BEFORE a licensed MIDI->PCM synthesizer. This is NOT a tokenizer,
 * synthesizer, source of notes, or claim that Fermata runs on Android.
 *
 * Times are INTEGER microseconds to prevent fractional drift over 60-120s
 * clips. Each note carries its GM channel/program and source track.
 * This module does not apply the model-specific percussion workaround:
 * the original tokenizer decoder must implement and test that mapping.
 */
export type DecodedMidiNote = Readonly<{
  track: number;
  channel: number;
  program: number;
  pitch: number;
  velocity: number;
  startUs: number;
  endUs: number;
}>;

/** Original Fermata musical grid, preserved through the existing score path.
 * Optional for other score sources; never supplied by unverified defaults. */
export type FermataScoreKey=Readonly<{
  fifths:number;
  mode:"major"|"minor"|"dorian"|"phrygian"|"lydian"|"mixolydian"|"none";
}>;
const KEY_MODES=new Set(["major","minor","dorian","phrygian","lydian","mixolydian","none"]);
export function parseFermataScoreKey(token:unknown):FermataScoreKey|null{
  if(typeof token!=="string")return null;
  const parts=/^<KEY_(-?[0-7]):(major|minor|dorian|phrygian|lydian|mixolydian|none)>$/.exec(token);
  if(!parts)return null;
  return Object.freeze({fifths:Number(parts[1]),mode:parts[2] as FermataScoreKey["mode"]});
}

export type FermataScoreTiming=Readonly<{
  tempoBpm:number;
  ticksPerQuarter:24;
  /** Optional for existing generic scores, retained for every parsed Fermata header. */
  keySignature?:FermataScoreKey;
  meters:readonly Readonly<{tick:number; numerator:2|3|4|6; denominator:4|8}>[];
}>;
export type DecodedMidiScore = Readonly<{
  durationUs: number;
  notes: readonly DecodedMidiNote[];
  fermataTiming?:FermataScoreTiming;
}>;

export type ScoreCheck =
  | {ok: true; value: DecodedMidiScore}
  | {ok: false; reason: string};

const MIN_US = 60_000_000;
const MAX_US = 120_000_000;
const MAX_NOTES = 50_000;
// Conservative *symbolic* continuity gate: notes cannot leave an invented
// minute of empty timeline while claiming a 120s finished composition.
// This does not replace acoustic testing after real MIDI synthesis.
export const MAX_INTERNAL_REST_US = 8_000_000;
/** Shared limit on parts of one original model context. */
export const MAX_FERMATA_SCORE_PARTS = 64;
export const MAX_EDGE_REST_US = 2_000_000;

const inRange = (value: unknown, from: number, through: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) &&
  value >= from && value <= through;

export function fermataTickAtUs(us:number,tempoBpm:number):number{
  return Math.round(us*tempoBpm*24/60_000_000);
}
function verifyFermataTiming(input:unknown,durationUs:number,notes:readonly DecodedMidiNote[]):FermataScoreTiming|null{
  if(!input||typeof input!=="object"||Array.isArray(input))return null;
  const raw=input as Partial<FermataScoreTiming>;
  const {ticksPerQuarter,tempoBpm:bpm,meters:rawMeters,keySignature:rawKey}=raw;
  if(ticksPerQuarter!==24||!inRange(bpm,5,999)||!Array.isArray(rawMeters))return null;
  const meterCount=rawMeters.length;
  if(!inRange(meterCount,1,4096))return null;
  const exact=(us:number)=>Math.abs(Math.round(fermataTickAtUs(us,bpm)*60_000_000/(24*bpm))-us)<=1;
  if(!exact(durationUs)||notes.some(n=>!exact(n.startUs)||!exact(n.endUs)))return null;
  const end=fermataTickAtUs(durationUs,bpm);
  let previous=-1,barTicks=0;
  const meters:FermataScoreTiming["meters"][number][]=[];
  for(let i=0;i<meterCount;i++){
    const entry=rawMeters[i];
    if(!entry||typeof entry!=="object"||Array.isArray(entry))return null;
    const {tick,numerator,denominator}=entry as Partial<FermataScoreTiming["meters"][number]>;
    const m={tick,numerator,denominator};
    if(!inRange(m.tick,0,end-1)||m.tick<=previous||
      !((m.numerator===2||m.numerator===3||m.numerator===4)&&m.denominator===4||m.numerator===6&&m.denominator===8)||
      (previous<0?m.tick!==0:(m.tick-previous)%barTicks!==0))return null;
    previous=m.tick;
    barTicks=m.numerator*96/m.denominator;
    meters.push(Object.freeze({tick:m.tick,numerator:m.numerator,denominator:m.denominator}));
  }
  let keySignature:FermataScoreKey|undefined;
  if(rawKey!==undefined){
    if(!rawKey||typeof rawKey!=="object"||Array.isArray(rawKey))return null;
    const {fifths,mode}=rawKey;
    if(!inRange(fifths,-7,7)||!KEY_MODES.has(mode))return null;
    keySignature=Object.freeze({fifths,mode});
  }
  return Object.freeze({tempoBpm:bpm,ticksPerQuarter:24,meters:Object.freeze(meters),...(keySignature?{keySignature}:{})});
}

// Only this module can register a successfully validated, deeply frozen
// production snapshot. Host-only receipts and arbitrary frozen copies cannot.
const validatedProductionScores=new WeakSet<DecodedMidiScore>();
export function readValidatedDecodedMidiScore(input:unknown):DecodedMidiScore|undefined{
  return input!==null&&typeof input==="object"&&validatedProductionScores.has(input as DecodedMidiScore)?input as DecodedMidiScore:undefined;
}

/** A fresh identity for another playback admission of an already validated,
 * deeply frozen production snapshot. Never trusts foreign/copy/host objects. */
export function forkValidatedDecodedMidiScore(input:unknown):DecodedMidiScore|undefined{
  const prior=readValidatedDecodedMidiScore(input);
  if(!prior)return undefined;
  const next=Object.freeze({durationUs:prior.durationUs,notes:prior.notes,
    ...(prior.fermataTiming?{fermataTiming:prior.fermataTiming}:{})});
  validatedProductionScores.add(next);
  return next;
}
export function validateDecodedMidiScore(input: unknown): ScoreCheck {
  // A new validation still mints a distinct snapshot (adaptive revision
  // ownership relies on that identity). Only the scheduler may reuse it.
  const checked=validateScore(input, MIN_US);
  if(checked.ok)validatedProductionScores.add(checked.value);
  return checked;
}

/** Build-host diagnostics only; never used by the Android playback gate. */
export function validateHostDiagnosticMidiScore(input: unknown): ScoreCheck {
  return validateScore(input, 1_000_000);
}

function validateScore(input:unknown,minUs:number):ScoreCheck {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return {ok:false,reason:"Missing symbolic score"};
  const raw = input as {durationUs?:unknown;notes?:unknown;fermataTiming?:unknown};
  // Capture the same values that will be validated and frozen; do not
  // read caller-controlled accessors a second time after validation.
  const {durationUs,notes,fermataTiming}=raw;
  if (!inRange(durationUs, minUs, MAX_US))
    return {ok:false,reason:minUs===MIN_US?"Score must span 60-120 seconds":"Host diagnostic score must span 1-120 seconds"};
  if (!Array.isArray(notes))
    return {ok:false,reason:"Invalid or unbounded note count"};
  const count=notes.length;
  if (!inRange(count,1,MAX_NOTES))
    return {ok:false,reason:"Invalid or unbounded note count"};

  const verified: DecodedMidiNote[] = [];
  let previousStart = -1;
  let soundingUntil = 0;
  for(let i=0;i<count;i++){
    const entry=notes[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return {ok:false,reason:"Malformed MIDI note"};
    const {track,channel,program,pitch,velocity,startUs,endUs}=entry as Partial<DecodedMidiNote>;
    const n={track,channel,program,pitch,velocity,startUs,endUs};
    if (!inRange(n.track,0,31) || !inRange(n.channel,0,15) ||
        !inRange(n.program,0,127) || !inRange(n.pitch,0,127) ||
        !inRange(n.velocity,1,127) ||
        !inRange(n.startUs,0,durationUs) ||
        !inRange(n.endUs,1,durationUs) ||
        n.startUs >= n.endUs!)
      return {ok:false,reason:"Invalid MIDI note value or duration"};
    // The consumer can schedule notes without sorting huge untrusted arrays.
    if (n.startUs < previousStart)
      return {ok:false,reason:"MIDI note onsets are out of order"};
    if (verified.length === 0 && n.startUs > MAX_EDGE_REST_US)
      return {ok:false,reason:"Score starts with too much silence"};
    // A sustained note on ANY track keeps symbolic music alive; overlapping
    // tracks do not falsely count as separate gaps.
    if (n.startUs > soundingUntil + MAX_INTERNAL_REST_US)
      return {ok:false,reason:"Excessive silent gap in symbolic score"};
    soundingUntil = Math.max(soundingUntil,n.endUs);
    previousStart = n.startUs;
    verified.push(Object.freeze({
      track:n.track,channel:n.channel,program:n.program,
      pitch:n.pitch,velocity:n.velocity,startUs:n.startUs,endUs:n.endUs,
    }));
  }

  if (durationUs - soundingUntil > MAX_EDGE_REST_US)
    return {ok:false,reason:"Score declares a silent tail as finished music"};

  const timing=fermataTiming===undefined?undefined:verifyFermataTiming(fermataTiming,durationUs,verified);
  if(timing===null)return {ok:false,reason:"Invalid original Fermata musical timing"};
  // Copy/freeze so the decoder cannot change an already accepted score
  // while asynchronous native synthesis schedules its notes.
  return {ok:true,value:Object.freeze({
    durationUs:durationUs,notes:Object.freeze(verified),...(timing?{fermataTiming:timing}:{}),
  })};
}
