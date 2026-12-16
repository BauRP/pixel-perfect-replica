/**
 * Symbolic conditioning header for the original haster/Fermata-0.2B-v1.
 * Grammar and enumerations are from the author's model card (tokenizer_v2).
 * This prepares exact TOKEN STRINGS, never invents token IDs, notes or sound.
 *
 * Only the original, hash-verified tokenizer_v2 may turn these strings into
 * numeric IDs. Until MNN inference and a licensed synth work, music is OFF.
 */
import type { MusicRequest } from "./music-preferences";

export type FermataGenre =
  "classical"|"popular"|"jazz"|"folk"|"electronic"|
  "soundtrack"|"world"|"religious"|"unknown";
export type FermataEnsemble =
  "solo"|"duo"|"band"|"chamber"|"orchestral"|"choir"|"other";
export type FermataMode =
  "major"|"minor"|"dorian"|"phrygian"|"lydian"|"mixolydian"|"none";
export type FermataHeader = Readonly<{
  tokens:readonly string[];
  text:string;
  genre:FermataGenre;
  ensemble:FermataEnsemble;
  programs:readonly number[];
  drums:boolean;
  /** Local admission policy only; no new original tokenizer symbols. */
  drumFamilies?:readonly Readonly<{id:string;keys:readonly number[]}>[];
  restrictDrumKeys?:boolean;
  /** Exact corrected GM keys banned by explicit user exclusions. */
  excludedDrumKeys?:readonly number[];
  /** Genre-defining real program(s), required even for automatic plans. */
  requiredPrograms?:readonly number[];
  /** Local admission only: real generated notes must exhibit these techniques. */
  techniques?:readonly Readonly<{kind:"arpeggio"|"sequence";program:number}>[];
}>;
export type FermataHeaderResult =
  | {ok:true;value:FermataHeader}
  | {ok:false;reason:string};
/** UI subgenre actually chosen for this conditioning, not acoustic classification. */
export type FermataConditioningResult =
  | {ok:true;value:FermataHeader;selectedGenreId:string}
  | {ok:false;reason:string};
export type HeaderInput = Readonly<{
  genre:FermataGenre;
  ensemble:FermataEnsemble;
  tempoBpm:number;
  keySignature:number;
  mode:FermataMode;
  numerator:number;
  denominator:2|4|8|16;
  programs:readonly number[];
  drums:boolean;
}>;

const VALID_GENRES:ReadonlySet<string>=new Set([
  "classical","popular","jazz","folk","electronic",
  "soundtrack","world","religious","unknown",
]);
const VALID_ENSEMBLES:ReadonlySet<string>=new Set([
  "solo","duo","band","chamber","orchestral","choir","other",
]);
const VALID_MODES:ReadonlySet<string>=new Set([
  "major","minor","dorian","phrygian","lydian","mixolydian","none",
]);
const validInt=(n:unknown,lo:number,hi:number):n is number=>
  typeof n==="number" && Number.isSafeInteger(n) && n>=lo && n<=hi;
// GM 52-55 are choir/synth voices. Instrumental-only SoundWorld must not
// quietly add a voice imitation even if the checkpoint supports it.
const VOICE_PROGRAMS=new Set([52,53,54,55]);

/** Explicit original Fermata header, with no guessed BPE IDs. */
export function createFermataHeader(input:HeaderInput):FermataHeaderResult {
  if(!VALID_GENRES.has(input.genre) || !VALID_ENSEMBLES.has(input.ensemble) ||
     input.ensemble==="choir" || !VALID_MODES.has(input.mode))
    return {ok:false,reason:"Недопустимый жанр, ансамбль или вокальная партия"};
  if(!validInt(input.tempoBpm,5,999) || !validInt(input.keySignature,-7,7) ||
     !validInt(input.numerator,1,32) || ![2,4,8,16].includes(input.denominator))
    return {ok:false,reason:"Неверный темп, тональность или размер Fermata"};
  if(!Array.isArray(input.programs) || input.programs.length>16 ||
     input.programs.some(p=>!validInt(p,0,127)||VOICE_PROGRAMS.has(p)) ||
     typeof input.drums!=="boolean")
    return {ok:false,reason:"Недопустимые инструменты или вокальная партия"};
  const programs=[...new Set(input.programs)];
  // GM has fifteen melodic transport channels; channel 9 is reserved
  // for percussion even when the current composition has no drums.
  if(programs.length>15)
    return {ok:false,reason:"Fermata поддерживает не более 15 независимых мелодических партий"};
  if(programs.length===0 && !input.drums)
    return {ok:false,reason:"Для инструментальной музыки нужна хотя бы одна партия"};
  const tokens=[
    "<BOS>",`<GENRE_${input.genre}>`,`<ENSEMBLE_${input.ensemble}>`,
    `<TEMPO_${input.tempoBpm}>`,`<KEY_${input.keySignature}:${input.mode}>`,
    `<METER_${input.numerator}/${input.denominator}>`,"<PLAN>",
    ...programs.map(p=>`<TRACK_${p}>`),
    ...(input.drums?["<DRUM_TRACK>"]:[]),"<PLAN_END>",
  ];
  return {ok:true,value:Object.freeze({
    tokens:Object.freeze(tokens),text:tokens.join(" "),
    genre:input.genre,ensemble:input.ensemble,
    programs:Object.freeze(programs),drums:input.drums,
  })};
}

/** Coarse genre mapping, NOT a claim that all 150 app genres are tokenized by
 * Fermata. The original checkpoint supports only the nine labels above. */
const COARSE_GENRE:Readonly<Record<string,FermataGenre>>={
  g01:"popular",g02:"electronic",g03:"popular",g04:"popular",
  g05:"popular",g06:"jazz",g07:"popular",g08:"classical",
  g09:"soundtrack",g10:"electronic",g11:"electronic",g12:"folk",
  g13:"world",g14:"world",g15:"world",
};

