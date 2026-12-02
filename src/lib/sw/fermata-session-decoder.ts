/** Concrete independent original-format decoder for the session contract.
 * It is explicitly diagnostic until calibration and license admission are
 * established. No default velocity table, no fake notes or implicit EOS.
 */
import type {OriginalFermataDecoder} from "./fermata-session";
import type {FermataHeader} from "./fermata-conditioning";
import {prepareFermataDiagnosticSegment} from "./fermata-score-segment";
import {prepareFermataCompleteSequence} from "./fermata-complete-sequence";

export function createCompatibleFermataSessionDecoder(calibration:readonly number[]){
  if(!Array.isArray(calibration)||calibration.length!==16||
    Array.from(calibration).some((v,i)=>!Number.isSafeInteger(v)||v<1||v>127||(i>0&&v<=calibration[i-1]!)))
    throw Error("Fermata velocity calibration must contain 16 increasing MIDI values");
  const frozen=Object.freeze([...calibration]);
  const prepare=(tokens:readonly string[],header:Readonly<FermataHeader>)=>
    prepareFermataDiagnosticSegment(tokens,header,frozen);
  const prepareSequence=(tokens:readonly string[],header:Readonly<FermataHeader>)=>prepareFermataCompleteSequence(tokens,header,frozen);
  const decoder:OriginalFermataDecoder={
    diagnosticOnly:true,
    async decodeSequence(tokens,header){
      const sequence=prepareSequence(tokens,header);
      return Object.freeze(sequence.parts.map(part=>part.score));
    },
    async decode(tokens,header){
      // Re-parse raw tokens; caller-provided partial structures are not proof.
      const result=prepare(tokens,header);
      if(result.status!=="ready")throw Error(result.reason);
      // The legacy session contract returns only one score, no continuation
      // receipt. Do not silently lose the untouched suffix at a BAR cut.
      if(result.boundary!=="eos"||result.remainingTokens.length)
        throw Error("Incomplete Fermata composition requires a retained continuation receipt");
      return result.score;
    },
  };
  return Object.freeze({...decoder,prepare,prepareSequence});
}
