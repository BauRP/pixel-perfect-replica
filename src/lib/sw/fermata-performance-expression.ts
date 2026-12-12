/** Optional performance of the already verified score, not a new composition.
 * Only note-on velocity changes; every pitch, start/end, track, tempo and
 * duration stays original. No sample, microphone audio or added note. */
import type {MusicRequest} from "./music-preferences";
export type FermataPerformanceExpression=Readonly<{
  pulseBpm:number|null;strength:number;density:number;offsetUs:number;
  scene:"rain"|"quiet"|"wind"|"birds"|"traffic"|"none";
  drums:boolean;melodic:boolean;
}>;
export function performanceExpression(request:Readonly<MusicRequest>,drums:boolean,offsetUs=0):FermataPerformanceExpression|undefined{
  const effects=new Set(request.directorEffects);
  const bpm=request.stepAccentBpm;
  const pulse=effects.has("accent-step-percussion")&&typeof bpm==="number"&&
    Number.isFinite(bpm)&&bpm>=55&&bpm<=180&&Number.isFinite(request.stepAccentStrength)&&
    request.stepAccentStrength>0?bpm:null;
  const scene=effects.has("soften-arrangement")?"rain":effects.has("sparser-arrangement")?"quiet":
    effects.has("brighter-melody")?"birds":effects.has("wind-air")?"wind":effects.has("deeper-pads")?"traffic":"none";
  if(pulse===null&&scene==="none")return undefined;
  if(!Number.isSafeInteger(offsetUs)||offsetUs<0)throw Error("Invalid performance offset");
  return Object.freeze({pulseBpm:pulse,strength:pulse===null?0:Math.min(.6,request.stepAccentStrength),
    density:Number.isFinite(request.density)?Math.max(.25,Math.min(.7,request.density)):.36,
    offsetUs,scene,drums,melodic:request.preferredInstruments.length>0&&!drums});
}
export function performanceVelocity(velocity:number,channel:number,atUs:number,p:FermataPerformanceExpression):number{
  const t=atUs+p.offsetUs;
  let factor=1;
  // Scene-specific articulation affects existing attacks, not mixer volume.
  if(p.scene==="rain")factor=channel===9?.78:.88;
  else if(p.scene==="quiet")factor=channel===9?.65:.78;
  else if(p.scene==="wind")factor=.91+.08*Math.sin(2*Math.PI*t/4_000_000);
  else if(p.scene==="birds")factor=channel===9?.93:1.05+.06*Math.sin(2*Math.PI*t/900_000);
  else if(p.scene==="traffic")factor=channel===9?1.08:1.02;
  // Accentuate original drum attacks near the independent step grid.
  // A solo favorite may use its own existing melodic attacks instead;
  // it is not percussion and no new instrument is introduced.
  if(p.pulseBpm!==null&&(channel===9?p.drums:p.melodic)){
    const phase=t*p.pulseBpm/60_000_000;
    const distance=Math.abs(phase-Math.round(phase));
    const accent=Math.max(0,1-distance/.35);
    const strength=p.strength*(channel===9?1:.45);
    factor*=1-strength*.28+strength*(.55+p.density*.25)*accent;
  }
  return Math.max(1,Math.min(127,Math.round(velocity*factor)));
}
