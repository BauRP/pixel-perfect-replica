/**
 * Symbolic-score -> timestamped MIDI-event boundary for a FUTURE licensed
 * synthesizer. This does not compose music, convert Fermata tokens or render
 * PCM. All input notes must have already passed the real decoded score gate.
 *
 * Integer microseconds preserve deterministic timing across long sessions.
 * Same-timestamp note-offs run BEFORE note-ons to avoid accidentally cutting
 * a repeated pitch; stable ordering preserves track voices.
 */
import { readValidatedDecodedMidiScore, validateDecodedMidiScore, validateHostDiagnosticMidiScore, fermataTickAtUs, type FermataScoreTiming, type ScoreCheck } from "./decoded-midi-score";

import {performanceVelocity,type FermataPerformanceExpression} from "./fermata-performance-expression";
export type MidiScheduledEvent = Readonly<{
  atUs:number;
  kind:"noteOn"|"noteOff";
  track:number;
  channel:number;
  pitch:number;
  velocity:number;
  program:number;
}>;

export type MidiScheduleResult =
  | {ok:true; durationUs:number; events:readonly MidiScheduledEvent[]; fermataTiming?:FermataScoreTiming}
  | {ok:false; reason:string};

export function scheduleDecodedMidiNotes(score:unknown):MidiScheduleResult {
  const verified=readValidatedDecodedMidiScore(score);
  return scheduleCheckedNotes(verified?{ok:true,value:verified}:validateDecodedMidiScore(score));
}

function scheduleCheckedNotes(checked:ScoreCheck):MidiScheduleResult {
  if(!checked.ok)return {ok:false,reason:checked.reason};
  // Validated notes are already ordered by onset. Sort only their endings,
  // then merge the two streams; stable sort preserves equal-end source order.
  // At equal times note-offs still precede note-ons.
  const starts:MidiScheduledEvent[]=[],ends:MidiScheduledEvent[]=[];
  for(const note of checked.value.notes){
    starts.push(Object.freeze({atUs:note.startUs,kind:"noteOn",track:note.track,channel:note.channel,pitch:note.pitch,velocity:note.velocity,program:note.program}));
    ends.push(Object.freeze({atUs:note.endUs,kind:"noteOff",track:note.track,channel:note.channel,pitch:note.pitch,velocity:0,program:note.program}));
  }
  ends.sort((a,b)=>a.atUs-b.atUs);
  const events:MidiScheduledEvent[]=[];
  let start=0,end=0;
  while(start<starts.length&&end<ends.length){
    if(ends[end]!.atUs<=starts[start]!.atUs)events.push(ends[end++]!);
    else events.push(starts[start++]!);
  }
  while(start<starts.length)events.push(starts[start++]!);
  while(end<ends.length)events.push(ends[end++]!);
  return {ok:true,durationUs:checked.value.durationUs,events:Object.freeze(events),...(checked.value.fermataTiming?{fermataTiming:checked.value.fermataTiming}:{})};
}

/** Convert absolute integer event time to a native sample offset at 48 kHz.
 * The return value is an INDEX, not evidence that synthesis has happened.
 */
export function midiEventFrame(atUs:number,sampleRate=48000):number|null {
  if(!Number.isSafeInteger(atUs)||atUs<0 ||
     !Number.isSafeInteger(sampleRate)||sampleRate<1||sampleRate>192000)return null;
  const frames=Math.round(atUs*sampleRate/1_000_000);
  return Number.isSafeInteger(frames)?frames:null;
}


/** Serialize an authentic decoded score for a MIDI-file-based local synth.
 * Format 0. Original Fermata scores preserve 24 TPQN, tempo and meter.
 * Other scores keep the original fixed 1000 ticks/s fallback.
 * Does not invent notes or render audio. One GM program per melodic channel
 * prevents an instrument change from corrupting a different sounding voice.
 */
export type PreparedMidiSchedule=Readonly<Extract<MidiScheduleResult,{ok:true}>>;
export function encodeDecodedMidiFile(score:unknown,onScheduled?:(schedule:PreparedMidiSchedule)=>void,expression?:FermataPerformanceExpression):Uint8Array {
  const original=scheduleDecodedMidiNotes(score);
  if(!original.ok)throw Error(original.reason);
  const scheduled:PreparedMidiSchedule=expression?{...original,events:Object.freeze(original.events.map(event=>{
    if(event.kind!=="noteOn")return event;
    const velocity=performanceVelocity(event.velocity,event.channel,event.atUs,expression);
    return velocity===event.velocity?event:Object.freeze({...event,velocity});
  }))}:original;
  const bytes=encodeScheduledMidiFile(scheduled);
  // Only the fully validated, successfully serialized schedule is exposed.
  // Events and musical timing are already deep-frozen by their validators.
  if(typeof onScheduled==="function")onScheduled(Object.freeze(scheduled));
  return bytes;
}

