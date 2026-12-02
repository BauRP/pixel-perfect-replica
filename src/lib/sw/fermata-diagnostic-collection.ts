/** Bounded continuation of one real Fermata context, for diagnostics only.
 * This uses the existing score gate and never invents BAR, EOS or notes.
 * The caller supplies a verified native/host source and an abort signal.
 */
import type { FermataHeader } from "./fermata-conditioning";
import { prepareFermataPrefix } from "./fermata-prefix";
import { decodeFermataAtomicNotes } from "./fermata-atomic-notes";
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
export async function collectFermataCompleteContext(
  header:Readonly<FermataHeader>,generate:FermataPrefixGenerator,signal:AbortSignal,
):Promise<readonly string[]>{
  let raw:readonly string[]=Object.freeze([]);
  for(let pass=0;pass<4;pass++){
    if(signal.aborted)throw Error("Fermata generation cancelled");
    const budget=4096-header.tokens.length-raw.length;
    if(budget<1)break;
    const previous=prepareFermataPrefix(header,raw,budget);
    const next=await generate(previous,budget,signal);
    if(signal.aborted)throw Error("Fermata generation cancelled");
    if(!Array.isArray(next)||next.length<=previous.length||next.length>previous.length+budget||
       previous.some((token,index)=>next[index]!==token))
      throw Error("Fermata extension changed its original prefix or exceeded its budget");
    raw=Object.freeze([...next]);
    const parsed=decodeFermataAtomicNotes(raw);
    if(parsed.ended)return raw;
  }
  throw Error("Fermata complete context ended without natural EOS");
}
