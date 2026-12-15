/**
 * Connects real music preferences and the live director to a FUTURE local
 * Fermata/MNN adapter. No network, microphone access, fake notes or PCM.
 * The real generator is injected explicitly; without it, nothing plays.
 */
import {MusicPreferencesChangedError,type RealScoreSource} from "./continuous-midi-scores";
import type { Settings } from "./settings";
import type { ClipMeta } from "./engine";
import type { ControlPlan } from "./music-control";
import { buildMusicRequest, type MusicRequest } from "./music-preferences";
import { fermataTickAtUs, MAX_FERMATA_SCORE_PARTS, type DecodedMidiScore } from "./decoded-midi-score";
import {prepareFermataMidiForRender} from "./fermata-prepared-midi";
import {performanceExpression,performanceScene,type PerformanceScene} from "./fermata-performance-expression";
import {createFermataTechniqueCoverage,fermataDrumSelectionProblems,missingFermataPlanParts} from "./fermata-plan-coverage";
import {createFermataCompositionDeadline,remainingFermataGenerationMs} from "./fermata-generation-deadline";
import { buildFermataConditioning, type FermataHeader } from "./fermata-conditioning";

/** Explicit multi-score receipt from one original decoder context.
 * Every part must pass the same score and instrument checks before any
 * part is returned. A settings revision invalidates the whole old queue.
 */
export type FermataScoreBatch=Readonly<{kind:"fermata-score-batch";scores:readonly unknown[]}>;
function scoreBatch(value:unknown):readonly unknown[]{
  if(value&&typeof value==="object"&&!Array.isArray(value)&&
     (value as {kind?:unknown}).kind==="fermata-score-batch"){
    const scores=(value as Partial<FermataScoreBatch>).scores;
    if(!Array.isArray(scores)||scores.length<1||scores.length>MAX_FERMATA_SCORE_PARTS)
      throw Error("Неверное количество частей партитуры Fermata");
    return scores;
  }
  return [value];
}

export interface LicensedLocalMidiGenerator {
  /** The original REMI+ header strings, not guessed tokenizer IDs. */
  generate(request:Readonly<MusicRequest>,signal:AbortSignal,
    conditioning:Readonly<FermataHeader>,compositionDeadline:number,
    assertNativeDispatch?:()=>void):Promise<unknown|null>;
}
export interface LiveMusicRequestInputs {
  currentSettings():Settings;
  currentPlan():ControlPlan;
  currentFavorites():ClipMeta[];
  /** Invalidates an in-flight score on explicit settings changes. Routine
   * environment/step observations should apply to the next composition. */
  revision():number;
}
export class AdaptiveMidiSource implements RealScoreSource {
  // Keep a timed-out native operation counted until it actually settles.
  // A JS timeout alone does not stop CPU-heavy MNN inference.
  private nativeInFlight=false;
  private nativeSettlement:Promise<void>|null=null;
  private sequenceIndex=0;
  private pending:readonly DecodedMidiScore[]=[];
  private pendingRevision:number|null=null;
  private readonly scoreRevisions=new WeakMap<object,number>();
  private readonly scoreGenres=new WeakMap<object,string>();
  private readonly scoreScenes=new WeakMap<object,PerformanceScene>();
  private admittedScene:{scene:PerformanceScene;revision:number}|undefined;
  /** Only an actual accepted PCM packet can establish a previous scene.
   * Speculative, discarded or foreign scores never seed a transition. */
  confirmQueuedScore(score:unknown):void{
    if(typeof score!=="object"||score===null)return;
    const revision=this.scoreRevisions.get(score),scene=this.scoreScenes.get(score);
    if(revision===undefined||scene===undefined||revision!==this.inputs.revision())return;
    this.admittedScene={scene,revision};
  }
  /** Preserve the admitted conditioning even when preferences change during playback. */
  genreFor(score:unknown):string|undefined{
    return typeof score==="object"&&score!==null?this.scoreGenres.get(score):undefined;
  }
  constructor(private readonly generator:LicensedLocalMidiGenerator,
    private readonly inputs:LiveMusicRequestInputs,
    private readonly maxWaitMs=120_000) {}

