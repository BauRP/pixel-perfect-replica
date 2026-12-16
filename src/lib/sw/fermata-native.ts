/**
 * Native Fermata/MNN package inspection. This is a real bridge into Android,
 * not a music generator. A checked file inventory is NOT working inference.
 * All functions fail closed; no server, microphone or fabricated MIDI/PCM.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { registerAdapters, unavailableAdapters, type Result } from "./engine";
import { withNativeDeadline } from "./native-call-deadline";
import type { FermataHeader } from "./fermata-conditioning";
import {prepareFermataPrefix} from "./fermata-prefix";
import {splitFermataAtomicBars} from "./fermata-atomic-bars";
import {collectFermataDiagnosticSegment, FermataGeneratedCandidateRejected, type FermataDiagnosticCollection} from "./fermata-diagnostic-collection";
import {consumePreparedFermataMidi} from "./fermata-prepared-midi";
import {freezeFermataVelocityCalibration} from "./fermata-score-integrity";
import {matchesProjectFermataVelocity,type FermataDecoderStatus} from "./fermata-velocity-profile";
import {readNativeFermataGenerationReceipt} from "./fermata-generation-receipt";
import {remainingFermataGenerationMs,fermataNativeSamplingDeadline} from "./fermata-generation-deadline";
import type { VerifiedMidiRenderer } from "./verified-midi-pcm-bridge";

export type FermataPackageStatus = {
  model:"haster/Fermata-0.2B-v1";
  runtime:"Alibaba/MNN";
  manifestPresent:boolean;
  modelPackaged:boolean;
  tokenizerPackaged:boolean;
  mnnPackaged:boolean;
  synthPackaged:boolean;
  soundbankPackaged:boolean;
  licenseEvidencePackaged:boolean;
  packageComplete:boolean;
  arm64Supported:boolean;
  generationReady:false;
  /** Read-only hint from the native verified file cache, not Play admission. */
  preparedCacheWarm?:boolean;
  /** Positive cold-cache receipt only from an idle native model owner. */
  preparedCacheCold?:boolean;
  /** Present only after independent calibration review, not Play readiness. */
  velocityCalibration?:readonly number[];
  /** Present only for the independently reviewed, hash-bound codec descriptor. */
  decoderStatus?:FermataDecoderStatus;
};
type NativeFermata = {inspect():Promise<unknown>;encodeHeader(input:{tokens:string[];prefixTokens?:string[]}):Promise<unknown>;decodeTokens(input:{tokenIds:number[]}):Promise<unknown>;prepareModel(input:{operationId:string;audioSessionId:number}):Promise<unknown>;cancelPreparation(input:{operationId:string}):Promise<void>;generateIds(input:{tokenIds:number[];maxTokens:number;diversity:number;maxPerformance:boolean;operationId:string;audioSessionId:number;timeoutMs:number}):Promise<unknown>;
  cancelGeneration(input:{operationId:string}):Promise<void>;
  confirmModelOperationReleased(input:{operationId:string;kind:"prepare"|"generate"}):Promise<unknown>;
  renderMidi(input:{midi:string;frames:number;operationId:string;audioSessionId:number}):Promise<unknown>;
  bindMidiPcm(input:{renderId:string;audioSessionId:number;startRequestId:number}):Promise<unknown>;
  readMidiPcm(input:{fromFrame:number;frameCount:number;renderId:string}):Promise<unknown>;
  cancelMidiRender(input:{operationId:string}):Promise<void>;
  releaseMidiPcm(input:{operationId:string}):Promise<unknown>};
const native=registerPlugin<NativeFermata>("SoundWorldFermata");
// Capacitor may reject with a plain {message} object rather than Error.
// Preserve a bounded human-readable bridge error without changing ownership,
// retry eligibility, or interpreting a rejection as success.
function nativeFermataError(value:unknown):Error{
  if(value instanceof Error)return value;
  const message=value&&typeof value==="object"?(value as {message?:unknown}).message:undefined;
  return new Error(typeof message==="string"&&message.trim()&&message.length<=500?
    message:"Ошибка локального музыкального движка");
}
// Cancellation acknowledgement is not the lifetime of the native worker.
// An operation-scoped cancel may arrive late; it cannot affect another ID.
// Keep the real work/release guards, but never wait indefinitely for the
// acknowledgement once the corresponding real operation has settled.
function requestCancellation(work:()=>Promise<void>):Promise<void>{
  return withNativeDeadline(work,2000).catch(()=>undefined);
}
function newOperationId():string{
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte=>byte.toString(16).padStart(2,"0")).join("");
}
const fields=[
  "manifestPresent","modelPackaged","tokenizerPackaged","mnnPackaged",
  "synthPackaged","soundbankPackaged","licenseEvidencePackaged",
  "packageComplete","arm64Supported",
] as const;

