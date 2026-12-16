import {describe,it,expect} from "vitest";
import {buildFermataConditioning,createFermataHeader,hasFermataDefaultArrangement,hasFermataInstrumentMapping,hasConditionalFermataDrumMapping,hasConditionalFermataEnsembleMapping} from "../lib/sw/fermata-conditioning";
import {buildMusicRequest} from "../lib/sw/music-preferences";
import {DEFAULT_SETTINGS,applySkipAllGenres,migrateSettings} from "../lib/sw/settings";
import {MusicControlPlanner} from "../lib/sw/music-control";
import {ALL_SUBGENRE_IDS,INSTRUMENTS} from "../lib/sw/catalog";

const mk=(settings=DEFAULT_SETTINGS)=>buildMusicRequest(
  settings,new MusicControlPlanner().plan(settings,1000),[],
);
const active=()=>({...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"]});
describe("Fermata original conditioning tokens without fake notes",()=>{
  it("builds native musical tokens in exact model-card order",()=>{
    const x=createFermataHeader({
      genre:"popular",ensemble:"band",tempoBpm:130,keySignature:0,
      mode:"minor",numerator:4,denominator:4,programs:[30,29,33],drums:true,
    });
    expect(x.ok).toBe(true);
    if(!x.ok)return;
    expect(x.value.text).toBe(
      "<BOS> <GENRE_popular> <ENSEMBLE_band> <TEMPO_130> "+
      "<KEY_0:minor> <METER_4/4> <PLAN> <TRACK_30> <TRACK_29> "+
      "<TRACK_33> <DRUM_TRACK> <PLAN_END>");
    expect(x.value).not.toHaveProperty("tokenIds");
    expect(x.value).not.toHaveProperty("pcm");
  });
  it("fails closed on vocal ensemble or voice-like programs",()=>{
    expect(createFermataHeader({
      genre:"popular",ensemble:"choir",tempoBpm:100,keySignature:0,
      mode:"major",numerator:4,denominator:4,programs:[0],drums:false,
    }).ok).toBe(false);
    expect(createFermataHeader({
      genre:"popular",ensemble:"solo",tempoBpm:100,keySignature:0,
      mode:"major",numerator:4,denominator:4,programs:[52],drums:false,
    }).ok).toBe(false);
  });
  it("rejects invalid tempo, mode, or track while preserving original grammar",()=>{
    const base={genre:"popular" as const,ensemble:"solo" as const,
      tempoBpm:100,keySignature:0,mode:"major" as const,
      numerator:4,denominator:4 as const,programs:[0],drums:false};
    expect(createFermataHeader({...base,tempoBpm:0}).ok).toBe(false);
    expect(createFermataHeader({...base,keySignature:8}).ok).toBe(false);
    expect(createFermataHeader({...base,programs:[128]}).ok).toBe(false);
    expect(createFermataHeader({...base,programs:[0,0]}).ok).toBe(true);
  });
  it("maps real electronic genre, preferences and excluded piano to allowed parts",()=>{
    const s={...active(),dislikes:{"i1-01":"excluded" as const}};
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(true);
    if(!v.ok)return;
    expect(v.value.text).toContain("<GENRE_electronic>");
    expect(v.value.text).not.toContain("<TRACK_0>");
    expect(v.value.text).toContain("<TRACK_4>");
  });
  it("maps additional real GM instruments and aliases",()=>{
    const s={...active(),favoriteInstrumentIds:["i3-03","i6-10","i8-03"]};
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(true);
    if(v.ok)expect(v.value.programs).toEqual([24,22,104]);
  });
  it("honors rain and step arrangement signals without violating drum exclusion",()=>{
    const rain=buildFermataConditioning({...mk(active()),directorEffects:["soften-arrangement"]});
    expect(rain.ok&&rain.value.drums).toBe(false);
    const stepped=buildFermataConditioning({...mk(active()),directorEffects:["soften-arrangement","accent-step-percussion"]});
    expect(stepped.ok&&stepped.value.drums).toBe(true);
    const banned=buildFermataConditioning({...mk(active()),directorEffects:["accent-step-percussion"],excludedInstruments:["i2-07"]});
    expect(banned.ok&&banned.value.drums).toBe(false);
  });
  it("uses baseline, confirmed rain and baseline again in the original Fermata header",()=>{
    const planner=new MusicControlPlanner();
    const s={...active(),diversity:"familiar" as const,speed:-1,
      dislikes:{"i1-01":"excluded" as const},
      directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({...x,enabled:x.id==="rain-soft"}))};
    const at=(time:number)=>buildFermataConditioning(buildMusicRequest(s,planner.plan(s,time),[]));
    const before=at(1000);
    expect(before.ok&&before.value.drums).toBe(true);
    expect(planner.observeAmbient({atmosphere:"rain",confidence:.2,timestamp:1500},s)).toBe(false);
    expect(at(1500)).toEqual(before);
    expect(planner.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:2000},s)).toBe(true);
    const during=at(2000);
    expect(during.ok&&during.value.drums).toBe(false);
    expect(during.ok&&during.value.genre).toBe("electronic");
    expect(during.ok&&during.value.text).toContain("<TEMPO_84>");
    expect(during.ok&&during.value.programs.includes(0)).toBe(false);
    expect(at(32001)).toEqual(before);
  });
  it("rotates selected genre families for moderate diversity, but not familiar",()=>{
    const request=mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01"]});
    const first=buildFermataConditioning({...request,diversity:"moderate"},0);
    const second=buildFermataConditioning({...request,diversity:"moderate"},1);
    const familiar=buildFermataConditioning({...request,diversity:"familiar"},1);
    expect(first.ok&&first.value.genre).toBe("popular");
    expect(second.ok&&second.value.genre).toBe("electronic");
    expect(familiar.ok&&familiar.value.genre).toBe("popular");
  });
  it("rotates soft-disliked genres rarely without overriding hard exclusions",()=>{
    const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01","g05-s01"],
      dislikes:{"g01":"notPreferred" as const,"g05":"excluded" as const}}),diversity:"moderate" as const};
    const genres=Array.from({length:8},(_,i)=>{
      const result=buildFermataConditioning(request,i);
      if(!result.ok)throw Error(result.reason);
      return result.value.genre;
    });
    expect(genres).toEqual(["electronic","electronic","electronic","popular",
      "electronic","electronic","electronic","popular"]);
    const familiar=buildFermataConditioning({...request,diversity:"familiar"},3);
    expect(familiar.ok&&familiar.value.genre).toBe("electronic");
  });
  it("still permits a soft-disliked genre if it is the only playable choice",()=>{
    const request=mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01"],
      dislikes:{"g01":"notPreferred" as const}});
    const result=buildFermataConditioning(request,0);
    expect(result.ok&&result.value.genre).toBe("popular");
  });
  it("does not permanently discard the seventh supported favorite",()=>{
    const s={...active(),favoriteInstrumentIds:["i1-01","i1-03","i1-05","i3-01","i3-02","i3-03","i6-06"]};
    const first=buildFermataConditioning(mk(s),0);
    const second=buildFermataConditioning(mk(s),1);
    expect(first.ok&&first.value.programs.includes(73)).toBe(false);
    expect(second.ok&&second.value.programs.includes(73)).toBe(true);
  });
  it("uses six distinct real parts even when favorites contain GM aliases",()=>{
    const s={...active(),favoriteInstrumentIds:["i1-01","i1-02","i1-03","i1-06","i1-05","i3-01","i3-02","i6-06"]};
    const first=buildFermataConditioning(mk(s),0);
    expect(first.ok&&first.value.programs).toEqual([0,4,6,25,27,73]);
    const second=buildFermataConditioning(mk({...s,favoriteInstrumentIds:[...s.favoriteInstrumentIds,"i4-03"]}),1);
    expect(second.ok&&second.value.programs).toEqual([42,0,4,6,25,27]);
    const excluded=buildFermataConditioning(mk({...s,dislikes:{"i1-02":"excluded" as const}}),0);
    expect(excluded.ok&&excluded.value.programs).toEqual([4,6,25,27,73]);
  });
  it("rejects a 16th distinct melodic program before expensive inference",()=>{
    const base={genre:"classical" as const,ensemble:"orchestral" as const,tempoBpm:90,keySignature:0,
      mode:"major" as const,numerator:4,denominator:4 as const,drums:false};
    expect(createFermataHeader({...base,programs:Array.from({length:16},(_,i)=>i)}).ok).toBe(false);
    expect(createFermataHeader({...base,programs:[...Array.from({length:15},(_,i)=>i),0]}).ok).toBe(true);
  });
  it("never silently substitutes a favorite dombyra with a piano",()=>{
    const s={...active(),favoriteInstrumentIds:["i8-01"]};
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(false);
    if(!v.ok)expect(v.reason).toContain("General MIDI");
  });
  it("excludes drums when any drum part is hard excluded",()=>{
    const s={...active(),dislikes:{"i5-02":"excluded" as const}};
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(true);
    if(v.ok)expect(v.value.tokens).not.toContain("<DRUM_TRACK>");
  });
  it("can only use selected subgenres, never prohibited parent directions",()=>{
    const s={...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01"],
      dislikes:{"g01":"excluded" as const}};
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(true);
    if(v.ok)expect(v.value.genre).toBe("electronic");
  });
  it("never returns music if all genres are excluded",()=>{
    const s={...active(),dislikes:{"g02":"excluded" as const}};
    expect(buildFermataConditioning(mk(s)).ok).toBe(false);
  });
  it("supports full user catalog after Skip but uses only model-supported coarse genres",()=>{
    const s=applySkipAllGenres(DEFAULT_SETTINGS);
    const v=buildFermataConditioning(mk(s));
    expect(v.ok).toBe(true);
    if(v.ok)expect(v.value.genre).toBe("popular");
  });
});


