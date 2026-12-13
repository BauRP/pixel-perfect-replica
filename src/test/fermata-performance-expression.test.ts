import {describe,it,expect} from "vitest";
import {performanceExpression,performanceVelocity} from "../lib/sw/fermata-performance-expression";
import {buildMusicRequest} from "../lib/sw/music-preferences";
import {MusicControlPlanner} from "../lib/sw/music-control";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
import {AdaptiveMidiSource} from "../lib/sw/adaptive-midi-source";
import {consumePreparedFermataMidi,prepareFermataMidiForRender,readPreparedFermataSchedule} from "../lib/sw/fermata-prepared-midi";
import {validateDecodedMidiScore} from "../lib/sw/decoded-midi-score";
const settings={...DEFAULT_SETTINGS,chosenGenreIds:["g05-s01"]};
const base=()=>buildMusicRequest(settings,new MusicControlPlanner().plan(settings,1000),[]);
const original=()=>({durationUs:60_000_000,notes:[
  {track:0,channel:0,program:27,pitch:60,velocity:90,startUs:0,endUs:60_000_000},
  ...[0,375000,750000,1125000].map(startUs=>({track:1,channel:9,program:0,pitch:36,velocity:80,startUs,endUs:startUs+100000})),
]});
describe("Fermata performance layer, no new notes or tempo change",()=>{
  it("changes actual MIDI bytes for slow walking and running while preserving original score and melodic notes",async()=>{
    const play=async(bpm:number,strength:number)=>{
      const planner=new MusicControlPlanner();
      const s={...settings,stepsInfluence:strength===.12?"weak" as const:"active" as const};
      planner.observePace({bpm,confidence:.95,timestamp:1000});
      const source=new AdaptiveMidiSource({generate:async()=>original()},{
        currentSettings:()=>s,currentPlan:()=>planner.plan(s,1000),currentFavorites:()=>[],revision:()=>0,
      });
      const score=await source.next();
      const schedule=readPreparedFermataSchedule(score)!;
      const midi=consumePreparedFermataMidi(score);
      expect(consumePreparedFermataMidi(score)).toBe(midi);
      return {score,schedule,midi};
    };
    const a=await play(80,.12),b=await play(160,.6);
    expect(a.score).toEqual(b.score);
    expect(a.score).toEqual(original());
    expect(a.midi).not.toBe(b.midi);
    const shape=(x:typeof a)=>x.schedule.events.map(({velocity,...rest})=>rest);
    expect(shape(a)).toEqual(shape(b));
    expect(a.schedule.events.filter(e=>e.channel!==9)).toEqual(b.schedule.events.filter(e=>e.channel!==9));
    expect(a.schedule.events.filter(e=>e.channel===9&&e.kind==="noteOn").map(e=>e.velocity))
      .not.toEqual(b.schedule.events.filter(e=>e.channel===9&&e.kind==="noteOn").map(e=>e.velocity));
  });
  it("requires a confirmed pulse and respects rule off, no percussion and privacy-derived empty plan",()=>{
    const req=base();
    expect(performanceExpression(req,true)).toBeUndefined();
    expect(performanceExpression({...req,stepAccentBpm:160,stepAccentStrength:.6},true)).toBeUndefined();
    const p=performanceExpression({...req,stepAccentBpm:160,stepAccentStrength:.6,directorEffects:["accent-step-percussion"]},false)!;
    expect(performanceVelocity(80,9,0,p)).toBe(80);
    expect(performanceVelocity(80,0,0,p)).toBe(80);
  });
  it("preserves explicit solo instrument while producing distinct expression for five confirmed scenes",()=>{
    const req={...base(),preferredInstruments:["i1-01"]};
    const effects=["soften-arrangement","sparser-arrangement","wind-air","brighter-melody","deeper-pads"];
    const dynamics=effects.map(effect=>performanceVelocity(90,0,0,performanceExpression({...req,directorEffects:[effect]},false)!));
    expect(new Set(dynamics).size).toBe(5);
  });
  it("forks only previously validated production snapshots without reusing their admission identity",()=>{
    const validated=validateDecodedMidiScore(original());
    if(!validated.ok)throw Error(validated.reason);
    const a=prepareFermataMidiForRender(validated.value),b=prepareFermataMidiForRender(validated.value);
    if(!a.ok||!b.ok)throw Error("invalid");
    expect(a.value).not.toBe(b.value);
    expect(a.value.notes).toBe(validated.value.notes);
    expect(b.value.notes).toBe(validated.value.notes);
    expect(prepareFermataMidiForRender({...validated.value,notes:[]} ).ok).toBe(false);
  });
});

it("actually serializes distinct scene expression for an explicitly selected solo, retaining exact original notes",async()=>{
  const s={...DEFAULT_SETTINGS,chosenGenreIds:["g05-s01"],favoriteInstrumentIds:["i1-01"],mood:3};
  const originalPiano={durationUs:60_000_000,notes:[{track:0,channel:0,program:0,pitch:60,velocity:90,startUs:0,endUs:60_000_000}]};
  const sceneHeaders=new Set<string>(),music=new Set<string>();
  for(const scene of ["rain","quiet","nature","traffic"] as const){
    for(const nature of scene==="nature"?["wind","birds"]:["none"]){
      const planner=new MusicControlPlanner();
      planner.observeAmbient({atmosphere:scene,confidence:.99,timestamp:1000},s);
      if(nature==="wind")planner.observeConfirmedWind(1000);
      if(nature==="birds")planner.observeConfirmedBird(1000);
      const source=new AdaptiveMidiSource({generate:async(_request,_signal,header)=>{
        sceneHeaders.add(header.text);
        expect(header.programs).toEqual([0]);expect(header.drums).toBe(false);
        return originalPiano;
      }},{currentSettings:()=>s,currentPlan:()=>planner.plan(s,1000),currentFavorites:()=>[],revision:()=>0});
      const score=await source.next();
      expect(score).toEqual(originalPiano);
      music.add(consumePreparedFermataMidi(score));
    }
  }
  expect(sceneHeaders.size).toBe(1);
  expect(music.size).toBe(5);
});

it("uses real step timestamp phase in serialized MIDI without changing notes or composition tempo",async()=>{
  const s={...settings,stepsInfluence:"active" as const};
  const run=async(now:number)=>{
    const planner=new MusicControlPlanner();
    expect(planner.observePace({bpm:160,confidence:.95,timestamp:1000})).toBe(true);
    const source=new AdaptiveMidiSource({generate:async(request,_signal,header)=>{
      expect(request.stepAccentPhase).toBeCloseTo((now-1000)*160/60000);
      expect(header.tokens).toContain("<TEMPO_"+(94+s.speed*10)+">");
      return original();
    }},{currentSettings:()=>s,currentPlan:()=>planner.plan(s,now),currentFavorites:()=>[],revision:()=>0});
    const result=await source.next();
    expect(result).toEqual(original());
    const events=readPreparedFermataSchedule(result)!.events;
    return {events,midi:consumePreparedFermataMidi(result)};
  };
  const aligned=await run(1000),shifted=await run(1187);
  const shape=(events:typeof aligned.events)=>events.map(({velocity,...rest})=>rest);
  expect(shape(aligned.events)).toEqual(shape(shifted.events));
  expect(aligned.events.find(e=>e.channel===9&&e.kind==="noteOn")!.velocity)
    .toBeGreaterThan(shifted.events.find(e=>e.channel===9&&e.kind==="noteOn")!.velocity);
  expect(aligned.midi).not.toBe(shifted.midi);
});