export function parseFermataPackageStatus(value:unknown):FermataPackageStatus|null {
  if(value===null || typeof value!=="object")return null;
  const data=value as Record<string,unknown>;
  if(data["model"]!=="haster/Fermata-0.2B-v1" || data["runtime"]!=="Alibaba/MNN")return null;
  const status:Record<string,unknown>={
    model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",generationReady:false,
  };
  for(const field of fields) {
    if(typeof data[field]!=="boolean")return null;
    status[field]=data[field];
  }
  // Do not allow a contradictory native capability response to authorize
  // preparation or rendering through the typed bridge.
  if(status["packageComplete"]===true&&fields.some(field=>field!=="arm64Supported"&&status[field]!==true))
    return null;
  if(status["packageComplete"]===true&&status["arm64Supported"]===true){
    if(data["preparedCacheWarm"]===true&&data["preparedCacheCold"]!==true)
      status["preparedCacheWarm"]=true;
    if(data["preparedCacheCold"]===true&&data["preparedCacheWarm"]===false){
      // Keep the explicit negative warm receipt through repeat parsing of
      // the one-use Play package (unknown is not equivalent to cold).
      status["preparedCacheWarm"]=false;
      status["preparedCacheCold"]=true;
    }
  }
  if(data["velocityCalibration"]!==undefined){
    if(status["packageComplete"]!==true)return null;
    try{status["velocityCalibration"]=freezeFermataVelocityCalibration(data["velocityCalibration"]);}
    catch{return null;}
  }
  if(data["decoderStatus"]!==undefined){
    if((data["decoderStatus"]!=="verified-original"&&data["decoderStatus"]!=="verified-compatible-v1")||status["packageComplete"]!==true||status["velocityCalibration"]===undefined)return null;
    if(data["decoderStatus"]==="verified-compatible-v1"&&!matchesProjectFermataVelocity(status["velocityCalibration"] as readonly number[]))return null;
    status["decoderStatus"]=data["decoderStatus"];
  }
  // A malicious/broken bridge claiming "generationReady" must never
  // enable AI until genuine model inference and PCM are integrated.
  return status as FermataPackageStatus;
}

/** A caller-provided decoder table cannot establish its own provenance. */
export function matchesReviewedFermataCalibration(status:FermataPackageStatus|null,values:readonly number[]):boolean{
  const reviewed=status?.velocityCalibration;
  return status?.packageComplete===true&&status.arm64Supported&&reviewed!==undefined&&
    reviewed.length===16&&values.length===16&&reviewed.every((v,i)=>v===values[i]);
}

/** Separate codec approval from a reviewed table and from actual playback. */
export function matchesReviewedFermataDecoder(status:FermataPackageStatus|null,values:readonly number[],mode:FermataDecoderStatus="verified-original"):boolean{
  if(mode==="verified-compatible-v1")
    return status?.decoderStatus===mode&&matchesProjectFermataVelocity(values)&&matchesReviewedFermataCalibration(status,values);
  if(mode!=="verified-original")return false;
  return status?.decoderStatus==="verified-original"&&matchesReviewedFermataCalibration(status,values);
}

// The native read-only inspector has one worker and one queue slot.
// Concurrent Studio availability and Play checks must not flood it.
// Share only an outstanding bounded read, never a cached admission.
let packageInspection:Promise<unknown>|null=null;
export async function inspectFermataPackage():Promise<FermataPackageStatus|null> {
  if(Capacitor.getPlatform()!=="android")return null;
  try {
    if(packageInspection===null){
      const shared:Promise<unknown>=withNativeDeadline(()=>native.inspect(),2500)
        .finally(()=>{if(packageInspection===shared)packageInspection=null;});
      packageInspection=shared;
    }
    // Each caller receives a separately parsed snapshot. After settlement
    // a subsequent call performs a fresh native check. A timeout releases
    // only this read-only JS reservation; a late receipt cannot admit Play.
    return parseFermataPackageStatus(await packageInspection);
  }catch {return null;}
}

