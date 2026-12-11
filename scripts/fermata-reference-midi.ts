/** Developer-only reader for independent calibration; never imported by Android.
 * Exact format 0/1 note matching; optional rounded-grid exploration is coverage only.
 */
import type {FermataCompatibleTimeline} from "../src/lib/sw/fermata-compatible-timeline";
import {freezeFermataVelocityCalibration} from "../src/lib/sw/fermata-score-integrity";

type RefNote=Readonly<{track:number;channel:number;program:number;pitch:number;startTick:number;endTick:number;velocity:number}>;
type RefMidi=Readonly<{timing:ReferenceTiming;division:number;notes:readonly RefNote[];tempos:readonly {tick:number;quarterUs:number}[];meters:readonly {tick:number;meter:string}[]}>;
function fail(reason:string):never{throw Error("Reference MIDI: "+reason);}
export type ReferenceTiming = "exact" | "rounded-grid-coverage";
/** Invert a declared nearest-tick export only when the original 24-TPQN
 * tick is uniquely recoverable and forward rounding reproduces the file.
 * This is exploratory coverage, not proof of the source exporter. */
export function referenceGridTick(tick:number,division:number,timing:ReferenceTiming):number{
  const n=tick*24;
  if(!Number.isSafeInteger(tick)||tick<0||tick>0x7fffffff||
     !Number.isSafeInteger(division)||division<1||division>=32768||!Number.isSafeInteger(n))
    throw Error("Reference MIDI: invalid grid time");
  if(timing==="exact"){
    if(n%division!==0)throw Error("Reference MIDI: event outside original 24-tick grid");
    return n/division;
  }
  if(timing!=="rounded-grid-coverage"||division<24)
    throw Error("Reference MIDI: non-unique or unsupported rounded grid");
  const original=Math.round(n/division);
  if(Math.round(original*division/24)!==tick)
    throw Error("Reference MIDI: event outside declared rounded 24-tick grid");
  return original;
}

export function readFermataReferenceMidi(data:Uint8Array,timing:ReferenceTiming="exact"):RefMidi{
  if(data.length<14||data.length>4*1024*1024)fail("invalid size");
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const tag=(at:number)=>String.fromCharCode(...data.subarray(at,at+4));
  if(tag(0)!=="MThd"||view.getUint32(4)!==6)fail("invalid header");
  const format=view.getUint16(8),count=view.getUint16(10),division=view.getUint16(12);
  if((format!==0&&format!==1)||count<1||count>256||(format===0&&count!==1)||division<1||division>=32768)
    fail("unsupported format or time division");
  if(timing!=="exact"&&timing!=="rounded-grid-coverage")fail("unknown timing mode");
  if(timing==="rounded-grid-coverage"&&division<24)fail("non-unique rounded grid");
  const exact=(tick:number)=>referenceGridTick(tick,division,timing);
  let offset=14;
  const notes:RefNote[]=[],tempos:RefMidi["tempos"][number][]=[],meters:RefMidi["meters"][number][]=[];
  const channelOwners=new Map<number,number>();
  for(let track=0;track<count;track++){
    if(offset+8>data.length||tag(offset)!=="MTrk")fail("missing track");
    const end=offset+8+view.getUint32(offset+4);
    offset+=8;
    if(end>data.length)fail("truncated track");
    let tick=0,running=0,ended=false;
    const programs=new Map<number,number>();
    const active=new Map<string,Omit<RefNote,"endTick">>();
    const byte=()=>{if(offset>=end)fail("truncated event");return data[offset++]!;};
    const vlq=()=>{
      let value=0;
      for(let n=0;n<4;n++){const b=byte();value=value*128+(b&127);if(b<128)return value;}
      return fail("oversized VLQ");
    };
    while(offset<end){
      tick+=vlq();
      if(!Number.isSafeInteger(tick)||tick>0x7fffffff)fail("unbounded time");
      let status=byte();
      if(status<128){if(!running)fail("missing running status");offset--;status=running;}
      if(status>=128&&status<=239){
        running=status;
        const channel=status&15,kind=status&240;
        const a=byte(),b=kind===0xc0||kind===0xd0?0:byte();
        if(a>=128||b>=128)fail("invalid channel data");
        if(kind!==0x80&&kind!==0x90&&kind!==0xc0)fail("unsupported channel control or expression");
        const owner=channelOwners.get(channel);
        if(owner!==undefined&&owner!==track)fail("ambiguous cross-track channel");
        channelOwners.set(channel,track);
        if(kind===0xc0){
          if(channel===9&&a!==0)fail("unsupported percussion bank");
          if([...active.values()].some(n=>n.channel===channel))fail("program change during active note");
          programs.set(channel,a);continue;
        }
        const key=channel+":"+a;
        if(kind===0x90&&b>0){
          if(active.has(key))fail("ambiguous overlapping identical notes");
          if(notes.length+active.size>=50000)fail("too many notes");
          active.set(key,{track,channel,program:channel===9?0:programs.get(channel)??0,pitch:a,startTick:exact(tick),velocity:b});
        }else{
          const n=active.get(key);
          if(!n)fail("unmatched note-off");
          const endTick=exact(tick);
          if(endTick<=n.startTick)fail("zero-length note");
          notes.push(Object.freeze({...n,endTick}));active.delete(key);
        }
        continue;
      }
      running=0;
      if(status!==0xff)fail("unsupported system event");
      const kind=byte(),size=vlq();
      if(size>end-offset)fail("truncated meta event");
      if(kind===0x2f){
        if(size!==0||offset!==end||active.size)fail("invalid end of track or unfinished note");
        ended=true;break;
      }
      if(kind===0x51){
        if(size!==3)fail("invalid tempo");
        const quarterUs=data[offset]!*65536+data[offset+1]!*256+data[offset+2]!;
        if(!quarterUs)fail("zero tempo");
        tempos.push({tick:exact(tick),quarterUs});
      }else if(kind===0x58){
        if(size!==4||data[offset+1]!>3)fail("invalid meter");
        meters.push({tick:exact(tick),meter:"<METER_"+data[offset]+"/"+2**data[offset+1]!+">"});
      }else if(![1,2,3,4,5,6,7,8,9,0x59].includes(kind))fail("unsupported meta event");
      offset+=size;
    }
    if(!ended)fail("missing end of track");
  }
  if(offset!==data.length||!notes.length)fail("trailing bytes or empty reference");
  return {timing,division,notes:Object.freeze(notes),tempos:Object.freeze(tempos),meters:Object.freeze(meters)};
}