it("honors the ranked favorite history in familiar mode instead of catalog order",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01","g06-s01"]}),
    emphasizedGenres:["g06-s01","g02-s01"],diversity:"familiar" as const};
  const result=buildFermataConditioning(request,0);
  expect(result.ok&&result.value.genre).toBe("jazz");
});
it("gives favorites extra turns in moderate mode but not experimental mode",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01","g06-s01"]}),
    emphasizedGenres:["g06-s01"]};
  const at=(diversity:"moderate"|"experimental",count:number)=>Array.from({length:count},(_,i)=>{
    const result=buildFermataConditioning({...request,diversity},i);
    if(!result.ok)throw Error(result.reason);
    return result.value.genre;
  });
  expect(at("moderate",8)).toEqual(["jazz","popular","electronic","jazz","jazz","popular","electronic","jazz"]);
  expect(at("experimental",6)).toEqual(["jazz","popular","electronic","jazz","popular","electronic"]);
});
it("never lets favorite weighting promote a soft dislike or a hard exclusion",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g02-s01","g06-s01"],
    dislikes:{"g06":"notPreferred" as const,"g02":"excluded" as const}}),
    emphasizedGenres:["g06-s01","g02-s01"],diversity:"moderate" as const};
  const genres=Array.from({length:8},(_,i)=>{
    const result=buildFermataConditioning(request,i);
    if(!result.ok)throw Error(result.reason);
    return result.value.genre;
  });
  expect(genres).toEqual(["popular","popular","popular","jazz","popular","popular","popular","jazz"]);
});