/** Real atomic header encoding through the packaged, hash-checked vocabulary.
 * No fallback tokenizer or invented IDs. Not a model-inference call. */
export async function encodeNativeFermataHeader(header:Readonly<FermataHeader>,prefix:readonly string[]=[]):Promise<readonly number[]> {
  if(Capacitor.getPlatform()!=="android")
    throw new Error("Оригинальный токенизатор Fermata доступен только в Android");
  const prepared=prepareFermataPrefix(header,prefix,1);
  const result=await withNativeDeadline(()=>native.encodeHeader({tokens:[...header.tokens],prefixTokens:[...prepared]}),5000);
  const ids=(result as {tokenIds?:unknown}|null)?.tokenIds;
  if(!Array.isArray(ids)||ids.length!==header.tokens.length+prepared.length||
     ids.some(id=>typeof id!=="number"||!Number.isSafeInteger(id)||id<0||id>=9507))
    throw new Error("Неверные номера оригинальных токенов Fermata");
  return Object.freeze([...ids] as number[]);
}

export async function decodeNativeFermataTokens(ids:readonly number[]):Promise<readonly string[]> {
  if(Capacitor.getPlatform()!=="android"||ids.length<1||ids.length>4096||
     ids.some(id=>!Number.isSafeInteger(id)||id<0||id>=9507))
    throw new Error("Неверный результат музыкальной модели Fermata");
  const result=await withNativeDeadline(()=>native.decodeTokens({tokenIds:[...ids]}),5000);
  const tokens=(result as {tokens?:unknown}|null)?.tokens;
  if(!Array.isArray(tokens)||tokens.length!==ids.length||
     tokens.some(token=>typeof token!=="string"||token.length===0))
    throw new Error("Некорректные музыкальные токены Fermata");
  return Object.freeze([...tokens] as string[]);
}

/** Explicit developer/runtime preparation, never invoked during UI startup. */
type ModelOwner={signal:AbortSignal|undefined;operationId:string|null};
let preparing:ModelOwner|null=null;
let generationOwner:ModelOwner|null=null;

// A new Play may recover only abandoned, exact operations. The native
// inspector must attest actual completion; a timeout is never proof.
export async function recoverAbandonedNativeModel(signal:AbortSignal):Promise<void>{
  for(const kind of ["prepare","generate"] as const){
    const previous=kind==="prepare"?preparing:generationOwner;
    if(!previous)continue;
    if(signal.aborted)throw new Error("Музыкальная операция остановлена");
    if(!previous.signal?.aborted||!previous.operationId)
      throw new Error("Предыдущая музыкальная операция ещё завершается");
    const operationId=previous.operationId;
    const receipt=await withNativeDeadline(()=>native.confirmModelOperationReleased({operationId,kind}),2500)
      .catch(error=>{throw nativeFermataError(error);});
    if(signal.aborted)throw new Error("Музыкальная операция остановлена");
    const current=kind==="prepare"?preparing:generationOwner;
    if(current!==previous)continue;
    const proof=receipt as {releasedOperationId?:unknown;kind?:unknown}|null;
    if(proof?.releasedOperationId!==operationId||proof.kind!==kind)
      throw new Error("Не подтверждено завершение музыкальной операции");
    if(kind==="prepare")preparing=null;else generationOwner=null;
  }
}
export function prepareNativeFermataModel(signal?:AbortSignal,audioSessionId=0):Promise<string> {
  if(Capacitor.getPlatform()!=="android")return Promise.reject(new Error("MNN доступен только в Android"));
  if(signal?.aborted)return Promise.reject(new Error("Подготовка модели остановлена"));
  // A timed-out caller must not attach to or cancel a different native owner.
  if(preparing)return Promise.reject(new Error("Предыдущая подготовка модели ещё завершается"));
  const operationId=newOperationId();
  const owner:ModelOwner={signal,operationId};
  preparing=owner;
  const work=prepareNativeModelOnce(signal,audioSessionId,operationId);
  void work.finally(()=>{if(preparing===owner)preparing=null;}).catch(()=>undefined);
  return work;
}
async function prepareNativeModelOnce(signal:AbortSignal|undefined,audioSessionId:number,operationId:string):Promise<string>{
  let cancellation:Promise<void>|undefined;
  const cancel=()=>{cancellation??=requestCancellation(()=>native.cancelPreparation({operationId}));};
  signal?.addEventListener("abort",cancel,{once:true});
  let value:unknown;
  try{
    if(signal?.aborted)throw new Error("Подготовка модели остановлена");
    value=await native.prepareModel({operationId,audioSessionId});
  }catch(error){throw nativeFermataError(error);}
  finally{
    signal?.removeEventListener("abort",cancel);
    if(cancellation)await cancellation;
  }
  if(signal?.aborted)throw new Error("Подготовка модели остановлена");
  const receipt=value as {modelDirectory?:unknown;operationId?:unknown}|null;
  const directory=receipt?.modelDirectory;
  if(receipt?.operationId!==operationId||typeof directory!=="string"||!directory.startsWith("/")||
     !directory.endsWith("/fermata-mnn-v1"))
    throw new Error("Не подготовлены локальные файлы MNN");
  return directory;
}

