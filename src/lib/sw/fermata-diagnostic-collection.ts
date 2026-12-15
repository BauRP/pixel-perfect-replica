/** Bounded continuation of one real Fermata context, for diagnostics only.
 * This uses the existing score gate and never invents BAR, EOS or notes.
 * The caller supplies a verified native/host source and an abort signal.
 */
import type { FermataHeader } from "./fermata-conditioning";
import { prepareFermataPrefix } from "./fermata-prefix";
import {remainingFermataGenerationMs} from "./fermata-generation-deadline";
import {createFermataContextReceipt,type FermataContextReceipt,type FermataCompatibleTimeline} from "./fermata-compatible-timeline";
import {createFermataTechniqueCoverage,fermataDrumSelectionProblems,missingFermataPlanParts} from "./fermata-plan-coverage";
import {FermataUnrenderableCompositionError} from "./fermata-complete-sequence";
import { prepareFermataDiagnosticSegment, type FermataSegmentResult } from "./fermata-score-segment";

export type FermataPrefixGenerator = (
  previous: readonly string[], maxNewTokens: number, signal: AbortSignal,
) => Promise<readonly string[]>;

export type FermataDiagnosticCollection = Readonly<{
  result: FermataSegmentResult;
  rawTokens: readonly string[];
  passes: number;
}>;

/** Each callback returns the FULL original prefix plus new tokens.
 * A short natural EOS is terminal; do not append, loop or restart it.
 * No special CONTINUE token or sliding-window semantics are assumed.
 */
export async function collectFermataDiagnosticSegment(
  header: Readonly<FermataHeader>, velocityCalibration: readonly number[],
  generate: FermataPrefixGenerator, signal: AbortSignal,
): Promise<FermataDiagnosticCollection> {
  // Reject invalid calibration before any expensive inference.
  if (!Array.isArray(velocityCalibration) || velocityCalibration.length !== 16 ||
      Array.from(velocityCalibration).some((v,i) => !Number.isSafeInteger(v) || v < 1 || v > 127 ||
        (i > 0 && v <= velocityCalibration[i-1]!))) {
    throw new Error("Fermata velocity calibration must contain 16 increasing MIDI values");
  }
  const calibration=Object.freeze([...velocityCalibration]);
  let raw:readonly string[]=Object.freeze([]);
  let result:FermataSegmentResult={status:"needs-more",reason:"No real output yet",remainingContext:4096-header.tokens.length};
  let passes=0;
  while(passes<4){
    if(signal.aborted)throw new Error("Fermata generation cancelled");
    const budget=Math.min(1024,4096-header.tokens.length-raw.length);
    if(budget<1)break;
    const previous=prepareFermataPrefix(header,raw,budget);
    const next=await generate(previous,budget,signal);
    if(signal.aborted)throw new Error("Fermata generation cancelled");
    passes++;
    if(!Array.isArray(next)||next.length<=previous.length||next.length>previous.length+budget||
       previous.some((token,index)=>next[index]!==token)) {
      throw new Error("Fermata extension changed its original prefix or exceeded its budget");
    }
    raw=Object.freeze([...next]);
    result=prepareFermataDiagnosticSegment(raw,header,calibration);
    if(result.status!=="needs-more")return Object.freeze({result,rawTokens:raw,passes});
  }
  // Bounded exhaustion is not EOS, and partial output is never a score.
  return Object.freeze({result:Object.freeze({status:"rejected" as const,
    reason:"Fermata diagnostic continuation budget exhausted",remainingContext:4096-header.tokens.length-raw.length}),
    rawTokens:raw,passes});
}

/** Retain the entire original context until natural EOS for sequence decoders.
 * A usable intermediate BAR is not a complete composition. Request the
 * available context first; only extend a genuinely open, growing prefix.
 * The caller owns the single overall deadline and cancellation. */
/** Typed native proof that the actual model candidate failed musical grammar.
 * Never construct from arbitrary error text or malformed bridge receipts. */
export class FermataGeneratedCandidateRejected extends Error{
  constructor(){super("Fermata создала недопустимую последовательность нот");this.name="FermataGeneratedCandidateRejected";}
}
class FermataContextExhaustedError extends Error{
  constructor(){super("Fermata complete context ended without natural EOS: original window exhausted");this.name="FermataContextExhaustedError";}
}
function assertCollectionActive(signal:AbortSignal,deadline?:number):void{
  if(signal.aborted)throw Error("Fermata generation cancelled");
  if(deadline!==undefined)remainingFermataGenerationMs(deadline);
}
async function collectCompleteReceipt(
  header:Readonly<FermataHeader>,generate:FermataPrefixGenerator,signal:AbortSignal,deadline?:number,
):Promise<FermataContextReceipt>{
  let raw:readonly string[]=Object.freeze([]);
  for(let pass=0;pass<4;pass++){
    assertCollectionActive(signal,deadline);
    const budget=4096-header.tokens.length-raw.length;
    if(budget<1)break;
    const previous=prepareFermataPrefix(header,raw,budget);
    assertCollectionActive(signal,deadline);
    const next=await generate(previous,budget,signal);
    assertCollectionActive(signal,deadline);
    if(!Array.isArray(next)||next.length<=previous.length||next.length>previous.length+budget||
       previous.some((token,index)=>next[index]!==token))
      throw Error("Fermata extension changed its original prefix or exceeded its budget");
    // Validate and snapshot once. The exact same immutable receipt can
    // then be consumed by the complete sequence decoder.
    const receipt=createFermataContextReceipt(next,header);
    assertCollectionActive(signal,deadline);
    raw=receipt.raw;
    if(receipt.timeline.ended)return receipt;
    // A genuinely full, validated context can never grow further. It is
    // a rejected candidate, not EOS or a transport/programming failure.
    if(header.tokens.length+raw.length===4096)throw new FermataContextExhaustedError();
  }
  // A callback that repeatedly returns short prefixes is not evidence
  // of exhaustion of the model window; don't retry that failure.
  throw Error("Fermata complete context ended without natural EOS");
}
export async function collectFermataCompleteContext(
  header:Readonly<FermataHeader>,generate:FermataPrefixGenerator,signal:AbortSignal,
):Promise<readonly string[]>{
  return (await collectCompleteReceipt(header,generate,signal)).raw;
}