  /** A prepared score may wait outside this source while current music plays.
   * Keep the original immutable MIDI object and fence its actual admission.
   * Environment updates intentionally do not increment the settings revision. */
  isCurrent(score:unknown):boolean{
    return typeof score==="object"&&score!==null&&
      this.scoreRevisions.get(score)===this.inputs.revision();
  }
  /** Drop only the old, unplayed remainder. The current audio is not touched. */
  discardStale(score:unknown):boolean{
    if(typeof score!=="object"||score===null)return false;
    const revision=this.scoreRevisions.get(score);
    if(revision===undefined||revision===this.inputs.revision())return false;
    if(this.pendingRevision===revision){
      this.pending=[];this.pendingRevision=null;
    }
    return true;
  }

  /** Only the sequence's bounded preference recovery calls this. A JS
   * cancellation alone does not prove MNN has released its native owner. */
  async retryAfterSettingsChange(signal:AbortSignal,assertDispatch?:()=>void):Promise<unknown|null>{
    if(signal.aborted)throw Error("Музыкальная генерация остановлена");
    const settling=this.nativeSettlement;
    if(settling){
      let detach=()=>{};
      try{
        await Promise.race([settling,new Promise<never>((_,reject)=>{
          const abort=()=>reject(Error("Музыкальная генерация остановлена"));
          signal.addEventListener("abort",abort,{once:true});
          detach=()=>signal.removeEventListener("abort",abort);
          if(signal.aborted)abort();
        })]);
      }finally{detach();}
    }
    if(signal.aborted)throw Error("Музыкальная генерация остановлена");
    assertDispatch?.();
    return this.next(signal,assertDispatch);
  }