/** Run actual model inference with original atomic token IDs. The full
 * player remains unavailable until the musical decoder and synth exist. */
export async function generateNativeFermataTokens(header:Readonly<FermataHeader>,
    maxTokens=2048,diversity:"familiar"|"moderate"|"experimental"="moderate",
    signal?:AbortSignal,maxPerformance=false,previous:readonly string[]=[],audioSessionId=0,
    reusePreparedModel=false,compositionDeadline?:number,beforeInference?:()=>void,collectorOwnsRetry=false):Promise<readonly string[]> {
  const prefix=prepareFermataPrefix(header,previous,maxTokens);
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  if(generationOwner)throw new Error("Музыкальная модель ещё занята");
  const generation:ModelOwner={signal,operationId:null};
  generationOwner=generation;
  try{
  // An explicitly prepared native session already owns a verified model
  // directory. Avoid re-reading the full package and license evidence for
  // every composition/continuation. Android still independently checks the
  // prepared file identity and cancellation before every actual MNN call.
  // Standalone callers keep the full preparation path by default.
  if(compositionDeadline!==undefined)remainingFermataGenerationMs(compositionDeadline);
  if(!reusePreparedModel)await prepareNativeFermataModel(signal,audioSessionId);
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  if(compositionDeadline!==undefined)remainingFermataGenerationMs(compositionDeadline);
  const ids=await encodeNativeFermataHeader(header,prefix);
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  // The native call remains occupied until MNN returns; do not create a
  // second model in response to a JavaScript timeout.
  const sampling=diversity==="familiar"?0:diversity==="experimental"?2:1;
  const samplingStarted=performance.now();
  const samplingDeadline=fermataNativeSamplingDeadline(samplingStarted,compositionDeadline);
  // A real model can sample a note fragment instead of a first BAR.
  // JNI returns that short, rejected sample early. Try once with a fresh
  // operation only if the first attempt left room in the score deadline.
  // Never fabricate a BAR, trim the output or retry native failures.
  for(let attempt=0;attempt<2;attempt++){
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  let cancellation:Promise<void>|undefined;
  const operationId=newOperationId();
  generation.operationId=operationId;
  const cancel=()=>{cancellation??=requestCancellation(()=>native.cancelGeneration({operationId}));};
  signal?.addEventListener("abort",cancel,{once:true});
  let value:unknown;
  try{
    if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
    // Encoding is asynchronous; a queued Hold or resource revocation may
    // have won while the original vocabulary was being read.
    beforeInference?.();
    if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
    const timeoutMs=remainingFermataGenerationMs(samplingDeadline);
    value=await native.generateIds({tokenIds:[...ids],maxTokens,diversity:sampling,maxPerformance,operationId,audioSessionId,timeoutMs});
  }catch(error){
    if(!signal?.aborted&&performance.now()<samplingDeadline&&error&&typeof error==="object"&&
       (error as {code?:unknown}).code==="FERMATA_CANDIDATE_REJECTED")
      throw new FermataGeneratedCandidateRejected();
    throw nativeFermataError(error);
  }
  finally{
    signal?.removeEventListener("abort",cancel);
    // Keep the ownership guard until both native completion and cancellation
    // delivery finish. A late cancel must not stop a subsequent generation.
    if(cancellation)await cancellation;
  }
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  if(performance.now()>=samplingDeadline)throw new Error("Истекло время музыкальной генерации");
  // The original dictionary was already verified and used by the native
  // output guard. Take both representations from that same operation.
  const decoded=readNativeFermataGenerationReceipt(value,operationId,maxTokens);
  if(performance.now()>=samplingDeadline)throw new Error("Истекло время музыкальной генерации");
  if(signal?.aborted)throw new Error("Музыкальная генерация остановлена");
  const combined=Object.freeze([...prefix,...decoded]);
  // Validate the first result as well as continuations. In particular,
  // never turn a real but mid-note initial sample into an invented BAR.
  if(prefix.length===0&&decoded[0]!=="<BAR>"&&attempt===0&&!signal?.aborted){
    // Live collection already owns the one shared retry allowance for
    // rejected opening, grammar, short EOS and exhausted context. Do not
    // nest another full model load or grant a third/fourth candidate.
    if(collectorOwnsRetry)throw new FermataGeneratedCandidateRejected();
    // Model loading can itself exceed the legacy ten-second diagnostic cutoff.
    // For an explicit live composition, allow the one fresh retry only if
    // at least 30 seconds remain in the SAME native sampling budget.
    const now=performance.now();
    const mayRetry=compositionDeadline===undefined?now-samplingStarted<=10_000:
      samplingDeadline-now>=30_000;
    if(mayRetry)continue;
  }
  splitFermataAtomicBars(combined);
  return combined;
  }
  throw new Error("Fermata не вернула начало партитуры");
  }finally{if(generationOwner===generation)generationOwner=null;}
}