/** Explicit GM mappings only. An unmatched instrument (e.g. dombyra,
 * kobyz) must never be silently replaced with piano or violin. */
const GM_BY_ID:Readonly<Record<string,number|"drums">>={
  "i1-01":0,   // concert grand piano
  "i1-02":0,   // acoustic piano
  "i1-03":4,   // electric piano
  "i1-04":19,  // church organ
  "i1-05":6,   // harpsichord
  "i1-06":4,   // Rhodes / electric piano 1
  "i1-07":5,   // electric piano 2
  "i2-01":81,  // GM Lead 2 (sawtooth); one disclosed synth timbre, not analog hardware
  "i2-03":38,  // synth bass 1
  "i2-04":89,  // warm pad
  "i2-05":81,  // arpeggio on saw lead, only when actual note pattern qualifies
  "i2-06":80,  // repeated sequence on square lead, pattern required
  "i2-07":118, // GM Synth Drum, pitched synth percussion, not an electronic kit
  "i3-01":25,  // acoustic steel guitar
  "i3-02":27,  // clean electric guitar
  "i3-03":24,  // classical nylon guitar
  "i3-04":33,  // fingered electric bass
  "i4-01":40,  // violin
  "i4-02":41,  // viola
  "i4-03":42,  // cello
  "i4-04":43,  // double bass
  "i4-05":46,  // orchestral harp
  "i4-07":105, // banjo
  "i5-01":"drums",
  "i5-02":"drums", "i5-03":"drums", "i5-04":"drums", "i5-05":"drums",
  "i5-06":"drums", "i5-07":"drums", "i5-08":"drums", "i5-10":"drums",
  "i6-01":65,  // alto saxophone
  "i6-02":56,  // trumpet
  "i6-03":57,  // trombone
  "i6-04":60,  // French horn
  "i6-05":58,  // tuba
  "i6-06":73,  // flute
  "i6-07":71,  // clarinet
  "i6-08":68,  // oboe
  "i6-09":70,  // bassoon
  "i6-10":22,  // harmonica
  "i7-01":48,  // string ensemble
  "i7-03":47,  // timpani
  "i7-05":9,   // glockenspiel
  "i7-06":13,  // xylophone
  "i8-03":104, // sitar
  "i8-05":107, // koto
  "i8-07":106, // shamisen
  "i8-08":21,  // accordion
  "i8-09":109, // bagpipe
  "@gm-shakuhachi":77, // private genre plan part, never a new catalog instrument
};
/** Standard GM percussion keys, after the original codec's drum correction.
 * The model has only DRUM_TRACK, so these are conditional admission choices,
 * not direct conditioning tokens or guaranteed generation of a family. */
const DRUM_FAMILY_KEYS:Readonly<Record<string,readonly number[]>>=Object.freeze({
  "i5-02":Object.freeze([35,36]), // kick
  "i5-03":Object.freeze([38,40]), // snare
  "i5-04":Object.freeze([41,43,45,47,48,50]), // toms
  "i5-05":Object.freeze([49,51,52,53,55,57,59]), // cymbals
  "i5-06":Object.freeze([42,44,46]), // hi-hat
  "i5-07":Object.freeze([62,63,64]), // congas
  "i5-08":Object.freeze([60,61]), // bongos
  "i5-10":Object.freeze([70]), // maracas
});
export function hasConditionalFermataDrumMapping(id:string):boolean{
  return Object.prototype.hasOwnProperty.call(DRUM_FAMILY_KEYS,id);
}
/** A conditional ensemble is a disclosed group of real existing GM parts,
 * not a synthetic orchestra patch. Every member must occur in the score. */
const ENSEMBLE_PARTS:Readonly<Record<string,readonly string[]>>=Object.freeze({
  "i7-02":Object.freeze(["i6-02","i6-03","i6-05","i6-07","i6-06"]), // trumpet, trombone, tuba, clarinet, flute
  "i7-04":Object.freeze(["i7-03","i7-05","i7-06"]), // timpani, glockenspiel, xylophone
});
const SYNTH_TECHNIQUES=Object.freeze({
  "i2-05":Object.freeze({kind:"arpeggio" as const,program:81}),
  "i2-06":Object.freeze({kind:"sequence" as const,program:80}),
});
export function hasConditionalFermataTechniqueMapping(id:string):boolean{
  return Object.prototype.hasOwnProperty.call(SYNTH_TECHNIQUES,id);
}
export function hasConditionalFermataEnsembleMapping(id:string):boolean{
  return Object.prototype.hasOwnProperty.call(ENSEMBLE_PARTS,id);
}
const expandEnsembleParts=(ids:readonly string[])=>[...new Set(ids.flatMap(id=>
  hasConditionalFermataEnsembleMapping(id)?ENSEMBLE_PARTS[id]!: [id]))];
/** Whether this catalog entry has an explicit model-compatible mapping; not proof of actual audio playback. */
export function hasFermataInstrumentMapping(id:string):boolean {
  return hasConditionalFermataEnsembleMapping(id)||
    (id!=="@gm-shakuhachi"&&Object.prototype.hasOwnProperty.call(GM_BY_ID,id));
}
/** Optional style guidance using original modal tokens, not a claim of
 * acoustic genre recognition. Explicit mood and live scene modes win. */