it("rotates distinct real model plans rather than subgenres made identical by favorite instruments",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g05-s01","g06-s01"],
    favoriteInstrumentIds:["i1-01"]}),diversity:"experimental" as const};
  const genres=Array.from({length:6},(_,i)=>{
    const result=buildFermataConditioning(request,i);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.programs).toEqual([0]);
    return result.value.genre;
  });
  expect(genres).toEqual(["popular","jazz","popular","jazz","popular","jazz"]);
});

it("deduplicates automatic arrangements after hard instrument exclusions",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g03-s03","g06-s01"],
    dislikes:{"i1-01":"excluded" as const,"i1-03":"excluded" as const}}),diversity:"experimental" as const};
  const genres=Array.from({length:4},(_,i)=>{
    const result=buildFermataConditioning(request,i);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.programs).not.toContain(0);
    expect(result.value.programs).not.toContain(4);
    return result.value.genre;
  });
  expect(genres).toEqual(["popular","jazz","popular","jazz"]);
});

it("does not reserve a weak genre slot for an identical preferred model arrangement",()=>{
  const request={...mk({...DEFAULT_SETTINGS,chosenGenreIds:["g01-s01","g05-s01","g06-s01"],
    favoriteInstrumentIds:["i1-01"],dislikes:{"g05":"notPreferred" as const}}),diversity:"experimental" as const};
  const genres=Array.from({length:8},(_,i)=>{
    const result=buildFermataConditioning(request,i);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.programs).toEqual([0]);
    return result.value.genre;
  });
  expect(genres).toEqual(["popular","jazz","popular","jazz","popular","jazz","popular","jazz"]);
});

it("catalog indicators match the real baseline conditioning for every subgenre and favorite",()=>{
  for(const id of ALL_SUBGENRE_IDS){
    expect(hasFermataDefaultArrangement(id)).toBe(buildFermataConditioning(mk({...active(),chosenGenreIds:[id]})).ok);
  }
  for(const {id} of INSTRUMENTS.flatMap(g=>g.items)){
    expect(hasFermataInstrumentMapping(id)).toBe(buildFermataConditioning(mk({...active(),favoriteInstrumentIds:[id]})).ok);
  }
});
it("enables director rules for new defaults while retaining explicit saved switches and privacy",()=>{
  expect(migrateSettings(null).directorRules.every(r=>r.enabled)).toBe(true);
  const migrated=migrateSettings({musicOnlyMode:true,directorRules:[{id:"rain-soft",enabled:false}]});
  expect(migrated.directorRules.find(r=>r.id==="rain-soft")?.enabled).toBe(false);
  expect(migrated.directorRules.find(r=>r.id==="steps-drums")?.enabled).toBe(true);
  expect(new MusicControlPlanner().plan(migrated,1000).directorEffects).toEqual([]);
});

it("uses distinct original model requests for rain, quiet, wind and birds, including solo favorite",()=>{
  const solo=mk({...active(),favoriteInstrumentIds:["i1-01"]});
  const effects=["soften-arrangement","sparser-arrangement","wind-air","brighter-melody"];
  const headers=effects.map(effect=>buildFermataConditioning({...solo,directorEffects:[effect]}));
  expect(headers.every(h=>h.ok&&h.value.programs.join(",")==="0"&&!h.value.drums)).toBe(true);
  expect(new Set(headers.map(h=>h.ok?h.value.text:"")).size).toBe(4);
  const explicitMood=buildFermataConditioning({...solo,mood:3,directorEffects:["wind-air"]});
  expect(explicitMood.ok&&explicitMood.value.tokens).toContain("<KEY_0:major>");
  const rock=mk({...active(),chosenGenreIds:["g05-s01"]});
  const rain=buildFermataConditioning({...rock,directorEffects:["soften-arrangement"]});
  const quiet=buildFermataConditioning({...rock,directorEffects:["sparser-arrangement"]});
  expect(rain.ok&&rain.value.programs.length).toBe(2);
  expect(quiet.ok&&quiet.value.programs.length).toBe(1);
});
it("distinguishes house, techno, trance and drum-and-bass baseline arrangements",()=>{
  const headers=["g02-s01","g02-s04","g02-s06","g02-s09"].map(id=>buildFermataConditioning(mk({...active(),chosenGenreIds:[id]})));
  expect(headers.every(h=>h.ok)).toBe(true);
  expect(new Set(headers.map(h=>h.ok?h.value.text:"")).size).toBe(4);
});

it("admits five additional world genres with distinct real supported GM arrangements, not ethnic timbre substitutions",()=>{
  const headers=["g15-s01","g15-s06","g15-s07","g15-s08","g15-s09"].map(id=>buildFermataConditioning(mk({...active(),chosenGenreIds:[id]})));
  expect(headers.every(h=>h.ok&&h.value.genre==="world"&&h.value.drums)).toBe(true);
  expect(new Set(headers.map(h=>h.ok?h.value.text:"")).size).toBe(5);
});

