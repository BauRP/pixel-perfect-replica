/** Local developer importer; no network or production approval.
 * bun scripts/fermata-velocity-pairs.ts original-vocab.json pairs.json report.json
 * pairs.json: [{receipt,midi,receiptSha256,midiSha256,sourceUrl}]
 * receipt: {header: FermataHeader,tokens:string[],ids:number[]}
 * Independently establish the origin of each pair before relying on it.
 */
import {readFileSync,statSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {resolve,dirname} from "node:path";
import {decodeFermataCompatibleTimeline} from "../src/lib/sw/fermata-compatible-timeline";
import {readFermataReferenceMidi,recoverFermataReferenceCalibration} from "./fermata-reference-midi";
const [vocabFile,pairFile,output,...extra]=process.argv.slice(2);
if(!vocabFile||!pairFile||!output||extra.length)throw Error("Usage: fermata-velocity-pairs.ts original-vocab.json pairs.json report.json");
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
const pairs=index.map(item=>{
  if(!item||typeof item.receipt!=="string"||typeof item.midi!=="string"||
     typeof item.sourceUrl!=="string"||!item.sourceUrl.startsWith("https://"))throw Error("Missing reference provenance");
  const r=read(resolve(dirname(pairFile),item.receipt),1024*1024);
  const m=read(resolve(dirname(pairFile),item.midi),4*1024*1024);
  const receiptSha256=sha(r),midiSha256=sha(m);
  if(receiptSha256!==item.receiptSha256||midiSha256!==item.midiSha256||seen.has(receiptSha256))
    throw Error("Reference digest mismatch or duplicate receipt");
  seen.add(receiptSha256);
  const value=JSON.parse(r.toString("utf8"));
  if(!Array.isArray(value.header?.tokens)||!Array.isArray(value.tokens)||!Array.isArray(value.ids)||
     value.tokens.length!==value.ids.length||value.tokens.some((t:unknown,i:number)=>
       typeof t!=="string"||!Object.hasOwn(vocab,t)||vocab[t]!==value.ids[i])||
     value.header.tokens.some((t:unknown)=>typeof t!=="string"||!Object.hasOwn(vocab,t)))
    throw Error("Reference token IDs differ from original vocabulary");
  const timeline=decodeFermataCompatibleTimeline(value.tokens,value.header);
  const midi=readFermataReferenceMidi(m);
  receipts.push({sourceUrl:item.sourceUrl,receiptSha256,midiSha256,noteCount:midi.notes.length});
  return {timeline,midi};
});
const values=recoverFermataReferenceCalibration(pairs);
writeFileSync(output,JSON.stringify({model:"haster/Fermata-0.2B-v1",revision:"18b647098f579ee41db67c0ad4c7f7f39ce0eac1",
  scope:"paired-midi-arithmetic-candidate",originalVocabularySha256:sha(vocabBytes),values,receipts,provenanceVerified:false,productionApproved:false},null,2)+"\n",{flag:"wx"});