/** Explicit diagnostic-only native bridge. No playback, production activation,
 * or default velocity calibration. Caller owns the session deadline/abort. */
export async function collectNativeFermataDiagnosticSegment(
    header:Readonly<FermataHeader>,velocityCalibration:readonly number[],signal:AbortSignal,
    diversity:"familiar"|"moderate"|"experimental"="moderate",maxPerformance=false,
    audioSessionId=0):Promise<FermataDiagnosticCollection>{
  return collectFermataDiagnosticSegment(header,velocityCalibration,
    (previous,budget,abort)=>generateNativeFermataTokens(header,budget,diversity,abort,maxPerformance,previous,audioSessionId),signal);
}

/** Actual native file-rendering adapter. It is not installed as the
 * production engine until real model decoding and licensed assets exist. */
let synthOwner:symbol|null=null;
// Preserve only the exact old owner cleanup, never a global native reset.
// Set this only when the owner has explicitly ended its score.
let abandonedSynthCleanup:(()=>Promise<void>)|null=null;
export async function recoverNativeSonivoxRelease(signal?:AbortSignal,isCancelled?:()=>boolean):Promise<void>{
  const cancelled=()=>signal?.aborted===true||isCancelled?.()===true;
  const assertCurrent=()=>{if(cancelled())throw Error("Восстановление синтезатора остановлено");};
  assertCurrent();
  if(synthOwner===null)return;
  const cleanup=abandonedSynthCleanup;
  if(!cleanup)throw Error("Синтезатор ещё занят активной партитурой");
  // Stop abandons only the new Play's wait. The old owner must retain
  // its cleanup and may settle independently, never be unlocked by abort.
  let detach=()=>{};
  let poll:ReturnType<typeof setInterval>|undefined;
  const stopped=new Promise<never>((_,reject)=>{
    const abort=()=>reject(Error("Восстановление синтезатора остановлено"));
    signal?.addEventListener("abort",abort,{once:true});
    detach=()=>signal?.removeEventListener("abort",abort);
    if(isCancelled)poll=setInterval(()=>{if(cancelled())abort();},100);
    if(cancelled())abort();
  });
  try{
    await Promise.race([withNativeDeadline(()=>{
      assertCurrent();
      return cleanup();
    },8000),stopped]);
    assertCurrent();
    if(synthOwner!==null)throw Error("Не подтверждено освобождение синтезатора");
  }finally{
    detach();
    if(poll!==undefined)clearInterval(poll);
  }
}
// Keep the cold-render receipt and the normal read path under the same
// exact render ID, range and byte-length checks.
function decodeSonivoxPcmReceipt(response:unknown,requestedId:string,fromFrame:number,frameCount:number):Uint8Array{
  const receipt=response as {pcm?:unknown;renderId?:unknown;fromFrame?:unknown;frameCount?:unknown}|null;
  if(receipt?.renderId!==requestedId)throw new Error("Получена порция другой композиции");
  if(receipt.fromFrame!==fromFrame||receipt.frameCount!==frameCount)
    throw new Error("Получена неверная порция композиции");
  const encoded=receipt.pcm;
  if(typeof encoded!=="string"||encoded.length>Math.ceil(frameCount*4/3)*4)
    throw new Error("Некорректные данные синтезатора");
  const raw=atob(encoded);
  if(raw.length!==frameCount*4)throw new Error("Неполный PCM");
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}