it("uses nine distinct original arrangement headers for electronic and ambient groups",()=>{
  for(const group of ["g02","g10"]){
    const ids=ALL_SUBGENRE_IDS.filter(id=>id.startsWith(group+"-"));
    const headers=ids.map(id=>buildFermataConditioning(mk({...active(),chosenGenreIds:[id]})));
    expect(headers.every(h=>h.ok)).toBe(true);
    expect(new Set(headers.map(h=>h.ok?h.value.text:"")).size).toBe(9);
    if(group==="g10")expect(headers.every(h=>h.ok&&!h.value.drums)).toBe(true);
  }
});
it("keeps explicit favorite rotation and exclusions independent of genre arrangement",()=>{
  const request=mk({...active(),chosenGenreIds:["g02-s01","g02-s02","g10-s01","g06-s01"],
    favoriteInstrumentIds:["i1-01","i1-03","i1-05","i3-01","i3-02","i3-03","i6-06"],
    dislikes:{"i1-02":"excluded" as const},diversity:"experimental"});
  for(let i=0;i<8;i++){
    const result=buildFermataConditioning(request,i);
    expect(result.ok).toBe(true);
    if(result.ok){
      expect(result.value.programs).toEqual([4,6,25,27,24,73]);
      expect(result.value.drums).toBe(false);
    }
  }
});

it("provides nine distinct rock arrangements with existing original GM tokens",()=>{
  const headers=ALL_SUBGENRE_IDS.filter(id=>id.startsWith("g05-"))
    .map(id=>buildFermataConditioning(mk({...active(),chosenGenreIds:[id]})));
  expect(headers.every(h=>h.ok&&h.value.drums)).toBe(true);
  expect(new Set(headers.map(h=>h.ok?h.value.text:"")).size).toBe(9);
});

it("distinguishes every supported baseline genre by real GM membership, not program order",()=>{
  const keys=new Map<string,string>();
  const unavailable:string[]=[];
  for(const id of ALL_SUBGENRE_IDS){
    const result=buildFermataConditioning(mk({...active(),chosenGenreIds:[id]}));
    if(!result.ok){unavailable.push(id);continue;}
    const header=result.value;
    const key=header.genre+":"+[...header.programs].sort((a,b)=>a-b).join(",")+":"+header.drums;
    expect(keys.has(key),id+" duplicates "+keys.get(key)).toBe(false);
    keys.set(key,id);
  }
  expect(keys.size).toBe(120);
  expect(unavailable).toEqual(["g13-s01","g13-s02","g13-s03","g13-s06","g13-s07","g13-s09",
    "g14-s01","g14-s02","g14-s03","g14-s04","g14-s05","g14-s06","g14-s07","g14-s08","g14-s09"]);
});

it("does not rotate equivalent unordered instrument plans after exclusions",()=>{
  const request=mk({...active(),chosenGenreIds:["g12-s01","g12-s04"],diversity:"experimental"});
  // Removing nylon leaves acoustic+banjo for the first; removing bass leaves
  // banjo+acoustic for bluegrass. Only track order differs.
  const withExclusions={...request,excludedInstruments:["i3-03","i3-04"]};
  for(let i=0;i<4;i++){
    const result=buildFermataConditioning(withExclusions,i);
    expect(result.ok).toBe(true);
    if(result.ok)expect(result.selectedGenreId).toBe("g12-s01");
  }
});

it("admits eight conditional GM drum families without inventing model tokens",()=>{
  const families=["i5-02","i5-03","i5-04","i5-05","i5-06","i5-07","i5-08","i5-10"];
  for(const id of families){
    expect(hasConditionalFermataDrumMapping(id)).toBe(true);
    const result=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:[id]}));
    if(!result.ok)throw Error(result.reason);
    expect(result.value.programs).toEqual([]);
    expect(result.value.tokens.filter(t=>t==="<DRUM_TRACK>")).toHaveLength(1);
    expect(result.value.drumFamilies?.map(f=>f.id)).toEqual([id]);
    expect(result.value.restrictDrumKeys).toBe(true);
  }
  const result=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:families}));
  if(!result.ok)throw Error(result.reason);
  expect(result.value.drumFamilies).toHaveLength(8);
  expect(result.value.tokens.filter(t=>t==="<DRUM_TRACK>")).toHaveLength(1);
  const kit=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i5-01","i5-02"]}));
  expect(kit.ok&&kit.value.restrictDrumKeys).toBe(false);
  const kickOnly=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i5-02"],dislikes:{"i5-03":"excluded"}}));
  expect(kickOnly.ok&&kickOnly.value.excludedDrumKeys).toEqual([38,40]);
  expect(kickOnly.ok&&kickOnly.value.restrictDrumKeys).toBe(true);
  expect(buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i5-02"],dislikes:{"i5-09":"excluded"}})).ok).toBe(false);
  for(const id of ["i5-09","i5-11"])expect(hasFermataInstrumentMapping(id)).toBe(false);
});

it("preserves selected percussion during rotation and admits exact disjoint exclusions",()=>{
  const ids=["i1-01","i1-03","i1-05","i3-01","i3-02","i3-03","i6-06","i5-02","i5-06"];
  const request=mk({...active(),favoriteInstrumentIds:ids,dislikes:{"i5-03":"excluded"}});
  const heard=new Set<number>();
  for(let i=0;i<7;i++){
    const h=buildFermataConditioning(request,i);
    if(!h.ok)throw Error(h.reason);
    expect(h.value.programs).toHaveLength(5);
    expect(h.value.drums).toBe(true);
    expect(h.value.drumFamilies?.map(f=>f.id)).toEqual(["i5-02","i5-06"]);
    expect(h.value.excludedDrumKeys).toEqual([38,40]);
    expect(Object.isFrozen(h.value.excludedDrumKeys)).toBe(true);
    h.value.programs.forEach(p=>heard.add(p));
  }
  expect(heard.size).toBe(7);
  expect(buildFermataConditioning({...request,excludedInstruments:["i5-02"]}).ok).toBe(false);
  const kit=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i5-01"],dislikes:{"i5-03":"excluded"}}));
  expect(kit.ok&&kit.value.drums).toBe(true);
  expect(kit.ok&&kit.value.restrictDrumKeys).toBe(false);
  expect(kit.ok&&kit.value.excludedDrumKeys).toEqual([38,40]);
  const unknown=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i5-01"],dislikes:{"i5-09":"excluded"}}));
  expect(unknown.ok).toBe(false);
});

