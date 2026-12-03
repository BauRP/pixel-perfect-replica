/** Developer-only generic original-context handoff. No production approval. */
import {createFermataContextReceipt} from "../src/lib/sw/fermata-compatible-timeline";
import {prepareFermataCompleteSequenceFromReceipt} from "../src/lib/sw/fermata-complete-sequence";
import {freezeFermataVelocityCalibration,verifyFermataDecodedParts} from "../src/lib/sw/fermata-score-integrity";
import {missingFermataPlanParts} from "../src/lib/sw/fermata-plan-coverage";
import {normalizeFermataReferenceReceipt} from "./fermata-reference-receipt";

export function prepareOriginalFermataHostBatch(
  raw:unknown,vocab:Readonly<Record<string,number>>,velocity:unknown,
){
  const calibration=freezeFermataVelocityCalibration(velocity);
  const original=normalizeFermataReferenceReceipt(raw,vocab);
  const receipt=createFermataContextReceipt(original.tokens,original.header);
  const sequence=prepareFermataCompleteSequenceFromReceipt(receipt,calibration);
  verifyFermataDecodedParts(receipt.timeline,sequence.parts.map(part=>part.score),calibration);
  const missing=missingFermataPlanParts(original.header,sequence.parts.flatMap(p=>p.score.notes));
  if(missing.length)throw Error("Original composition omitted planned parts: "+missing.join(", "));
  return Object.freeze({original,sequence,calibration,productionApproved:false as const});
}