/** Acquire and admit one complete original composition within the existing
 * deadline. A valid but short, incomplete-plan or unrenderable composition
 * or a validated context that filled the entire window without EOS may
 * trigger ONE independent fresh inference. The live session has a shared
 * monotonic deadline; slow but valid rejected output can be retried if at
 * least 30 seconds remain. Standalone diagnostics retain their 20s cutoff.
 * Never repair, repeat or extend a rejected composition.
 * Only the typed native generated-candidate grammar rejection may share
 * the existing one-candidate retry. Other grammar, native, programming,
 * cancellation and complexity errors are deliberately not retried. Return the admitted decoded value, not a second
 * projection of the same candidate. */
export async function collectFermataPlayableResult<T>(
  header:Readonly<FermataHeader>,generate:FermataPrefixGenerator,signal:AbortSignal,
  requireAllPlanned:boolean,admit:(raw:readonly string[],timeline:FermataCompatibleTimeline,receipt:FermataContextReceipt)=>Promise<T>,
  deadline?:number,
):Promise<T>{
  const started=performance.now();
  const canRetry=(attempt:number)=>{
    assertCollectionActive(signal,deadline);
    if(attempt!==0)return false;
    // The old diagnostic cutoff is inappropriate on a slower ARM64 phone:
    // do not throw away a still-usable live composition budget.
    return deadline===undefined?performance.now()-started<=20_000:
      remainingFermataGenerationMs(deadline)>=30_000;
  };
  for(let attempt=0;attempt<2;attempt++){
    let receipt:Awaited<ReturnType<typeof collectCompleteReceipt>>;
    try{
      receipt=await collectCompleteReceipt(header,generate,signal,deadline);
    }catch(error){
      if(!(error instanceof FermataContextExhaustedError)&&
         !(deadline!==undefined&&error instanceof FermataGeneratedCandidateRejected))throw error;
      if(!canRetry(attempt))throw error;
      continue;
    }
    assertCollectionActive(signal,deadline);
    const {raw,timeline}=receipt;
    if(!timeline.ended||timeline.unfinishedTokens.length)
      throw Error("Fermata complete score lacks original EOS");
    const durationUs=Math.round(timeline.durationTicks*60_000_000/(24*timeline.tempoBpm));
    const missing=requireAllPlanned||header.requiredPrograms?.length
      ?missingFermataPlanParts(header,timeline.notes,requireAllPlanned):[];
    const drumKeys=new Set<number>();
    if(header.drumFamilies?.length||header.excludedDrumKeys?.length){
      // Avoid two temporary arrays of the full original note sequence.
      for(const note of timeline.notes)if(note.channel===9)drumKeys.add(note.pitch);
    }
    const drumProblems=fermataDrumSelectionProblems(header,drumKeys);
    const techniqueCoverage=createFermataTechniqueCoverage(header);
    if(header.techniques?.length)for(const note of timeline.notes)techniqueCoverage.observe(note);
    const missingTechniques=techniqueCoverage.missing();
    let rejection:Error;
    // A structurally valid EOS with only rests is a rejected musical
    // candidate, not a broken decoder. It can use the same ONE bounded
    // independent retry as a short score. Never admit or pad silence.
    if(!timeline.notes.length)rejection=Error("Fermata complete score has no valid closed notes");
    else if(durationUs<60_000_000)rejection=Error("Fermata complete score is shorter than 60 seconds");
    else if(missing.length)rejection=Error("Fermata omitted explicitly selected instruments: "+missing.join(", "));
    else if(drumProblems.length)rejection=Error("Fermata did not generate the selected percussion: "+drumProblems.join(", "));
    else if(missingTechniques.length)rejection=Error("Fermata did not generate the selected technique: "+missingTechniques.join(", "));
    else{
      try{
        assertCollectionActive(signal,deadline);
        const value=await admit(raw,timeline,receipt);
        assertCollectionActive(signal,deadline);
        return value;
      }catch(error){
        if(!(error instanceof FermataUnrenderableCompositionError))throw error;
        rejection=error;
      }
    }
    if(!canRetry(attempt))throw rejection;
    // The next collector starts with an empty original prefix.
  }
  throw Error("Fermata did not return a playable original composition");
}

/** Existing raw-context diagnostic contract. */
export async function collectFermataPlayableContext(
  header:Readonly<FermataHeader>,generate:FermataPrefixGenerator,signal:AbortSignal,
  requireAllPlanned=false,
):Promise<readonly string[]>{
  return collectFermataPlayableResult(header,generate,signal,requireAllPlanned,async raw=>raw);
}