const SUBGENRE_MODE:Readonly<Partial<Record<string,FermataMode>>>=Object.freeze({
  "g13-s04":"minor",
  "g13-s05":"phrygian",
  "g13-s08":"lydian",
  // Curated profiles, not acoustic genre guarantees.
  "g01-s02":"major",
  "g01-s03":"lydian",
  "g01-s05":"mixolydian",
  "g01-s06":"phrygian",
  "g01-s07":"dorian",
  "g02-s02":"dorian",
  "g02-s03":"lydian",
  "g02-s04":"minor",
  "g02-s05":"phrygian",
  "g02-s06":"major",
  "g03-s02":"minor",
  "g03-s04":"dorian",
  "g03-s06":"lydian",
  "g03-s07":"phrygian",
  "g03-s08":"mixolydian",
  "g04-s02":"dorian",
  "g04-s03":"minor",
  "g04-s04":"major",
  "g04-s05":"mixolydian",
  "g04-s06":"lydian",
  "g05-s02":"major",
  "g05-s04":"lydian",
  "g05-s05":"mixolydian",
  "g05-s06":"dorian",
  "g05-s07":"phrygian",
  "g11-s02":"dorian",
  "g11-s03":"minor",
  "g11-s05":"major",
  "g11-s06":"lydian",
  "g11-s08":"mixolydian",
  "g06-s02":"minor", // minor bebop profile
  "g06-s03":"major", // cool jazz profile
  "g06-s05":"dorian", // modal jazz
  "g06-s06":"mixolydian", // fusion profile
  "g06-s07":"lydian", // jazz bossa profile
  "g08-s02":"major", // classical period profile
  "g08-s03":"minor", // romantic profile
  "g08-s04":"phrygian", // contemporary classical profile
  "g08-s08":"lydian", // minimalist profile
  "g07-s01":"mixolydian", // delta blues
  "g07-s03":"minor", // minor electric blues profile
  "g07-s07":"dorian", // modal blues-rock profile
  "g07-s08":"major", // piano blues
  "g09-s03":"minor", // suspense
  "g09-s05":"lydian", // bright fantasy score profile
  "g09-s06":"major", // documentary score profile
  "g09-s07":"dorian", // atmospheric score profile
  "g10-s01":"minor", // dark ambient
  "g10-s05":"major", // meditative ambient
  "g10-s07":"lydian", // new age
  "g15-s05":"phrygian", // flamenco
  "g04-s08":"major",
  "g07-s05":"phrygian",
  "g07-s06":"mixolydian",
  "g07-s09":"minor",
  "g08-s06":"minor",
  "g08-s07":"mixolydian",
  "g08-s09":"major",
  "g09-s08":"minor",
  "g09-s09":"major",
  "g11-s09":"major",
  "g12-s02":"major",
  "g12-s05":"mixolydian",
  "g12-s07":"minor",
  "g12-s08":"dorian",
  "g15-s02":"major",
  "g15-s03":"mixolydian",
  "g15-s04":"minor",
  "g15-s06":"minor",
  "g15-s07":"dorian",
  "g15-s08":"lydian",
  "g15-s09":"dorian",
  "g01-s08":"minor",
  "g01-s09":"major",
  "g03-s05":"dorian",
  "g03-s09":"mixolydian",
  "g04-s09":"minor",
  "g05-s08":"mixolydian",
  "g02-s07":"minor",
  "g02-s08":"dorian",
  "g02-s09":"phrygian",
  "g10-s03":"lydian",
  "g10-s04":"dorian",
  "g10-s06":"mixolydian",
  "g10-s08":"phrygian",
  "g10-s09":"minor",
  "g11-s04":"mixolydian",
  "g06-s04":"minor",
  "g06-s08":"dorian",
  "g06-s09":"major",
});
// Style-biased original meter tokens, not a requirement for every song in a genre.
// Quarter-note BPM remains the user's chosen tempo; mood/scene still override mode.
type StyleMeter=readonly [2|3|4|6,4|8];
const SUBGENRE_METER:Readonly<Partial<Record<string,StyleMeter>>>=Object.freeze({
  "g13-s04":Object.freeze([3,4] as const),
  "g13-s08":Object.freeze([6,8] as const),
  "g01-s06":Object.freeze([3,4] as const),
  "g05-s04":Object.freeze([2,4] as const),
  "g11-s02":Object.freeze([3,4] as const),
  "g10-s07":Object.freeze([2,4] as const),
  "g10-s05":Object.freeze([2,4] as const),
  "g11-s03":Object.freeze([2,4] as const),
  "g01-s03":Object.freeze([6,8] as const),
  "g05-s07":Object.freeze([6,8] as const),
  "g04-s02":Object.freeze([3,4] as const),
  "g05-s02":Object.freeze([2,4] as const),
  "g11-s05":Object.freeze([6,8] as const),
  "g11-s06":Object.freeze([3,4] as const),
  "g11-s08":Object.freeze([6,8] as const),
  "g11-s01":Object.freeze([6,8] as const),
  "g04-s06":Object.freeze([3,4] as const),
  "g04-s07":Object.freeze([6,8] as const),
  "g04-s08":Object.freeze([6,8] as const),
  "g05-s03":Object.freeze([6,8] as const),
  "g05-s09":Object.freeze([3,4] as const),
  "g07-s04":Object.freeze([6,8] as const),
  "g07-s06":Object.freeze([2,4] as const),
  "g07-s09":Object.freeze([6,8] as const),
  "g08-s05":Object.freeze([3,4] as const),
  "g08-s06":Object.freeze([3,4] as const),
  "g08-s09":Object.freeze([3,4] as const),
  "g09-s02":Object.freeze([6,8] as const),
  "g09-s04":Object.freeze([3,4] as const),
  "g09-s08":Object.freeze([6,8] as const),
  "g09-s09":Object.freeze([6,8] as const),
  "g11-s07":Object.freeze([3,4] as const),
  "g11-s09":Object.freeze([3,4] as const),
  "g12-s03":Object.freeze([6,8] as const),
  "g12-s06":Object.freeze([3,4] as const),
  "g12-s07":Object.freeze([6,8] as const),
  "g12-s09":Object.freeze([2,4] as const),
  "g15-s01":Object.freeze([2,4] as const),
  "g15-s04":Object.freeze([2,4] as const),
  "g15-s05":Object.freeze([3,4] as const),
  "g15-s09":Object.freeze([6,8] as const),
  "g01-s04":Object.freeze([2,4] as const),
  "g01-s08":Object.freeze([3,4] as const),
  "g01-s09":Object.freeze([3,4] as const),
  "g03-s05":Object.freeze([6,8] as const),
  "g03-s09":Object.freeze([3,4] as const),
  "g04-s09":Object.freeze([2,4] as const),
  "g05-s08":Object.freeze([6,8] as const),
  "g02-s07":Object.freeze([6,8] as const),
  "g02-s08":Object.freeze([2,4] as const),
  "g02-s09":Object.freeze([2,4] as const),
  "g10-s03":Object.freeze([6,8] as const),
  "g10-s04":Object.freeze([6,8] as const),
  "g10-s06":Object.freeze([3,4] as const),
  "g10-s08":Object.freeze([6,8] as const),
  "g10-s09":Object.freeze([3,4] as const),
  "g06-s04":Object.freeze([6,8] as const),
  "g06-s08":Object.freeze([2,4] as const),
  "g06-s09":Object.freeze([3,4] as const),
});
const DEFAULT_METER:StyleMeter=Object.freeze([4,4] as const);
const meterFor=(id:string):StyleMeter=>SUBGENRE_METER[id]??DEFAULT_METER;
// Automatic instrument-defined plans require their named original GM part.
// Explicit favorites are a deliberate alternative, never a silent replacement.
const REQUIRED_BASELINE_PART:Readonly<Partial<Record<string,string>>>=Object.freeze({
  "g13-s04":"i8-05", // koto
  "g13-s05":"@gm-shakuhachi",
  "g13-s08":"i8-03", // sitar raga baseline
  "g15-s04":"i8-08", // accordion tango baseline
  "g15-s05":"i3-03", // nylon guitar flamenco baseline
  "g08-s06":"i1-01", // solo piano
  "g07-s08":"i1-01", // piano blues
  "g12-s06":"i3-03", // fingerstyle guitar baseline
});
const DEFAULT_INSTRUMENTS:Readonly<Record<FermataGenre,readonly string[]>>={
  popular:["i1-01","i3-04","i5-01"],
  electronic:["i1-03","i3-04","i5-01"],
  jazz:["i1-01","i3-04","i5-01"],
  classical:["i1-01","i4-01","i4-03"],
  soundtrack:["i7-01","i4-03","i1-01"],
  // No authentic GM map for folk/ethnic instruments such as dombyra/kobyz.
  // Never substitute a piano/violin behind the user’s back.
  folk:[],
  world:[],
  religious:[],
  unknown:[],
};