it("uses the disclosed real GM saw synth and exact Japanese flute without changing the catalog",()=>{
  const synth=buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i2-01"]}));
  expect(synth.ok&&synth.value.programs).toEqual([81]);
  expect(synth.ok&&synth.value.tokens).toContain("<TRACK_81>");
  expect(hasFermataInstrumentMapping("i2-02")).toBe(false);
  expect(hasFermataInstrumentMapping("@gm-shakuhachi")).toBe(false);
  expect(buildFermataConditioning({...mk(active()),preferredInstruments:["@gm-shakuhachi"]}).ok).toBe(false);
  expect(buildFermataConditioning({...mk(active()),preferredInstruments:["i2-01"],excludedInstruments:["i2-02"]}).ok).toBe(false);
  const req=mk({...active(),chosenGenreIds:["g13-s05"]});
  const flute=buildFermataConditioning(req);
  expect(flute.ok&&flute.value.programs).toEqual([77]);
  expect(flute.ok&&flute.value.tokens).toContain("<TRACK_77>");
  expect(flute.ok&&flute.value.requiredPrograms).toEqual([77]);
  expect(flute.ok&&Object.isFrozen(flute.value.requiredPrograms)).toBe(true);
  const wind=buildFermataConditioning({...req,directorEffects:["wind-air"]});
  expect(wind.ok&&wind.value.programs).toEqual([77,89]);
  expect(wind.ok&&wind.value.requiredPrograms).toEqual([77]);
  expect(buildFermataConditioning({...req,excludedInstruments:["i6-06"],directorEffects:["wind-air"]}).ok).toBe(false);
  const favorite=buildFermataConditioning({...req,preferredInstruments:["i1-01"]});
  expect(favorite.ok&&favorite.value.programs).toEqual([0]);
  expect(favorite.ok&&favorite.value.requiredPrograms).toBeUndefined();
  expect(INSTRUMENTS.flatMap(g=>g.items)).toHaveLength(65);
  expect(ALL_SUBGENRE_IDS).toHaveLength(135);
});

it("expands two conditional ensemble favorites into real mandatory parts with no new catalog IDs",()=>{
  const wind=mk({...active(),favoriteInstrumentIds:["i7-02"]});
  const percussion=mk({...active(),favoriteInstrumentIds:["i7-04"]});
  const h=buildFermataConditioning(wind);
  const p=buildFermataConditioning(percussion);
  expect(hasConditionalFermataEnsembleMapping("i7-02")).toBe(true);
  expect(hasConditionalFermataEnsembleMapping("i7-04")).toBe(true);
  expect(h.ok&&h.value.programs).toEqual([56,57,58,71,73]);
  expect(p.ok&&p.value.programs).toEqual([47,9,13]);
  expect(h.ok&&h.value.drums).toBe(false);
  expect(p.ok&&p.value.drums).toBe(false);
  expect(buildFermataConditioning({...wind,excludedInstruments:["i6-02"]}).ok).toBe(false);
  expect(buildFermataConditioning({...wind,preferredInstruments:["i7-02","i7-04"]}).ok).toBe(false);
  expect(buildFermataConditioning({...wind,preferredInstruments:["i7-02","i5-02","i1-01"]}).ok).toBe(false);
  expect(buildFermataConditioning({...wind,preferredInstruments:["i7-02","i5-02"]}).ok).toBe(true);
  const blocked=buildFermataConditioning({...wind,preferredInstruments:["i6-02"],excludedInstruments:["i7-02"]});
  expect(blocked.ok).toBe(false);
  const blockedPerc=buildFermataConditioning({...percussion,preferredInstruments:["i7-03"],excludedInstruments:["i7-04"]});
  expect(blockedPerc.ok).toBe(false);
});

it("reserves the complete selected wind ensemble while fairly rotating other favorite programs",()=>{
  const req=mk({...active(),favoriteInstrumentIds:["i7-02","i6-02","i1-01","i1-03","i3-02"]});
  const extras=new Set<number>();
  for(let i=0;i<6;i++){
    const h=buildFermataConditioning(req,i);
    if(!h.ok)throw Error(h.reason);
    expect(h.value.programs.slice(0,5)).toEqual([56,57,58,71,73]);
    expect(h.value.programs).toHaveLength(6);
    extras.add(h.value.programs[5]!);
  }
  expect([...extras]).toEqual([0,4,27]);
});