export function createNativeSonivoxRenderer(currentSession:()=>number=()=>0,
    sessionPackage?:Readonly<FermataPackageStatus>):VerifiedMidiRenderer&{bindAudioSession(id:number,startRequestId:number):Promise<void>} {
  // The explicit Play session already inspected and admitted this installed
  // package. Keep only its parsed snapshot, never a global cache or a claim
  // of audible success. Android renderMidi still independently checks the
  // complete package and verified native library on every actual render.
  const admittedPackage=sessionPackage===undefined?undefined:parseFermataPackageStatus(sessionPackage);
  const owner=Symbol("Sonivox session");
  let total=0;
  let renderId:string|null=null;
  let firstPacket:Uint8Array|null=null;
  let operationId:string|null=null;
  // Positive native render evidence requires exact release even if its
  // promise settled normally. Retain through failed/malformed release.
  let confirmedRender=false;
  let pending:Promise<unknown>|null=null;
  let closing:Promise<void>|null=null;
  const track=<T>(work:Promise<T>):Promise<T>=>{
    const checked=work.catch(error=>{throw nativeFermataError(error);});
    pending=checked;
    void checked.finally(()=>{if(pending===checked)pending=null;}).catch(()=>undefined);
    return checked;
  };
  const renderer:VerifiedMidiRenderer&{bindAudioSession(id:number,startRequestId:number):Promise<void>}={
    ready:async()=>{
      const state=admittedPackage===undefined?await inspectFermataPackage():admittedPackage;
      return state?.packageComplete===true&&state.arm64Supported;
    },
    beginScore:async(score,frames)=>{
      if(synthOwner!==null||closing)throw new Error("Синтезатор занят другой партитурой");
      // Serialization is synchronous and can reject an invalid score.
      // Do not acquire a native owner until we have valid bytes to render.
      const encoded=consumePreparedFermataMidi(score);
      const requestedOperation=newOperationId();
      synthOwner=owner;
      operationId=requestedOperation;
      confirmedRender=false;
      total=0;
      renderId=null;
      firstPacket=null;
      const audioSessionId=currentSession();
      const response:unknown=await track(native.renderMidi({midi:encoded,frames,operationId:requestedOperation,audioSessionId}));
      if(closing||synthOwner!==owner||operationId!==requestedOperation)throw new Error("Синтезатор остановлен");
      const receipt=response as {frames?:unknown;renderId?:unknown;operationId?:unknown;firstPacket?:unknown}|null;
      if(receipt?.frames!==frames||receipt.operationId!==requestedOperation||typeof receipt.renderId!=="string"||
         !/^[a-f0-9-]{36}$/.test(receipt.renderId))
        throw new Error("Синтезатор не вернул полную композицию");
      confirmedRender=true;
      // An omitted optional packet retains the independent native read
      // path. A supplied malformed packet is never accepted or substituted.
      if(receipt.firstPacket!==undefined){
        if(audioSessionId!==0||frames<12000)throw new Error("Некорректная начальная порция PCM");
        firstPacket=decodeSonivoxPcmReceipt(receipt.firstPacket,receipt.renderId,0,12000);
      }
      renderId=receipt.renderId;
      total=frames;
    },
    bindAudioSession:async(id,startRequestId)=>{
      if(synthOwner!==owner||closing||pending||!renderId||!Number.isSafeInteger(id)||id<=0||
         !Number.isSafeInteger(startRequestId)||startRequestId<=0)
        throw new Error("Не подтверждён аудиосеанс партитуры");
      const requestedId=renderId;
      // Track the actual bridge promise immediately to reserve this bind.
      // Bound only the caller's wait; exact native release proof is still
      // required if the outstanding callback never settles.
      const binding=track(native.bindMidiPcm({renderId:requestedId,audioSessionId:id,startRequestId}));
      const receipt=await withNativeDeadline(()=>binding,5000) as
        {renderId?:unknown;audioSessionId?:unknown;startRequestId?:unknown;bound?:unknown}|null;
      if(closing||synthOwner!==owner||renderId!==requestedId)
        throw new Error("Синтезатор остановлен");
      if(receipt?.bound!==true||receipt.renderId!==requestedId||
         receipt.audioSessionId!==id||receipt.startRequestId!==startRequestId)
        throw new Error("Android не подтвердил подключение этой партитуры");
    },
    render:async({fromFrame,frameCount})=>{
      if(synthOwner!==owner||closing||pending||!renderId||total<1||!Number.isSafeInteger(fromFrame)||!Number.isSafeInteger(frameCount)||fromFrame<0||frameCount<1||fromFrame+frameCount>total)
        throw new Error("Некорректный диапазон готового PCM");
      const requestedId=renderId;
      const initial=firstPacket;
      firstPacket=null; // one use, never retained across reads or scores
      if(initial&&fromFrame===0&&frameCount===12000)return initial;
      const response=await track(native.readMidiPcm({fromFrame,frameCount,renderId:requestedId}));
      if(closing||synthOwner!==owner||renderId!==requestedId)throw new Error("Синтезатор остановлен");
      return decodeSonivoxPcmReceipt(response,requestedId,fromFrame,frameCount);
    },
    endScore:async()=>{
      total=0;
      renderId=null;
      firstPacket=null;
      if(synthOwner!==owner)return;
      if(closing)return closing;
      const request=operationId;
      if(!request)throw new Error("Не подтверждён сеанс синтеза");
      abandonedSynthCleanup=()=>synthOwner===owner&&operationId===request?renderer.endScore!():Promise.resolve();
      // A JS deadline does not cancel a native render. Keep exclusive ownership
      // until the real native release is confirmed, with exact proof if its prior callback is missing.
      const work=(async()=>{
        // Cancel even when native finished just before JS timed out.
        // Native cancellation is operation-scoped; the next score is untouched.
        await requestCancellation(()=>native.cancelMidiRender({operationId:request}));
        const inFlight=pending;
        // A lost bridge reply must not keep closing pending forever. First
        // allow ordinary settlement, then require native serial-worker proof
        // of completion and deletion for the exact old operation.
        let needsProof=false;
        if(inFlight){
          try{await withNativeDeadline(()=>inFlight.then(()=>undefined,()=>undefined),1000);}
          catch{needsProof=pending===inFlight;}
        }
        // A missing release callback must leave ownership intact but allow
        // an explicit retry. Native release is idempotent for this exact ID.
        const released=await withNativeDeadline(()=>native.releaseMidiPcm({operationId:request}),5000);
        if((confirmedRender||(needsProof&&pending===inFlight))&&
           (released as {releasedOperationId?:unknown}|null)?.releasedOperationId!==request)
          throw new Error("Не подтверждено освобождение синтезатора");
        if(synthOwner===owner&&operationId===request){
          if(pending===inFlight)pending=null;
          operationId=null;
          confirmedRender=false;
          synthOwner=null;
          abandonedSynthCleanup=null;
        }
      })();
      closing=work;
      try{await work;}finally{if(closing===work)closing=null;}
    },
  };
  return renderer;
}

export function explainFermataAvailability(status:FermataPackageStatus|null):string {
  if(!status)return "Fermata/MNN: модель и музыкальный движок не подключены";
  if(!status.manifestPresent)return "Fermata/MNN: веса модели и синтезатор не входят в APK";
  if(!status.packageComplete)return "Fermata/MNN: пакет музыкальной модели неполный";
  if(!status.arm64Supported)return "Fermata/MNN: нужен совместимый ARM64 Android";
  return "Fermata/MNN: файлы модели найдены, но генерация MIDI и звук ещё не подключены";
}

/** Inject only a genuine native capability check. Preserve all UNAVAILABLE
 * commands until Fermata-generated music is actually audible. */
export function installNativeFermataAdapter():void {
  if(Capacitor.getPlatform()!=="android")return;
  const unavailableForPackage=async():Promise<{ok:false;code:"UNAVAILABLE";message:string}>=>({
    ok:false,code:"UNAVAILABLE",
    message:explainFermataAvailability(await inspectFermataPackage()),
  });
  registerAdapters({engine:{
    ...unavailableAdapters.engine,
    checkAvailability:unavailableForPackage,
    startLiveSession:unavailableForPackage,
  }});
}