// Distinct supported baseline instrument ensembles. These are original GM
// combinations, not new model genre tokens or proof of stylistic fidelity.
const DISTINCT_BASELINE_ENSEMBLES:Readonly<Record<string,readonly string[]>>={
  "g01-s02":["i3-01","i1-03","i3-04","i4-01","i5-01"],
  "g01-s03":["i2-04","i3-02","i1-03","i5-01"],
  "g01-s04":["i2-03","i1-03","i2-04","i5-01"],
  "g01-s05":["i2-03","i1-01","i5-01"],
  "g01-s06":["i1-01","i4-05","i7-01","i5-01"],
  "g01-s07":["i1-03","i3-02","i6-01","i3-04","i5-01"],
  "g01-s08":["i3-01","i1-03","i5-01"],
  "g01-s09":["i1-01","i7-01","i3-04","i5-01"],
  "g03-s01":["i1-01","i2-03","i6-01","i5-01"],
  "g03-s02":["i2-03","i2-04","i5-01"],
  "g03-s04":["i1-01","i6-01","i4-04","i5-01"],
  "g03-s05":["i1-03","i2-03","i5-01"],
  "g03-s06":["i2-04","i1-03","i5-01"],
  "g03-s07":["i2-04","i4-03","i3-04","i5-01"],
  "g03-s08":["i2-03","i3-02","i5-01"],
  "g03-s09":["i1-01","i3-02","i5-01"],
  "g04-s01":["i1-03","i3-04","i2-03","i5-01"],
  "g04-s02":["i1-07","i3-04","i3-01","i5-01"],
  "g04-s03":["i2-04","i1-07","i3-02","i5-01"],
  "g04-s04":["i1-03","i4-05","i3-04"],
  "g04-s06":["i2-03","i1-07","i6-01","i5-01"],
  "g04-s07":["i1-03","i6-01","i2-04","i3-04"],
  "g04-s08":["i1-04","i6-02","i3-04","i5-01"],
  "g04-s09":["i1-07","i6-01","i4-04","i5-01"],
  "g06-s05":["i1-01","i4-04","i6-01"],
  "g06-s06":["i1-03","i3-02","i2-03","i5-01"],
  "g06-s08":["i1-03","i1-04","i3-04","i5-01"],
  "g06-s09":["i1-01","i6-07","i4-04"],
  "g07-s03":["i3-02","i3-04","i6-10","i1-01","i5-01"],
  "g07-s05":["i3-02","i6-10","i5-01"],
  "g07-s06":["i6-02","i6-01","i3-04","i5-01"],
  "g07-s07":["i3-02","i1-04","i3-04","i6-10","i5-01"],
  "g07-s09":["i1-07","i3-02","i3-04","i5-01"],
  "g08-s04":["i1-01","i4-02","i4-03","i7-05"],
  "g08-s09":["i1-01","i7-01","i4-03"],
  "g09-s01":["i7-01","i4-03","i6-04","i1-01"],
  "g09-s06":["i1-01","i3-01","i4-03"],
  "g09-s07":["i2-04","i7-01","i4-03"],
  "g09-s08":["i2-03","i7-01","i7-03","i5-01"],
  "g09-s09":["i7-01","i6-04","i6-02","i7-03","i5-01"],
  "g11-s01":["i2-04","i3-03","i1-03"],
  "g11-s02":["i1-03","i3-04","i6-06","i5-01"],
  "g11-s03":["i1-03","i3-01","i3-04","i5-01"],
  "g11-s04":["i1-03","i6-01","i3-04"],
  "g11-s05":["i3-03","i1-01","i3-04"],
  "g11-s06":["i2-04","i1-07","i2-03"],
  "g11-s08":["i1-03","i2-04","i3-02","i3-04"],
  "g11-s09":["i4-05","i2-04","i4-01"],
  "g12-s02":["i3-01","i1-03","i4-01"],
  "g12-s05":["i3-01","i4-07","i6-10"],
  "g12-s07":["i3-03","i4-01","i4-03"],
  "g12-s08":["i3-01","i6-06","i3-04","i5-01"],
  "g12-s09":["i3-01","i4-07","i3-04","i5-01"],
};

