/** Local developer importer; no network or production approval.
 * bun scripts/fermata-velocity-pairs.ts original-vocab.json pairs.json report.json
 * pairs.json: [{receipt,midi,receiptSha256,midiSha256,sourceUrl}]
 * receipt: {header: FermataHeader|string[],tokens?:string[],ids?:number[]} (at least one body representation)
 * Optional --coverage emits a separate, non-admissible partial report.
 * --rounded-coverage explores nearest-tick MIDI exports (e.g. 220 PPQN),
 * never an original calibration candidate.
 * Independently establish the origin of each pair before relying on it.
 */
import {readFileSync,statSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {resolve,dirname} from "node:path";
import {decodeFermataCompatibleTimeline} from "../src/lib/sw/fermata-compatible-timeline";
import {readFermataReferenceMidi,recoverFermataReferenceCalibration,collectFermataReferenceCoverage} from "./fermata-reference-midi";
import {normalizeFermataReferenceReceipt,createFermataReferenceIdentitySet} from "./fermata-reference-receipt";
const [vocabFile,pairFile,output,...extra]=process.argv.slice(2);
const roundedCoverage=extra.length===1&&extra[0]==="--rounded-coverage";
const coverageOnly=roundedCoverage||(extra.length===1&&extra[0]==="--coverage");
if(!vocabFile||!pairFile||!output||(extra.length&&!coverageOnly))throw Error("Usage: fermata-velocity-pairs.ts original-vocab.json pairs.json report.json [--coverage|--rounded-coverage]");
const read=(path:string,max:number)=>{
  const s=statSync(path);
  if(!s.isFile()||s.size<1||s.size>max)throw Error("Invalid reference file size");
  const data=readFileSync(path);
  if(data.length!==s.size)throw Error("Reference file changed");
  return data;
};
const sha=(data:Uint8Array)=>createHash("sha256").update(data).digest("hex");
const vocabBytes=read(vocabFile,4*1024*1024);
if(sha(vocabBytes)!=="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224")throw Error("Original vocabulary hash mismatch");
const doc=JSON.parse(vocabBytes.toString("utf8"));
const vocab=doc.model?.vocab??doc.vocab??doc;
if(Object.keys(vocab).length!==9507)throw Error("Invalid vocabulary size");
const index=JSON.parse(read(pairFile,256*1024).toString("utf8"));
if(!Array.isArray(index)||index.length<1||index.length>64)throw Error("Invalid reference pair inventory");
const receipts:unknown[]=[],seen=new Set<string>();
const registerIdentity=createFermataReferenceIdentitySet();
const pairs=index.map(item=>{
  if(!item||typeof item.receipt!=="string"||typeof item.midi!=="string"||
     typeof item.sourceUrl!=="string"||!item.sourceUrl.startsWith("https://"))throw Error("Missing reference provenance");
  const r=read(resolve(dirname(pairFile),item.receipt),1024*1024);
  const m=read(resolve(dirname(pairFile),item.midi),4*1024*1024);
  const receiptSha256=sha(r),midiSha256=sha(m);
  if(receiptSha256!==item.receiptSha256||midiSha256!==item.midiSha256||seen.has(receiptSha256))
    throw Error("Reference digest mismatch or duplicate receipt");
  seen.add(receiptSha256);
  const value=normalizeFermataReferenceReceipt(JSON.parse(r.toString("utf8")),vocab);
  const timeline=decodeFermataCompatibleTimeline(value.tokens,value.header);
  const midi=readFermataReferenceMidi(m,roundedCoverage?"rounded-grid-coverage":"exact");
  registerIdentity(value,midiSha256);
  receipts.push({sourceUrl:item.sourceUrl,receiptSha256,midiSha256,noteCount:midi.notes.length,idSource:value.idSource,
    ...(roundedCoverage?{timing:midi.timing,midiDivision:midi.division}:{})});
  return {timeline,midi};
});
const common={model:"haster/Fermata-0.2B-v1",revision:"18b647098f579ee41db67c0ad4c7f7f39ce0eac1",
  originalVocabularySha256:sha(vocabBytes),receipts,provenanceVerified:false,productionApproved:false};
const report=coverageOnly?
  {...common,scope:roundedCoverage?"paired-midi-rounded-grid-coverage-only":"paired-midi-coverage-only",...collectFermataReferenceCoverage(pairs)}:
  {...common,scope:"paired-midi-arithmetic-candidate",values:recoverFermataReferenceCalibration(pairs)};
writeFileSync(output,JSON.stringify(report,null,2)+"\n",{flag:"wx"});
