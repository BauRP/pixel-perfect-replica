/** Exact embedded reference report review. Does not establish provenance or
 * grant a license: an independent reviewer must do that before distribution. */
import {createHash} from "node:crypto";
const sha=/^[a-f0-9]{64}$/;
const fail=message=>{throw Error("Fermata velocity review: "+message);};
const projectScope="project-compatible-velocity-v1";
const projectValues=Object.freeze([4,12,20,28,36,44,52,60,68,76,84,92,100,108,116,124]);
export function reviewedDecoderStatus(manifest){
  const raw=manifest?.velocityCalibration?.reportJson;
  return typeof raw==="string"&&JSON.parse(raw)?.scope===projectScope?"verified-compatible-v1":"verified-original";
}
export function requireReviewedVelocityCalibration(manifest){
  const r=manifest?.velocityCalibration;
  if(!r||r.schemaVersion!==1||typeof r.reviewedBy!=="string"||!r.reviewedBy.trim()||
     typeof r.reviewedAt!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(r.reviewedAt)||
     typeof r.reviewedReportSha256!=="string"||!sha.test(r.reviewedReportSha256)||
     typeof r.reportJson!=="string")fail("independent review required");
  const bytes=Buffer.from(r.reportJson,"utf8");
  if(!bytes.length||bytes.length>65536||createHash("sha256").update(bytes).digest("hex")!==r.reviewedReportSha256)
    fail("report digest differs from review");
  const doc=JSON.parse(r.reportJson);
  if(!doc||doc.model!=="haster/Fermata-0.2B-v1"||
     doc.revision!=="18b647098f579ee41db67c0ad4c7f7f39ce0eac1"||
     doc.originalVocabularySha256!=="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224"||
     !["paired-midi-arithmetic-candidate",projectScope].includes(doc.scope)||doc.provenanceVerified!==false||doc.productionApproved!==false)
    fail("report does not identify original evidence");
  if(!Array.isArray(doc.values)||doc.values.length!==16||doc.values.some((v,i)=>
      !Number.isSafeInteger(v)||v<1||v>127||(i>0&&v<=doc.values[i-1])))fail("invalid velocity values");
  if(doc.scope===projectScope){
    if(doc.profile!=="soundworld-linear-midpoints-v1"||doc.userAuthorizationDate!=="2026-12-11"||
       doc.originalCalibration!==false||Object.hasOwn(doc,"receipts")||
       !projectValues.every((v,i)=>doc.values[i]===v))fail("invalid SoundWorld compatible velocity profile");
    return Object.freeze([...doc.values]);
  }
  if(!Array.isArray(doc.receipts)||!doc.receipts.length||doc.receipts.length>64)fail("missing paired evidence");
  const seen=new Set(),seenMidi=new Set();
  for(const item of doc.receipts){
    if(!item||typeof item.sourceUrl!=="string"||!item.sourceUrl.startsWith("https://")||
       typeof item.receiptSha256!=="string"||!sha.test(item.receiptSha256)||
       typeof item.midiSha256!=="string"||!sha.test(item.midiSha256)||seen.has(item.receiptSha256)||seenMidi.has(item.midiSha256)||
       !Number.isSafeInteger(item.noteCount)||item.noteCount<1||item.noteCount>50000)fail("invalid paired evidence receipt");
    seen.add(item.receiptSha256);seenMidi.add(item.midiSha256);
  }
  return Object.freeze([...doc.values]);
}