function defaultsFor(id:string):readonly string[]{
    const distinct=DISTINCT_BASELINE_ENSEMBLES[id];
    if(distinct)return distinct;
    if(id.startsWith("g12-")&&id!=="g12-s04"&&id!=="g12-s03"&&id!=="g12-s06")return ["i3-01","i3-03","i4-07"];
    if(id==="g13-s04")return ["i8-05"]; // Japanese koto
    if(id==="g13-s05")return ["@gm-shakuhachi"]; // GM Shakuhachi, not concert flute
    if(id==="g13-s08")return ["i8-03"]; // Indian sitar
    if(id==="g08-s06")return ["i1-01"]; // solo piano
    if(id==="g05-s02")return ["i3-02","i3-01","i3-04","i5-01"]; // indie rock
    if(id==="g05-s03")return ["i3-01","i1-03","i3-04","i5-01"]; // soft rock
    if(id==="g05-s04")return ["i3-02","i2-04","i4-03","i5-01"]; // post-rock
    if(id==="g05-s05")return ["i3-02","i1-04","i3-04","i5-01"]; // classic rock
    if(id==="g05-s06")return ["i3-02","i1-04","i2-04","i5-01"]; // psychedelic rock
    if(id==="g05-s07")return ["i3-02","i1-01","i2-03","i5-01"]; // progressive rock
    if(id==="g05-s08")return ["i3-02","i3-04","i1-03","i5-01"]; // surf rock
    if(id==="g05-s09")return ["i3-01","i4-07","i3-04","i5-01"]; // folk rock
    if(id.startsWith("g05-"))return ["i3-02","i3-04","i5-01"]; // alternative rock
    if(id==="g10-s01")return ["i2-04","i4-03"]; // dark ambient
    if(id==="g10-s02")return ["i2-04"]; // drone ambient
    if(id==="g10-s03")return ["i2-04","i6-06"]; // nature ambient
    if(id==="g10-s04")return ["i2-04","i7-01"]; // space ambient
    if(id==="g10-s05")return ["i2-04","i4-05"]; // meditative ambient
    if(id==="g10-s07")return ["i1-01","i4-05","i2-04"]; // new age
    if(id==="g10-s08")return ["i2-04","i2-03"]; // electronic ambient
    if(id==="g10-s09")return ["i2-04","i7-01","i4-03"]; // cinematic ambient
    if(id.startsWith("g10-"))return ["i2-04","i1-03"]; // atmospheric ambient
    if(id==="g15-s01")return ["i3-03","i3-04","i5-01","i6-06"]; // samba ensemble
    if(id==="g15-s06")return ["i1-03","i2-03","i5-01"]; // instrumental reggaeton
    if(id==="g15-s07")return ["i3-02","i3-04","i6-01","i5-01"]; // afrobeat ensemble
    if(id==="g15-s08")return ["i3-02","i3-04","i6-02","i5-01"]; // highlife ensemble
    if(id==="g15-s09")return ["i3-02","i3-04","i5-01"]; // desert blues guitar ensemble
    if(id==="g15-s02")return ["i3-03","i3-04","i5-01"]; // bossa nova
    if(id==="g06-s07")return ["i3-03","i6-01","i3-04","i5-01"]; // jazz bossa nova
    if(id==="g06-s01")return ["i6-01","i1-01","i3-04","i5-01"]; // swing
    if(id==="g06-s02")return ["i6-02","i6-01","i4-04","i5-01"]; // bebop
    if(id==="g06-s04")return ["i6-01","i1-03","i3-04","i5-01"]; // smooth jazz
    if(id==="g09-s03")return ["i4-03","i7-03","i7-01"]; // suspense
    if(id==="g09-s04")return ["i1-01","i4-03","i7-01"]; // dramatic film score
    if(id==="g09-s05")return ["i4-05","i6-06","i7-01"]; // fantasy score
    if(id==="g03-s03")return ["i1-03","i3-04","i5-01"]; // lo-fi hip-hop
    if(id==="g04-s05")return ["i3-02","i3-04","i6-01","i5-01"]; // funk
    if(id==="g12-s06")return ["i3-03"]; // acoustic fingerstyle
    // Distinct compatible ensembles, not new model genre tokens.
    if(id==="g02-s02")return ["i1-03","i2-03","i2-04","i5-01"]; // deep house
    if(id==="g02-s03")return ["i1-03","i2-04","i5-01"]; // progressive house
    if(id==="g02-s05")return ["i2-03","i2-04","i1-01","i5-01"]; // melodic techno
    if(id==="g02-s08")return ["i3-04","i2-03","i5-01"]; // breakbeat
    if(id==="g02-s04")return ["i2-03","i5-01"]; // techno: synth bass and kit
    if(id==="g02-s06")return ["i2-04","i2-03","i5-01"]; // trance: pad and synth bass
    if(id==="g02-s09")return ["i2-03","i1-03","i5-01"]; // drum and bass: bass, keys, kit
    if(id==="g02-s07")return ["i2-04","i3-04","i1-03"]; // downtempo
    if(id==="g08-s02")return ["i1-01","i4-01","i4-02","i4-03"]; // classical chamber
    if(id==="g08-s08")return ["i1-01","i4-01"]; // minimalism
    if(id==="g08-s03")return ["i1-01","i4-01","i4-03"]; // romantic
    if(id==="g07-s01")return ["i3-01","i6-10"]; // delta blues
    if(id==="g07-s02")return ["i3-02","i6-10","i3-04","i5-01"]; // Chicago blues
    if(id==="g07-s04")return ["i3-01","i6-10","i4-04"]; // acoustic blues
    if(id==="g15-s03")return ["i1-01","i6-02","i3-04","i5-01"]; // instrumental salsa
    if(id==="g08-s07")return ["i7-01","i6-04","i7-03"]; // symphonic
    if(id==="g11-s07")return ["i3-03","i4-05"]; // soft acoustic
    if(id==="g12-s03")return ["i8-09","i3-01"]; // Celtic folk
    if(id==="g06-s03")return ["i6-02","i1-01","i4-04","i5-01"]; // cool jazz
    if(id==="g08-s01")return ["i1-05","i4-01","i4-03"]; // baroque
    if(id==="g08-s05")return ["i4-01","i4-02","i4-03"]; // chamber
    if(id==="g07-s08")return ["i1-01"]; // piano blues
    if(id==="g09-s02")return ["i7-01","i6-02","i7-03"]; // orchestral epic
    if(id==="g12-s04")return ["i4-07","i3-01","i3-04"]; // bluegrass
    if(id==="g15-s04")return ["i8-08"]; // tango accordion
    if(id==="g15-s05")return ["i3-03"]; // flamenco guitar
    return DEFAULT_INSTRUMENTS[COARSE_GENRE[id.slice(0,3)]!]??[];
}
/** Baseline catalog support, before user exclusions/favorites. Never proof of actual playback. */
export function hasFermataDefaultArrangement(id:string):boolean {
  return /^g(0[1-9]|1[0-5])-s0[1-9]$/.test(id)&&defaultsFor(id).some(part=>Object.prototype.hasOwnProperty.call(GM_BY_ID,part));
}

