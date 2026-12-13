/** Optional performance of the already verified score, not a new composition.
 * Only note-on velocity changes; every pitch, start/end, track, tempo and
 * duration stays original. No sample, microphone audio or added note. */
import type {MusicRequest} from "./music-preferences";
export type PerformanceScene="rain"|"quiet"|"wind"|"birds"|"traffic"|"none";
export type FermataPerformanceExpression=Readonly<{
  pulseBpm:number|null;strength:number;density:number;offsetUs:number;
  pulsePhase?:number;
  scene:PerformanceScene;
  transitionFrom?:PerformanceScene;
  transitionUs?:number;
  drums:boolean;melodic:boolean;
}>;
export function performanceScene(request:Readonly<MusicRequest>):PerformanceScene{
  const effects=new Set(request.directorEffects);
  return effects.has("soften-arrangement")?"rain":effects.has("sparser-arrangement")?"quiet":
    effects.has("brighter-melody")?"birds":effects.has("wind-air")?"wind":effects.has("deeper-pads")?"traffic":"none";
}
export function performanceExpression(request:Readonly<MusicRequest>,drums:boolean,offsetUs=0,previousScene?:PerformanceScene):FermataPerformanceExpression|undefined{
  const effects=new Set(request.directorEffects);
  const bpm=request.stepAccentBpm;
  const pulse=effects.has("accent-step-percussion")&&typeof bpm==="number"&&
    Number.isFinite(bpm)&&bpm>=55&&bpm<=180&&Number.isFinite(request.stepAccentStrength)&&
    request.stepAccentStrength>0?bpm:null;
  const scene=performanceScene(request);
  const transitionUs=previousScene!==undefined&&previousScene!==scene&&
    [2800,4800,8000].includes(request.transitionMs)?request.transitionMs*1000:0;
  if(pulse===null&&scene==="none"&&transitionUs===0)return undefined;
  if(!Number.isSafeInteger(offsetUs)||offsetUs<0)throw Error("Invalid performance offset");
  return Object.freeze({pulseBpm:pulse,strength:pulse===null?0:Math.min(.6,request.stepAccentStrength),
    density:Number.isFinite(request.density)?Math.max(.25,Math.min(.7,request.density)):.36,
    offsetUs,scene,drums,melodic:request.preferredInstruments.length>0&&!drums,
    ...(pulse!==null&&typeof request.stepAccentPhase==="number"&&Number.isFinite(request.stepAccentPhase)&&
      request.stepAccentPhase>=0&&request.stepAccentPhase<1?{pulsePhase:request.stepAccentPhase}:{}),
    ...(transitionUs>0&&previousScene!==undefined?{transitionFrom:previousScene,transitionUs}:{})});
}
function sceneFactor(scene:PerformanceScene,channel:number,t:number):number{
  if(scene==="rain")return channel===9?.78:.88;
  if(scene==="quiet")return channel===9?.65:.78;
  if(scene==="wind")return .91+.08*Math.sin(2*Math.PI*t/4_000_000);
  if(scene==="birds")return channel===9?.93:1.05+.06*Math.sin(2*Math.PI*t/900_000);
  if(scene==="traffic")return channel===9?1.08:1.02;
  return 1;
}
export function performanceVelocity(velocity:number,channel:number,atUs:number,p:FermataPerformanceExpression):number{
  const t=atUs+p.offsetUs;
  let factor=sceneFactor(p.scene,channel,t);
  // Interpolate only the articulation of original attacks. No added notes,
  // altered timing, inserted silence, mixer gain or synthetic PCM.
  if(p.transitionFrom!==undefined&&p.transitionUs!==undefined&&p.transitionUs>0&&t<p.transitionUs){
    const u=Math.max(0,t/p.transitionUs);
    const blend=u*u*(3-2*u);
    const previous=sceneFactor(p.transitionFrom,channel,t);
    factor=previous+(factor-previous)*blend;
  }
  // Accentuate original drum attacks near the independent step grid.
  // A solo favorite may use its own existing melodic attacks instead;
  // it is not percussion and no new instrument is introduced.
  if(p.pulseBpm!==null&&(channel===9?p.drums:p.melodic)){
    const phase=t*p.pulseBpm/60_000_000+(p.pulsePhase??0);
    const distance=Math.abs(phase-Math.round(phase));
    const accent=Math.max(0,1-distance/.35);
    const strength=p.strength*(channel===9?1:.45);
    factor*=1-strength*.28+strength*(.55+p.density*.25)*accent;
  }
  return Math.max(1,Math.min(127,Math.round(velocity*factor)));
}