  async next(signal?:AbortSignal,assertDispatch?:()=>void):Promise<unknown|null>{
    if(this.nativeInFlight)
      throw new Error("Предыдущая генерация ещё завершает работу");
    const revision=this.inputs.revision();
    if(!Number.isSafeInteger(revision)||revision<0)
      throw new Error("Неверная версия настроек музыкального генератора");
    if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
    // Never dequeue an unplayed batch part while its dispatch is deferred.
    assertDispatch?.();
    if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
    // The dispatch callback is external and may change preferences
    // synchronously. Do not hand out a stale queued part on that boundary.
    const currentRevision=this.inputs.revision();
    if(currentRevision!==revision){
      if(this.pendingRevision!==null&&this.pendingRevision!==currentRevision){
        this.pending=[];this.pendingRevision=null;
      }
      throw new MusicPreferencesChangedError("Настройки изменились: старый запрос отклонён");
    }
    if(this.pending.length){
      if(this.pendingRevision!==revision){
        // Explicit user changes revoke all not-yet-delivered old parts.
        this.pending=[];this.pendingRevision=null;
        throw new MusicPreferencesChangedError("Настройки изменились: оставшиеся части старой композиции отклонены");
      }
      const next=this.pending[0]!;
      this.pending=this.pending.slice(1);
      if(!this.pending.length)this.pendingRevision=null;
      return next;
    }
    const request=buildMusicRequest(this.inputs.currentSettings(),
      this.inputs.currentPlan(),this.inputs.currentFavorites());
    if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
    if(this.inputs.revision()!==revision)
      throw new MusicPreferencesChangedError("Настройки изменились: старый запрос отклонён");
    // Parent groups are only UI categories. At least one REAL selectable
    // subgenre must survive hard exclusions; never override user blocks.
    if(!request.genreCandidates.some(id=>/^g\d{2}-s\d{2}$/.test(id)))
      throw new Error("Все выбранные музыкальные направления исключены");
    const conditioning=buildFermataConditioning(request,this.sequenceIndex);
    if(!conditioning.ok)
      throw new Error("Fermata: "+conditioning.reason);
    if(!Number.isSafeInteger(this.maxWaitMs)||this.maxWaitMs<1000||
       this.maxWaitMs>300_000)
      throw new Error("Некорректный предел ожидания музыкальной модели");
    const frozen:Readonly<MusicRequest>=Object.freeze({
      ...request,
      genreCandidates:Object.freeze([...request.genreCandidates]) as unknown as string[],
      emphasizedGenres:Object.freeze([...request.emphasizedGenres]) as unknown as string[],
      excludedGenres:Object.freeze([...request.excludedGenres]) as unknown as string[],
      deemphasizedGenres:Object.freeze([...request.deemphasizedGenres]) as unknown as string[],
      preferredInstruments:Object.freeze([...request.preferredInstruments]) as unknown as string[],
      excludedInstruments:Object.freeze([...request.excludedInstruments]) as unknown as string[],
      deemphasizedInstruments:Object.freeze([...request.deemphasizedInstruments]) as unknown as string[],
      directorEffects:Object.freeze([...request.directorEffects]) as unknown as string[],
    });
    const compositionDeadline=createFermataCompositionDeadline(this.maxWaitMs);
    const assertRevision=()=>{
      if(this.inputs.revision()!==revision)
        throw new MusicPreferencesChangedError("Настройки изменились: старый запрос отклонён");
    };
    const controller=new AbortController();
    let timedOut=false;
    let settingsChanged=false;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let revisionTimer:ReturnType<typeof setInterval>|undefined;
    let rejectWait:((error:Error)=>void)|undefined;
    const guard=new Promise<never>((_,reject)=>{rejectWait=reject;});
    const cancel=(message:string,preferencesChanged=false)=>{
      controller.abort();
      rejectWait?.(preferencesChanged?new MusicPreferencesChangedError(message):new Error(message));
    };
    const abort=()=>cancel("Музыкальная генерация остановлена");
    signal?.addEventListener("abort",abort,{once:true});
    if(signal?.aborted)abort();
    try {
      timeout=setTimeout(()=>{
        timedOut=true;
        cancel("Музыкальная модель не ответила за установленное время");
      },this.maxWaitMs);
      revisionTimer=setInterval(()=>{
        if(signal?.aborted){abort();return;}
        if(performance.now()>=compositionDeadline){
          timedOut=true;cancel("Музыкальная модель не ответила за установленное время");return;
        }
        if(this.inputs.revision()!==revision){
          settingsChanged=true;
          cancel("Настройки изменились во время генерации: старый результат отклонён",true);
        }
      },250);
      const value=await Promise.race([
        Promise.resolve().then(()=>{
          if(controller.signal.aborted)return null;
          if(this.nativeInFlight)
            throw new Error("Предыдущая генерация ещё завершает работу");
          this.nativeInFlight=true;
          const work=Promise.resolve().then(()=>{
            if(controller.signal.aborted)return null;
            remainingFermataGenerationMs(compositionDeadline);
            assertRevision();
            // No MNN call after a hold/resource change in the actual
            // generator microtask. A deferral is not a native failure.
            assertDispatch?.();
            if(controller.signal.aborted)return null;
            remainingFermataGenerationMs(compositionDeadline);
            assertRevision();
            const assertNativeDispatch=()=>{
              if(controller.signal.aborted||signal?.aborted)throw Error("Музыкальная генерация остановлена");
              remainingFermataGenerationMs(compositionDeadline);
              assertRevision();
              assertDispatch?.();
              if(controller.signal.aborted||signal?.aborted)throw Error("Музыкальная генерация остановлена");
              remainingFermataGenerationMs(compositionDeadline);
              assertRevision();
            };
            return this.generator.generate(frozen,controller.signal,conditioning.value,compositionDeadline,assertNativeDispatch);
          }).finally(()=>{this.nativeInFlight=false;});
          // Track actual generator settlement independently of the aborted
          // JS wait. Do not reject the settlement receipt on native failure.
          const settled=work.then(()=>undefined,()=>undefined);
          this.nativeSettlement=settled;
          void settled.then(()=>{if(this.nativeSettlement===settled)this.nativeSettlement=null;});
          return work;
        }),
        guard,
      ]);
      if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
      if(timedOut)throw new Error("Музыкальная модель не ответила за установленное время");
      remainingFermataGenerationMs(compositionDeadline);
      if(settingsChanged || this.inputs.revision()!==revision)
        throw new MusicPreferencesChangedError("Настройки изменились во время генерации: старый результат отклонён");
      if(value===null)return null;
      const allowedPrograms=new Set(conditioning.value.programs);
      const accepted:DecodedMidiScore[]=[];
      // Collect exact planned-part coverage in the existing validation pass.
      // Avoid allocating and walking a second complete batch of note objects.
      const requireAllPlanned=frozen.preferredInstruments.length>0;
      const requiredCoverage=requireAllPlanned||conditioning.value.requiredPrograms?.length
        ?new Map<number,{channel:number;program:number}>():undefined;
      const drumKeys=conditioning.value.drumFamilies?.length||conditioning.value.excludedDrumKeys?.length
        ?new Set<number>():undefined;
      const techniqueCoverage=conditioning.value.techniques?.length
        ?createFermataTechniqueCoverage(conditioning.value):undefined;
      // Validate the complete batch atomically; never play the first part
      // of a batch that contains a malformed or excluded later part.
      // Large MIDI serialization is synchronous: a timer cannot interrupt
      // it. Check the exact shared deadline at every expensive boundary.
      const assertBatchActive=()=>{
        remainingFermataGenerationMs(compositionDeadline);
        if(signal?.aborted||controller.signal.aborted)throw Error("Музыкальная генерация остановлена");
        assertRevision();
      };
      let performanceOffsetUs=0;
      const scene=performanceScene(frozen);
      const previousScene=this.admittedScene?.revision===revision?this.admittedScene.scene:undefined;
      for(const part of scoreBatch(value)){
        assertBatchActive();
        const expression=performanceExpression(frozen,conditioning.value.drums,performanceOffsetUs,previousScene);
        const checked=expression?prepareFermataMidiForRender(part,expression):prepareFermataMidiForRender(part);
        assertBatchActive();
        if(!checked.ok)throw new Error("Генератор вернул неправильную партитуру: "+checked.reason);
        for(const note of checked.value.notes){
          if(note.channel===9 ? !conditioning.value.drums : !allowedPrograms.has(note.program))
            throw new Error("Fermata вернула запрещённую или незапланированную партию");
          if(note.channel===9)drumKeys?.add(note.pitch);
          if(techniqueCoverage)techniqueCoverage.observe({channel:note.channel,program:note.program,pitch:note.pitch,
            startTick:fermataTickAtUs(performanceOffsetUs+note.startUs,frozen.compositionBpm),
            endTick:fermataTickAtUs(performanceOffsetUs+note.endUs,frozen.compositionBpm)});
          if(requiredCoverage){
            const key=note.channel===9?128:note.program;
            if(!requiredCoverage.has(key))requiredCoverage.set(key,{channel:note.channel,program:note.program});
          }
        }
        // The prepared snapshot already passed full MIDI serialization,
        // including voice capacity and the native file-size limit. The
        // exact immutable score carries that prepared MIDI to Sonivox.
        accepted.push(checked.value);
        performanceOffsetUs+=checked.value.durationUs;
      }
      // Explicit favorites are required across the entire current plan,
      // not in each individual cut. Automatic arrangements remain preferences.
      assertBatchActive();
      if(requiredCoverage){
        const missing=missingFermataPlanParts(conditioning.value,requiredCoverage.values(),requireAllPlanned);
        assertBatchActive();
        if(missing.length)throw Error("Fermata пропустила выбранные инструменты: "+missing.join(", "));
      }
      if(drumKeys){
        const problems=fermataDrumSelectionProblems(conditioning.value,drumKeys);
        if(problems.length)throw Error("Fermata не создала выбранные ударные: "+problems.join(", "));
      }
      const missingTechniques=techniqueCoverage?.missing()??[];
      if(missingTechniques.length)throw Error("Fermata не создала выбранную технику: "+missingTechniques.join(", "));
      // A delayed timer or synchronous MIDI work must not admit an expired batch.
      remainingFermataGenerationMs(compositionDeadline);
      if(signal?.aborted)throw Error("Музыкальная генерация остановлена");
      if(this.inputs.revision()!==revision)throw new MusicPreferencesChangedError("Настройки изменились: старый результат отклонён");
      for(const part of accepted){
        this.scoreRevisions.set(part,revision);
        this.scoreGenres.set(part,conditioning.selectedGenreId);
        this.scoreScenes.set(part,scene);
      }
      this.pending=Object.freeze(accepted.slice(1));
      this.pendingRevision=this.pending.length?revision:null;
      // Advance conditioning once per actual model composition, not per cut.
      this.sequenceIndex=(this.sequenceIndex+1)%1_000_000;
      return accepted[0]!;
    }catch(error){
      if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
      if(error instanceof MusicPreferencesChangedError)remainingFermataGenerationMs(compositionDeadline);
      throw error;
    }finally {
      if(timeout!==undefined)clearTimeout(timeout);
      if(revisionTimer!==undefined)clearInterval(revisionTimer);
      signal?.removeEventListener("abort",abort);
      controller.abort();
    }
  }
}
