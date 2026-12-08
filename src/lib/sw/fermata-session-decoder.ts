/** Concrete independent original-format decoder for the session contract.
 * It is explicitly diagnostic until calibration and license admission are
 * established. No default velocity table, no fake notes or implicit EOS.
 */
import type {OriginalFermataDecoder} from "./fermata-session";
import type {FermataHeader} from "./fermata-conditioning";
import {prepareFermataDiagnosticSegment} from "./fermata-score-segment";
import {prepareFermataCompleteSequence,prepareFermataCompleteScores,prepareFermataCompleteScoresFromReceipt} from "./fermata-complete-sequence";
import {freezeFermataVelocityCalibration} from "./fermata-score-integrity";
import type {Result} from "./engine";

function createOriginalFormatDecoder(calibration:readonly number[]){
  const frozen=freezeFermataVelocityCalibration(calibration);
  const prepare=(tokens:readonly string[],header:Readonly<FermataHeader>)=>
    prepareFermataDiagnosticSegment(tokens,header,frozen);
  const prepareSequence=(tokens:readonly string[],header:Readonly<FermataHeader>)=>prepareFermataCompleteSequence(tokens,header,frozen);
  const decoder:OriginalFermataDecoder={
    velocityCalibration:frozen,
    async decodeValidatedContext(receipt,budget){
      const sequence=prepareFermataCompleteScoresFromReceipt(receipt,frozen,budget);
      return Object.freeze(sequence.parts.map(part=>part.score));
    },
    async decodeSequence(tokens,header,_structure,_notes,budget){
      const sequence=prepareFermataCompleteScores(tokens,header,frozen,budget);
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

/** Developer-only; never promotes a diagnostic decoder. */
export function createCompatibleFermataSessionDecoder(calibration:readonly number[]){
  return Object.freeze({...createOriginalFormatDecoder(calibration),diagnosticOnly:true as const});
}

/** Future explicit admission entry: requires an independently approved table
 * and actual reviewed packaged codec. No automatic registration or playback.
 * Keep the host diagnostic implementation independent of the Android bridge. */
export async function authorizeReviewedCompatibleFermataDecoder(approvedCalibration:readonly number[]):Promise<Result<OriginalFermataDecoder>>{
  try{
    const calibration=freezeFermataVelocityCalibration(approvedCalibration);
    const {inspectFermataPackage,matchesReviewedFermataDecoder}=await import("./fermata-native");
    const pack=await inspectFermataPackage();
    if(!matchesReviewedFermataDecoder(pack,calibration))
      return {ok:false,code:"UNAVAILABLE",message:"Не подтверждены оригинальный декодер и независимая калибровка Fermata"};
    return {ok:true,value:createOriginalFormatDecoder(calibration)};
  }catch(error){
    return {ok:false,code:"UNAVAILABLE",message:error instanceof Error?error.message:"Нет подтверждённого декодера Fermata"};
  }
}