it("keeps genuine modal distinctions for the same favorite instrument with neutral mood",()=>{
  const req={...mk({...active(),chosenGenreIds:["g10-s01","g10-s02","g10-s05","g10-s07"],
    favoriteInstrumentIds:["i1-01"]}),diversity:"experimental" as const,mood:0,directorEffects:[]};
  const ids:string[]=[],keys:string[]=[];
  for(let i=0;i<8;i++){
    const result=buildFermataConditioning(req,i);
    if(!result.ok)throw Error(result.reason);
    ids.push(result.selectedGenreId);
    keys.push(result.value.tokens.find(token=>token.startsWith("<KEY_"))!);
    expect(result.value.programs).toEqual([0]);
    expect(result.value.drums).toBe(false);
    expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
  }
  expect(ids).toEqual(["g10-s01","g10-s02","g10-s05","g10-s07","g10-s01","g10-s02","g10-s05","g10-s07"]);
  expect(keys).toEqual(["<KEY_0:minor>","<KEY_0:none>","<KEY_0:major>","<KEY_0:lydian>",
    "<KEY_0:minor>","<KEY_0:none>","<KEY_0:major>","<KEY_0:lydian>"]);
});
it("does not count modal distinctions overridden by mood or confirmed environment",()=>{
  const req={...mk({...active(),chosenGenreIds:["g10-s01","g10-s02","g10-s05","g10-s07"],
    favoriteInstrumentIds:["i1-01"]}),diversity:"experimental" as const};
  for(const variant of [{mood:3,directorEffects:["wind-air"],key:"major"},
    {mood:0,directorEffects:["soften-arrangement"],key:"minor"},
    {mood:0,directorEffects:["wind-air"],key:"lydian"}]){
    for(let i=0;i<6;i++){
      const result=buildFermataConditioning({...req,mood:variant.mood,directorEffects:variant.directorEffects},i);
      if(!result.ok)throw Error(result.reason);
      // Modal override collapses the two 4/4 requests and the two
      // 2/4 requests, but never merges genuinely different meters.
      expect(result.selectedGenreId).toBe(i%2===0?"g10-s01":"g10-s05");
      expect(result.value.tokens).toContain(i%2===0?"<METER_4/4>":"<METER_2/4>");
      expect(result.value.tokens).toContain(`<KEY_0:${variant.key}>`);
      expect(result.value.programs).toEqual([0]);
    }
  }
  const unavailable=buildFermataConditioning({...req,genreCandidates:["g14-s02"],preferredInstruments:[]});
  expect(unavailable.ok).toBe(false);
});
it("uses only supported original mode tokens in eight curated style profiles",()=>{
  const cases=[["g06-s05","dorian"],["g07-s01","mixolydian"],["g07-s08","major"],
    ["g09-s03","minor"],["g10-s01","minor"],["g10-s05","major"],["g10-s07","lydian"],["g15-s05","phrygian"]];
  for(const [id,mode] of cases){
    const result=buildFermataConditioning({...mk({...active(),chosenGenreIds:[id!]}),mood:0,directorEffects:[]});
    if(!result.ok)throw Error(result.reason);
    expect(result.value.tokens).toContain(`<KEY_0:${mode}>`);
  }
});

it("admits electronic percussion and real pattern favorites with immutable mandatory technique policy",()=>{
  const req=mk({...active(),favoriteInstrumentIds:["i2-05","i2-06","i2-07","i1-01","i1-03","i1-05","i3-01"]});
  for(let i=0;i<5;i++){
    const result=buildFermataConditioning(req,i);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.programs).toHaveLength(6);
    expect(result.value.programs.slice(0,3)).toEqual([81,80,118]);
    expect(result.value.techniques).toEqual([{kind:"arpeggio",program:81},{kind:"sequence",program:80}]);
    expect(Object.isFrozen(result.value.techniques)).toBe(true);
    expect(result.value.tokens).toContain("<TRACK_118>");
    expect(result.value.drums).toBe(false);
  }
  expect(buildFermataConditioning({...req,excludedInstruments:["i2-01"]}).ok).toBe(false);
  expect(buildFermataConditioning({...req,excludedInstruments:["i5-01"]}).ok).toBe(false);
  expect(buildFermataConditioning(mk({...active(),favoriteInstrumentIds:["i2-07"]})).ok).toBe(true);
});