/** Explicit host-only serializer; Android still uses encodeDecodedMidiFile. */
export function encodeHostDiagnosticMidiFile(score:unknown):Uint8Array {
  return encodeScheduledMidiFile(scheduleCheckedNotes(validateHostDiagnosticMidiScore(score)));
}

function encodeScheduledMidiFile(scheduled:MidiScheduleResult):Uint8Array {
  if(!scheduled.ok)throw new Error(scheduled.reason);
  const programs=new Map<number,number>();
  const channels=new Map<string,number>();
  const keyOf=(e:MidiScheduledEvent)=>e.channel+":"+e.track+":"+e.program;
  for(const e of scheduled.events) {
    if(e.channel===9||channels.has(keyOf(e)))continue;
    let channel=e.channel;
    if(programs.has(channel)){
      const free=Array.from({length:16},(_,i)=>i).find(i=>i!==9&&!programs.has(i));
      if(free===undefined)throw new Error("Too many independent MIDI voices");
      channel=free;
    }
    channels.set(keyOf(e),channel);
    programs.set(channel,e.program);
  }
  const timing=scheduled.fermataTiming;
  const quarterUs=timing?Math.round(60_000_000/timing.tempoBpm):500000;
  const tickAt=(us:number)=>timing?fermataTickAtUs(us,timing.tempoBpm):Math.round(us/1000);
  const division=timing?timing.ticksPerQuarter:500;
  const body:number[]=[0,0xff,0x51,3,(quarterUs>>>16)&255,(quarterUs>>>8)&255,quarterUs&255];
  // MIDI's standard key-signature meta event represents major/minor only.
  // Preserve the exact modal/unspecified conditioning as inert text, never
  // mislabel it major/minor or transpose the model's notes.
  const key=timing?.keySignature;
  if(key){
    if(key.mode==="major"||key.mode==="minor"){
      body.push(0,0xff,0x59,2,key.fifths&255,key.mode==="minor"?1:0);
    }else{
      const label="<KEY_"+key.fifths+":"+key.mode+">";
      const ascii=Array.from(label,c=>c.charCodeAt(0));
      body.push(0,0xff,0x01,ascii.length,...ascii);
    }
  }
  for(const [channel,program] of programs)body.push(0,0xc0|channel,program);
  const delta=(value:number)=>{
    if(!Number.isSafeInteger(value)||value<0||value>0x0fffffff)throw new Error("Invalid MIDI delta");
    const bytes=[value&127];
    while((value>>>=7)>0)bytes.unshift((value&127)|128);
    body.push(...bytes);
  };
  let previous=0,meterIndex=0;
  const meters=timing?.meters??[];
  const emitMetersThrough=(tick:number)=>{
    while(meterIndex<meters.length&&meters[meterIndex]!.tick<=tick){
      const m=meters[meterIndex++]!;
      delta(m.tick-previous);
      body.push(0xff,0x58,4,m.numerator,m.denominator===8?3:2,m.denominator===8?36:24,8);
      previous=m.tick;
    }
  };
  // Reject notes when their times collapse on the selected MIDI grid.
  // A score with overlapping equal channel/pitch is ambiguous in GM:
  // reject rather than silently cut or invent a sustained voice.
  const active=new Map<string,number>();
  for(const e of scheduled.events) {
    const tick=tickAt(e.atUs);
    emitMetersThrough(tick);
    const channel=e.channel===9?9:channels.get(keyOf(e))!;
    const key=channel+":"+e.pitch;
    if(e.kind==="noteOn"){
      if(active.has(key))throw new Error("Overlapping identical MIDI notes");
      active.set(key,tick);
    }else{
      const start=active.get(key);
      if(start===undefined||tick<=start)throw new Error("MIDI note shorter than one tick");
      active.delete(key);
    }
    delta(tick-previous);
    body.push((e.kind==="noteOn"?0x90:0x80)|channel,e.pitch,e.velocity);
    previous=tick;
  }
  const end=tickAt(scheduled.durationUs);
  emitMetersThrough(end);
  delta(end-previous);
  body.push(0xff,0x2f,0);
  const bytes=new Uint8Array(22+body.length);
  bytes.set([0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,(division>>>8)&255,division&255,0x4d,0x54,0x72,0x6b]);
  new DataView(bytes.buffer).setUint32(18,body.length,false);
  bytes.set(body,22);
  return bytes;
}