/** Unique melodic programs and one drum slot identify musical parts without
 * relying on physical MIDI track order. Exact equal-note multiplicities can
 * be matched by increasing velocity order under the existing strict 16-bin
 * contract. Conflicts are rejected, never averaged.
 */
export function observeFermataReferencePair(timeline:FermataCompatibleTimeline,midi:RefMidi):ReadonlyMap<number,number>{
  if(!timeline.ended||timeline.unfinishedTokens.length||!timeline.notes.length)fail("reference needs complete original context");
  if(!midi.tempos.some(t=>t.tick===0)||
     midi.tempos.some(t=>t.quarterUs!==Math.round(60000000/timeline.tempoBpm)))fail("tempo differs from original");
  const expected=new Map<number,string>([[0,timeline.initialMeter]]);
  for(const m of timeline.meterChanges)expected.set(m.atTick,m.meter);
  const actual=new Map<number,string>();
  for(const m of midi.meters){
    if(actual.has(m.tick)&&actual.get(m.tick)!==m.meter)fail("conflicting reference meter");
    actual.set(m.tick,m.meter);
  }
  if(actual.size!==expected.size||[...expected].some(([t,m])=>actual.get(t)!==m))fail("meter differs from original");
  const key=(n:{program:number;channel:number;pitch:number;startTick:number;endTick:number})=>
    [n.program,n.channel===9?1:0,n.pitch,n.startTick,n.endTick].join(":");
  const groups=new Map<string,{bins:number[];velocities:number[]}>();
  for(const n of timeline.notes){
    const k=key(n),g=groups.get(k)??{bins:[],velocities:[]};
    g.bins.push(n.velocityBin);groups.set(k,g);
  }
  if(midi.notes.length!==timeline.notes.length)fail("note count differs from original");
  for(const n of midi.notes){
    const g=groups.get(key(n));
    if(!g||g.velocities.length>=g.bins.length)fail("note differs from original");
    g.velocities.push(n.velocity);
  }
  const observed=new Map<number,number>();
  for(const g of groups.values()){
    if(g.bins.length!==g.velocities.length)fail("missing original note");
    g.bins.sort((a,b)=>a-b);
    g.velocities.sort((a,b)=>a-b);
    for(let i=0;i<g.bins.length;i++){
      const bin=g.bins[i]!,velocity=g.velocities[i]!;
      if(observed.has(bin)&&observed.get(bin)!==velocity)fail("conflicting bin observations");
      observed.set(bin,velocity);
    }
  }
  const ordered=[...observed].sort(([a],[b])=>a-b);
  if(ordered.some(([,v],i)=>i>0&&v<=ordered[i-1]![1]))
    fail("non-increasing reference velocity bins");
  return observed;
}
type RefPair=Readonly<{timeline:FermataCompatibleTimeline;midi:RefMidi}>;
export type FermataReferenceCoverage=Readonly<{
  values:readonly (number|null)[];
  pairCounts:readonly number[];
  missingBins:readonly number[];
}>;
/** Exact partial coverage is useful for seeking additional source pairs.
 * Null means unknown, not a default. Cross-pair conflicts and inconsistent
 * ordering fail even before all sixteen bins have been observed. */
export function collectFermataReferenceCoverage(pairs:readonly RefPair[]):FermataReferenceCoverage{
  if(!pairs.length||pairs.length>64)fail("invalid pair count");
  const observed=new Map<number,number>();
  const pairCounts=Array<number>(16).fill(0);
  for(const pair of pairs)for(const [bin,velocity] of observeFermataReferencePair(pair.timeline,pair.midi)){
    if(observed.has(bin)&&observed.get(bin)!==velocity)fail("conflict across reference pairs");
    if(!Number.isInteger(bin)||bin<0||bin>15||!Number.isInteger(velocity)||velocity<1||velocity>127)
      fail("invalid reference bin observation");
    observed.set(bin,velocity);pairCounts[bin]=pairCounts[bin]!+1;
  }
  const ordered=[...observed].sort(([a],[b])=>a-b);
  if(ordered.some(([,v],i)=>i>0&&v<=ordered[i-1]![1]))fail("non-increasing velocity across reference pairs");
  const values=Array.from({length:16},(_,i)=>observed.get(i)??null);
  const missingBins=values.flatMap((v,i)=>v===null?[i]:[]);
  return Object.freeze({values:Object.freeze(values),pairCounts:Object.freeze(pairCounts),missingBins:Object.freeze(missingBins)});
}
export function recoverFermataReferenceCalibration(pairs:readonly RefPair[]):readonly number[]{
  if(pairs.some(pair=>pair.midi.timing!=="exact"))fail("rounded-grid evidence is coverage only");
  const coverage=collectFermataReferenceCoverage(pairs);
  if(coverage.missingBins.length)fail("incomplete evidence "+(16-coverage.missingBins.length)+"/16 bins");
  return freezeFermataVelocityCalibration(coverage.values);
}