it("rotates five distinct blues and five distinct soundtrack requests for a single favorite",()=>{
  const groups=[
    {ids:["g07-s01","g07-s02","g07-s03","g07-s07","g07-s08"],modes:["mixolydian","none","minor","dorian","major"]},
    {ids:["g09-s01","g09-s03","g09-s05","g09-s06","g09-s07"],modes:["none","minor","lydian","major","dorian"]},
  ];
  for(const {ids,modes} of groups){
    const request={...mk({...active(),chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"]}),
      diversity:"experimental" as const,mood:0,directorEffects:[]};
    for(let i=0;i<10;i++){
      const result=buildFermataConditioning(request,i);
      if(!result.ok)throw Error(result.reason);
      expect(result.selectedGenreId).toBe(ids[i%5]);
      expect(result.value.tokens).toContain(`<KEY_0:${modes[i%5]}>`);
      expect(result.value.programs).toEqual([0]);
      expect(result.value.tokens).toContain(`<TEMPO_${request.compositionBpm}>`);
    }
    const overridden=buildFermataConditioning({...request,mood:3},4);
    if(!overridden.ok)throw Error(overridden.reason);
    expect(overridden.selectedGenreId).toBe(ids[0]);
    expect(overridden.value.tokens).toContain("<KEY_0:major>");
  }
});


it("keeps the named original instrument in seven additional automatic plans",()=>{
  const cases=[
    ["g13-s04","i8-05",107],["g13-s08","i8-03",104],["g15-s04","i8-08",21],
    ["g15-s05","i3-03",24],["g08-s06","i1-01",0],["g07-s08","i1-01",0],
    ["g12-s06","i3-03",24],
  ] as const;
  for(const [id,instrument,program] of cases){
    const req=mk({...active(),chosenGenreIds:[id]});
    const result=buildFermataConditioning({...req,directorEffects:["wind-air","brighter-melody"],
      deemphasizedInstruments:[instrument]});
    if(!result.ok)throw Error(result.reason);
    expect(result.value.requiredPrograms).toEqual([program]);
    expect(result.value.programs).toContain(program);
    expect(Object.isFrozen(result.value.requiredPrograms)).toBe(true);
    expect(buildFermataConditioning({...req,directorEffects:["wind-air"],excludedInstruments:[instrument]}).ok).toBe(false);
    const explicit=buildFermataConditioning({...req,preferredInstruments:["i1-03"]});
    if(!explicit.ok)throw Error(explicit.reason);
    expect(explicit.value.programs).toEqual([4]);
    expect(explicit.value.requiredPrograms).toBeUndefined();
  }
});

it("rotates five jazz and five classical original profiles with the same piano",()=>{
  const groups=[
    {ids:["g06-s01","g06-s02","g06-s03","g06-s05","g06-s06","g06-s07"],modes:["none","minor","major","dorian","mixolydian","lydian"]},
    {ids:["g08-s01","g08-s02","g08-s03","g08-s04","g08-s08"],modes:["none","major","minor","phrygian","lydian"]},
  ];
  for(const {ids,modes} of groups){
    const req={...mk({...active(),chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[],diversity:"experimental" as const};
    for(let i=0;i<ids.length*2;i++){
      const result=buildFermataConditioning(req,i);
      if(!result.ok)throw Error(result.reason);
      expect(result.selectedGenreId).toBe(ids[i%ids.length]);
      expect(result.value.programs).toEqual([0]);
      expect(result.value.tokens).toContain(`<KEY_0:${modes[i%ids.length]}>`);
    }
    const overridden=buildFermataConditioning({...req,mood:3},3);
    if(!overridden.ok)throw Error(overridden.reason);
    expect(overridden.selectedGenreId).toBe(ids[0]);
  }
});


it("rotates six original modal requests within six additional genre families",()=>{
  const groups=[{"ids":["g01-s01","g01-s02","g01-s03","g01-s05","g01-s06","g01-s07"],"modes":["none","major","lydian","mixolydian","phrygian","dorian"]},{"ids":["g02-s01","g02-s02","g02-s03","g02-s04","g02-s05","g02-s06"],"modes":["none","dorian","lydian","minor","phrygian","major"]},{"ids":["g03-s01","g03-s02","g03-s04","g03-s06","g03-s07","g03-s08"],"modes":["none","minor","dorian","lydian","phrygian","mixolydian"]},{"ids":["g04-s01","g04-s02","g04-s03","g04-s04","g04-s05","g04-s06"],"modes":["none","dorian","minor","major","mixolydian","lydian"]},{"ids":["g05-s01","g05-s02","g05-s04","g05-s05","g05-s06","g05-s07"],"modes":["none","major","lydian","mixolydian","dorian","phrygian"]},{"ids":["g11-s01","g11-s02","g11-s03","g11-s05","g11-s06","g11-s08"],"modes":["none","dorian","minor","major","lydian","mixolydian"]}];
  for(const {ids,modes} of groups){
    const req={...mk({...active(),chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"]}),diversity:"experimental" as const,mood:0,directorEffects:[]};
    for(let i=0;i<ids.length*2;i++){
      const result=buildFermataConditioning(req,i);
      if(!result.ok)throw Error(result.reason);
      expect(result.selectedGenreId).toBe(ids[i%ids.length]);
      expect(result.value.tokens).toContain(`<KEY_0:${modes[i%ids.length]}>`);
      expect(result.value.programs).toEqual([0]);
      expect(result.value.drums).toBe(false);
      expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
    }
    for(const variant of [{mood:3,directorEffects:[],mode:"major"},{mood:0,directorEffects:["wind-air"],mode:"lydian"}]){
      const result=buildFermataConditioning({...req,mood:variant.mood,directorEffects:variant.directorEffects},4);
      if(!result.ok)throw Error(result.reason);
      expect(ids).toContain(result.selectedGenreId);
      expect(result.value.tokens).toContain(`<KEY_0:${variant.mode}>`);
      expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
      expect(result.value.programs).toEqual([0]);
    }
  }
});


it("uses exact original meter and mode profiles without changing the favorite or tempo",()=>{
  const profiles={"g04-s07":["none",6,8],"g04-s08":["major",6,8],"g05-s03":["none",6,8],"g05-s09":["none",3,4],"g07-s04":["none",6,8],"g07-s05":["phrygian",4,4],"g07-s06":["mixolydian",2,4],"g07-s09":["minor",6,8],"g08-s05":["none",3,4],"g08-s06":["minor",3,4],"g08-s07":["mixolydian",4,4],"g08-s09":["major",3,4],"g09-s02":["none",6,8],"g09-s04":["none",3,4],"g09-s08":["minor",6,8],"g09-s09":["major",6,8],"g11-s07":["none",3,4],"g11-s09":["major",3,4],"g12-s02":["major",4,4],"g12-s03":["none",6,8],"g12-s05":["mixolydian",4,4],"g12-s06":["none",3,4],"g12-s07":["minor",6,8],"g12-s08":["dorian",4,4],"g12-s09":["none",2,4],"g15-s01":["none",2,4],"g15-s02":["major",4,4],"g15-s03":["mixolydian",4,4],"g15-s04":["minor",2,4],"g15-s05":["phrygian",3,4],"g15-s06":["minor",4,4],"g15-s07":["dorian",4,4],"g15-s08":["lydian",4,4],"g15-s09":["dorian",6,8]} as const;
  for(const [id,[mode,numerator,denominator]] of Object.entries(profiles)){
    const req={...mk({...active(),chosenGenreIds:[id],favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[]};
    const result=buildFermataConditioning(req);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.tokens).toContain(`<KEY_0:${mode}>`);
    expect(result.value.tokens).toContain(`<METER_${numerator}/${denominator}>`);
    expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
    expect(result.value.programs).toEqual([0]);
    const overridden=buildFermataConditioning({...req,mood:3,directorEffects:["wind-air"]});
    if(!overridden.ok)throw Error(overridden.reason);
    expect(overridden.value.tokens).toContain("<KEY_0:major>");
    expect(overridden.value.tokens).toContain(`<METER_${numerator}/${denominator}>`);
  }
});

it("rotates all nine distinct world baseline style requests for one piano at neutral mood",()=>{
  const ids=ALL_SUBGENRE_IDS.filter(id=>id.startsWith("g15-"));
  const req={...mk({...active(),chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[],diversity:"experimental" as const};
  const headers=new Set<string>();
  for(let i=0;i<ids.length*2;i++){
    const result=buildFermataConditioning(req,i);
    if(!result.ok)throw Error(result.reason);
    expect(result.selectedGenreId).toBe(ids[i%ids.length]);
    headers.add(result.value.text);
  }
  expect(headers.size).toBe(9);
  // Mood can collapse modes, but independent actual meters still differ.
  const overridden={...req,mood:3};
  const result=Array.from({length:9},(_,i)=>buildFermataConditioning(overridden,i));
  expect(new Set(result.map(r=>r.ok?r.value.text:"")).size).toBe(4);
});

it("counts 98 distinct coarse-genre/mode/meter requests across the 120 available baselines for the same piano",()=>{
  const ids=ALL_SUBGENRE_IDS.filter(hasFermataDefaultArrangement);
  expect(ids).toHaveLength(120);
  const req={...mk({...active(),chosenGenreIds:ids,favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[],diversity:"experimental" as const};
  const keys=new Set<string>();
  for(let i=0;i<98;i++){
    const result=buildFermataConditioning(req,i);
    if(!result.ok)throw Error(result.reason);
    keys.add(result.value.text);
  }
  expect(keys.size).toBe(98);
  const first=buildFermataConditioning(req,0),next=buildFermataConditioning(req,98);
  expect(next).toEqual(first);
});


it("adds nineteen original rhythm and mode profiles without altering the piano or tempo",()=>{
  const profiles={"g01-s04":["none",2,4],"g01-s08":["minor",3,4],"g01-s09":["major",3,4],"g03-s05":["dorian",6,8],"g03-s09":["mixolydian",3,4],"g04-s09":["minor",2,4],"g05-s08":["mixolydian",6,8],"g02-s07":["minor",6,8],"g02-s08":["dorian",2,4],"g02-s09":["phrygian",2,4],"g10-s03":["lydian",6,8],"g10-s04":["dorian",6,8],"g10-s06":["mixolydian",3,4],"g10-s08":["phrygian",6,8],"g10-s09":["minor",3,4],"g11-s04":["mixolydian",4,4],"g06-s04":["minor",6,8],"g06-s08":["dorian",2,4],"g06-s09":["major",3,4]} as const;
  for(const [id,[mode,n,d]] of Object.entries(profiles)){
    const request={...mk({...active(),chosenGenreIds:[id],favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[]};
    const result=buildFermataConditioning(request);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.tokens).toContain(`<KEY_0:${mode}>`);
    expect(result.value.tokens).toContain(`<METER_${n}/${d}>`);
    expect(result.value.tokens).toContain(`<TEMPO_${request.compositionBpm}>`);
    expect(result.value.programs).toEqual([0]);
  }
});


it("preserves newly differentiated original meters under explicit mood and scene overrides",()=>{
  const profiles={"g01-s03":[6,8],"g05-s07":[6,8],"g04-s02":[3,4],"g05-s02":[2,4],"g11-s05":[6,8],"g11-s06":[3,4],"g11-s08":[6,8],"g11-s01":[6,8],"g04-s06":[3,4]} as const;
  for(const [id,[n,d]] of Object.entries(profiles)){
    const req={...mk({...active(),chosenGenreIds:[id],favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[]};
    for(const variant of [req,{...req,mood:-3},{...req,directorEffects:["wind-air"]}]){
      const result=buildFermataConditioning(variant);
      if(!result.ok)throw Error(result.reason);
      expect(result.value.tokens).toContain(`<METER_${n}/${d}>`);
      expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
      expect(result.value.programs).toEqual([0]);
      expect(result.value.drums).toBe(false);
    }
  }
});


it("preserves original musical meter and modal profiles for additional supported styles",()=>{
  const meters={"g13-s04":[3,4],"g13-s08":[6,8],"g01-s06":[3,4],"g05-s04":[2,4],"g11-s02":[3,4],"g10-s07":[2,4],"g10-s05":[2,4],"g11-s03":[2,4]} as const;
  const modes={"g13-s04":"minor","g13-s05":"phrygian","g13-s08":"lydian"} as const;
  for(const [id,[n,d]] of Object.entries(meters)){
    const req={...mk({...active(),chosenGenreIds:[id],favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[]};
    const result=buildFermataConditioning(req);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.tokens).toContain(`<METER_${n}/${d}>`);
    expect(result.value.tokens).toContain(`<TEMPO_${req.compositionBpm}>`);
    expect(result.value.programs).toEqual([0]);
  }
  for(const [id,mode] of Object.entries(modes)){
    const req={...mk({...active(),chosenGenreIds:[id],favoriteInstrumentIds:["i1-01"]}),mood:0,directorEffects:[]};
    const result=buildFermataConditioning(req);
    if(!result.ok)throw Error(result.reason);
    expect(result.value.tokens).toContain(`<KEY_0:${mode}>`);
    const scene=buildFermataConditioning({...req,directorEffects:["wind-air"]});
    if(!scene.ok)throw Error(scene.reason);
    expect(scene.value.tokens).toContain("<KEY_0:lydian>");
  }
});