/** Compiles actual app preferences into a VALID Fermata conditioning header.
 * Hard dislikes always win, including aliases sharing a GM program and
 * percussion sub-instruments. Soft dislikes remain last-resort options.
 * A favorite with no faithful GM mapping fails instead of faking its sound. */
export function buildFermataConditioning(request:Readonly<MusicRequest>,sequenceIndex=0):FermataConditioningResult {
  if(!Number.isSafeInteger(sequenceIndex)||sequenceIndex<0)
    return {ok:false,reason:"Некорректный номер композиции"};
  if(request.instrumental!==true)
    return {ok:false,reason:"SoundWorld AR запрещает вокальную генерацию"};
  if(!validInt(request.compositionBpm,5,999))
    return {ok:false,reason:"Темп не поддерживается Fermata"};
  const allowed=request.genreCandidates.filter(id=>/^g(0[1-9]|1[0-5])-s0[1-9]$/.test(id));
  const excluded=new Set(request.excludedGenres);
  const permitted=allowed.filter(id=>!excluded.has(id) && !excluded.has(id.slice(0,3)));
  if(permitted.length===0)return {ok:false,reason:"Все разрешённые направления исключены"};
  const weak=new Set(request.deemphasizedGenres);
  const emph=new Set(request.emphasizedGenres);
  const notWeak=permitted.filter(id=>!weak.has(id) && !weak.has(id.slice(0,3)));
  // Rotate distinct model-supported genre families, not every UI subgenre
  // with the same coarse token. Familiar keeps favorite/history priority.
  const strongIds=new Set(notWeak);
  const weakGenres=permitted.filter(id=>!strongIds.has(id));
  // Preserve the actual history ranking, not the catalog ordering of
  // favorited genres. No favorite may override exclusions or soft dislikes.
  const rank=(pool:readonly string[])=>{
    const ids=new Set(pool);
    return [
      ...[...emph].filter(id=>ids.has(id)),
      ...pool.filter(id=>!emph.has(id)),
    ];
  };
  const exclusions=new Set(request.excludedInstruments);
  const excludedPrograms=new Set(expandEnsembleParts([...exclusions]).map(id=>GM_BY_ID[id])
    .filter((p):p is number=>typeof p==="number"));
  if(exclusions.has("i2-01")||exclusions.has("i2-02")){
    excludedPrograms.add(38);excludedPrograms.add(89);excludedPrograms.add(81);excludedPrograms.add(80);excludedPrograms.add(118);
  }
  // A broad flute exclusion also bans the genre-only Japanese flute.
  if(exclusions.has("i6-06")||exclusions.has("i7-02"))excludedPrograms.add(77);
  // A known exact family can be excluded independently when the user
  // explicitly requests percussion. Automatic plans retain the conservative
  // kit-wide exclusion, and unknown/whole-kit exclusions always ban the kit.
  const explicit=request.preferredInstruments.length>0;
  const expandedFavorites=expandEnsembleParts(request.preferredInstruments);
  const explicitPercussion=expandedFavorites.some(id=>GM_BY_ID[id]==="drums");
  const excludedDrumKeys=Object.freeze([...new Set([...exclusions]
    .flatMap(id=>DRUM_FAMILY_KEYS[id]??[]))].sort((a,b)=>a-b));
  const kitExcluded=[...exclusions].some(id=>id==="i2-07"||id==="i7-04"||
    (/^i5-(0[1-9]|1[01])$/.test(id)&&
      (!explicitPercussion||!hasConditionalFermataDrumMapping(id))));
  if(kitExcluded)excludedPrograms.add(118);
  const canUse=(id:string)=>{
    const program=GM_BY_ID[id];
    return !exclusions.has(id)&&program!==undefined&&
      (program==="drums"?!kitExcluded:!excludedPrograms.has(program));
  };
  // Use the same actual GM plan for diversity and for the final header.
  // Excluded instruments, aliases and explicit favorites can make different
  // UI subgenres identical to the model; do not spend separate turns on them.
  const selectedDrumFamilies=[...new Set(request.preferredInstruments.filter(hasConditionalFermataDrumMapping))];
  const bannedKeys=new Set(excludedDrumKeys);
  // Never accept a contradictory exact choice or an unresolvable kit ban.
  if(selectedDrumFamilies.length&&(kitExcluded||selectedDrumFamilies.some(id=>
    DRUM_FAMILY_KEYS[id]!.some(key=>bannedKeys.has(key)))))
    return {ok:false,reason:"Выбранные ударные конфликтуют с исключением барабанной установки или её частей"};
  if(explicit&&request.preferredInstruments.some(id=>!hasFermataInstrumentMapping(id)))
    return {ok:false,reason:"Любимый инструмент не имеет подтверждённого соответствия General MIDI"};
  // Reserve all members of each selected ensemble, not a single alias.
  // A conflicting exclusion or impossible six-part budget is reported before
  // native inference instead of silently dropping selected ensemble members.
  const selectedEnsembles=request.preferredInstruments.filter(hasConditionalFermataEnsembleMapping);
  if(selectedEnsembles.some(id=>exclusions.has(id)))
    return {ok:false,reason:"Выбранный ансамбль исключён"};
  const requiredEnsembleParts=expandEnsembleParts(selectedEnsembles);
  if(requiredEnsembleParts.some(part=>!canUse(part)))
    return {ok:false,reason:"Выбранный ансамбль содержит исключённый инструмент"};
  const selectedTechniques=[...new Set(request.preferredInstruments.filter(hasConditionalFermataTechniqueMapping))];
  const electronicDrum=request.preferredInstruments.includes("i2-07");
  const requiredElectronicParts=[...selectedTechniques,...(electronicDrum?["i2-07"]:[])];
  if(requiredElectronicParts.some(part=>!canUse(part)))
    return {ok:false,reason:"Выбранная электронная партия конфликтует с исключённым инструментом"};
  const requiredEnsemblePrograms=new Set([...requiredEnsembleParts,...requiredElectronicParts].map(part=>GM_BY_ID[part]));
  const mandatoryCount=requiredEnsemblePrograms.size+Number(selectedDrumFamilies.length>0);
  const availableOptional=expandedFavorites.some(part=>canUse(part)&&
    !requiredEnsemblePrograms.has(GM_BY_ID[part])&&
    !(selectedDrumFamilies.length>0&&GM_BY_ID[part]==="drums"));
  if(mandatoryCount>6||(mandatoryCount===6&&availableOptional))
    return {ok:false,reason:"Выбранные ансамбли и ударные не оставляют места для остальных любимых инструментов (до 6 партий)"};
  const effects=new Set(request.directorEffects);
  const weakInstruments=new Set(expandEnsembleParts(request.deemphasizedInstruments));
  const weakPrograms=new Set([...weakInstruments].map(id=>GM_BY_ID[id]).filter(p=>p!==undefined));
  const plans=new Map<string,{programs:number[];drums:boolean}>();
  const partsFor=(id:string)=>{
    // Explicit favorites have exactly the same admitted parts for every
    // selected genre. Reuse only within this request/sequence.
    const planKey=explicit?"explicit-favorites":id;
    const cached=plans.get(planKey);
    if(cached)return cached;
    let automatic=explicit?[]:[...defaultsFor(id)];
    if(automatic.length>0){
      if(effects.has("accent-step-percussion")&&!automatic.includes("i5-01"))
        automatic.push("i5-01");
      if(effects.has("soften-arrangement")||effects.has("sparser-arrangement")){
        const reduced=automatic.filter(part=>part!=="i5-01"||effects.has("accent-step-percussion"));
        if(reduced.some(canUse))automatic=reduced;
      }
      // Quiet reduces melodic layers as well; rain keeps the melodic arrangement.
      if(effects.has("sparser-arrangement")){
        const firstMelodic=automatic.find(part=>part!=="i5-01"&&canUse(part));
        if(firstMelodic)automatic=automatic.filter(part=>part===firstMelodic||part==="i5-01");
      }
      if(effects.has("wind-air")&&!automatic.includes("i2-04"))automatic.push("i2-04");
      if(effects.has("brighter-melody")&&!automatic.includes("i6-06"))
        automatic.push("i6-06");
      if(effects.has("deeper-pads")&&!automatic.includes("i2-04"))
        automatic.push("i2-04");
    }
    const permittedInstruments=(explicit?expandedFavorites:automatic).filter(canUse);
    // Rotate six distinct confirmed GM parts, not duplicate UI aliases.
    const distinctParts=permittedInstruments.filter((part,i,all)=>
      all.findIndex(other=>GM_BY_ID[other]===GM_BY_ID[part])===i);
    // Specific drum families are a per-composition contract. Reserve one
    // of the existing six slots, then rotate the five melodic slots fairly.
    // Otherwise a family near the end of a long favorite list disappears.
    const mandatoryDrum=explicit&&selectedDrumFamilies.length
      ?distinctParts.find(part=>GM_BY_ID[part]==="drums"):undefined;
    const mandatoryMelodic=explicit?distinctParts.filter(part=>requiredEnsemblePrograms.has(GM_BY_ID[part])):[];
    const rotatable=distinctParts.filter(part=>
      !requiredEnsemblePrograms.has(GM_BY_ID[part])&&(!mandatoryDrum||GM_BY_ID[part]!=="drums"));
    const slots=6-mandatoryMelodic.length-Number(Boolean(mandatoryDrum));
    const offset=slots>0&&rotatable.length>slots?(sequenceIndex*slots)%rotatable.length:0;
    const rotated=[...rotatable.slice(offset),...rotatable.slice(0,offset)];
    const preferredParts=permittedInstruments.filter(part=>{
      const program=GM_BY_ID[part];
      return program!==undefined&&!weakInstruments.has(part)&&!weakPrograms.has(program);
    });
    const softParts=permittedInstruments.filter(part=>!preferredParts.includes(part));
    const prioritized=explicit?[...mandatoryMelodic,...rotated.slice(0,slots),...(mandatoryDrum?[mandatoryDrum]:[])]:
      preferredParts.length===0||sequenceIndex%4===3?[...preferredParts,...softParts]:preferredParts;
    // Keep the defining part even when a scene or a soft dislike would
    // otherwise drop it. Hard exclusions always win at availability.
    const core=REQUIRED_BASELINE_PART[id];
    if(!explicit&&core&&canUse(core)&&!prioritized.includes(core))prioritized.push(core);
    const programs=[...new Set(prioritized.map(part=>GM_BY_ID[part]).filter((p):p is number=>typeof p==="number"))];
    const drums=prioritized.some(part=>GM_BY_ID[part]==="drums");
    const plan={programs,drums};
    plans.set(planKey,plan);
    return plan;
  };
  const available=(id:string)=>{
    // Preserve the original rule: no genre with an unmapped default
    // arrangement is invented by applying an environmental effect alone.
    const core=REQUIRED_BASELINE_PART[id];
    if(!explicit&&((core&&!canUse(core))||!defaultsFor(id).some(canUse)))return false;
    const {programs,drums}=partsFor(id);
    return programs.length>0||drums;
  };
  // Same function for rotation and actual header: a style distinction
  // that is overridden by explicit mood or live scene is not extra variety.
  const modeFor=(id:string):FermataMode=>request.mood<0?"minor":request.mood>0?"major":
    effects.has("soften-arrangement")?"minor":effects.has("brighter-melody")?"major":
    effects.has("wind-air")?"lydian":effects.has("deeper-pads")?"dorian":
    SUBGENRE_MODE[id]??"none";
  const arrangementKey=(id:string)=>{
    const {programs,drums}=partsFor(id);
    // Reordered copies of the same instruments are not extra diversity.
    // Preserve the actual original header order; canonicalize only this key.
    return COARSE_GENRE[id.slice(0,3)]+":"+[...programs].sort((a,b)=>a-b).join(",")+":"+Number(drums)+":"+modeFor(id)+":"+meterFor(id).join("/");
  };
  const seenArrangements=new Set<string>();
  const distinctPlayable=(pool:readonly string[])=>rank(pool).filter(id=>{
    if(!available(id))return false;
    const key=arrangementKey(id);
    if(seenArrangements.has(key))return false;
    seenArrangements.add(key);
    return true;
  });
  // Prefer the non-disliked representative of the same actual model plan.
  // A weak alias must not spend a separate slot on identical music.
  const preferredPlayable=distinctPlayable(notWeak);
  const weakPlayable=distinctPlayable(weakGenres);
  // A soft dislike reduces frequency instead of becoming an accidental ban.
  // In rotating modes at most one of every four slots uses the distinct
  // weaker pool when both pools are playable.
  const rotating=request.diversity!=="familiar";
  const weakSlot=rotating&&sequenceIndex%4===3&&weakPlayable.length>0&&preferredPlayable.length>0;
  const playable=weakSlot?weakPlayable:preferredPlayable.length?preferredPlayable:weakPlayable;
  const distinct=playable;
  const rotationIndex=weakSlot?Math.floor(sequenceIndex/4):
    rotating&&preferredPlayable.length>0&&weakPlayable.length>0?
      sequenceIndex-Math.floor(sequenceIndex/4):sequenceIndex;
  // Moderate diversity gives each distinct favored arrangement one
  // extra slot per full rotation, while experimental visits every
  // eligible arrangement once. No selected non-favorite is starved.
  // Weak genres still consume only the pre-existing one-in-four slots.
  const favored=distinct.filter(id=>emph.has(id));
  const rotation=request.diversity==="moderate"&&!weakSlot&&favored.length>0&&favored.length<distinct.length
    ?[...distinct,...favored]:distinct;
  const preferred=rotating?rotation[rotationIndex%Math.max(1,rotation.length)]:playable[0];
  if(!preferred)return {ok:false,reason:"Нет разрешённого жанра Fermata"};
  const genre=COARSE_GENRE[preferred.slice(0,3)];
  if(!genre)return {ok:false,reason:"Жанр не поддерживается оригинальной моделью"};

  const {programs,drums}=partsFor(preferred);
  if(programs.length===0 && !drums)
    return {ok:false,reason:"После исключений не осталось подтверждённых GM-инструментов"};
  const ensemble:FermataEnsemble=programs.length+(drums?1:0)===1?"solo":
    programs.length+(drums?1:0)===2?"duo":
    genre==="classical"?"chamber":genre==="soundtrack"?"orchestral":"band";
  // Explicit mood wins. With neutral mood, use only original supported
  // modal tokens to distinguish confirmed scenes even for a solo favorite.
  // This changes the model's real input, not the original generated notes.
  const mode=modeFor(preferred);
  const [numerator,denominator]=meterFor(preferred);
  const header=createFermataHeader({
    genre,ensemble,tempoBpm:request.compositionBpm,keySignature:0,
    mode,numerator,denominator,programs,drums,
  });
  if(!header.ok)return header;
  const core=REQUIRED_BASELINE_PART[preferred];
  const coreProgram=core?GM_BY_ID[core]:undefined;
  const baseHeader:FermataHeader=!explicit&&typeof coreProgram==="number"
    ?Object.freeze({...header.value,requiredPrograms:Object.freeze([coreProgram])}):
    selectedTechniques.length?Object.freeze({...header.value,techniques:Object.freeze(
      selectedTechniques.map(id=>SYNTH_TECHNIQUES[id as keyof typeof SYNTH_TECHNIQUES]))}):header.value;
  if(drums&&(selectedDrumFamilies.length||excludedDrumKeys.length)){
    const drumFamilies=Object.freeze(selectedDrumFamilies.map(id=>Object.freeze({id,keys:DRUM_FAMILY_KEYS[id]!})));
    return {ok:true,selectedGenreId:preferred,value:Object.freeze({...baseHeader,drumFamilies,
      restrictDrumKeys:selectedDrumFamilies.length>0&&!request.preferredInstruments.includes("i5-01"),
      ...(excludedDrumKeys.length?{excludedDrumKeys}:{})})};
  }
  return {ok:true,value:baseHeader,selectedGenreId:preferred};
}
