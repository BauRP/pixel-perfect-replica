/** Generic build-host original Fermata receipt -> exact MIDI -> real Sonivox PCM.
 * Usage: bun scripts/fermata-render-original.ts vocab.json receipt.json velocity.json sonivox-executable new-output-directory
 * velocity.json is an EXPLICIT 16-element array, not a default or a review.
 * The caller supplies an already generated original context and the existing
 * pinned-source host Sonivox executable; nothing is downloaded or activated.
 */
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {existsSync,lstatSync,statSync,readFileSync,writeFileSync,mkdtempSync,renameSync,rmSync,openSync,readSync,writeSync,closeSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {prepareOriginalFermataHostBatch} from "./fermata-original-batch";
const [vocabPath,receiptPath,velocityPath,synthPath,outputPath,...extra]=process.argv.slice(2);
if(!vocabPath||!receiptPath||!velocityPath||!synthPath||!outputPath||extra.length)
  throw Error("Expected pinned vocabulary, complete original receipt, explicit velocity array, Sonivox host executable and new output directory");
const sha=(data:Uint8Array)=>createHash("sha256").update(data).digest("hex");
function readBounded(path:string,max:number){
  const s=lstatSync(path);
  if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>max)throw Error("Invalid original input size or type");
  const bytes=readFileSync(path);
  if(bytes.length!==s.size)throw Error("Original input changed while reading");
  return bytes;
}
const vocabBytes=readBounded(vocabPath,4*1024*1024);
const vocabularySha256=sha(vocabBytes);
if(vocabularySha256!=="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224")
  throw Error("Original vocabulary hash mismatch");
const doc=JSON.parse(vocabBytes.toString("utf8"));
const vocab=doc.model?.vocab??doc.vocab??doc;
if(Object.keys(vocab).length!==9507||new Set(Object.values(vocab)).size!==9507)
  throw Error("Invalid original vocabulary");
const raw=readBounded(receiptPath,1024*1024);
const velocity=readBounded(velocityPath,4096);
const batch=prepareOriginalFermataHostBatch(JSON.parse(raw.toString("utf8")),vocab,JSON.parse(velocity.toString("utf8")));
const executable=resolve(synthPath);
if(!statSync(executable).isFile())throw Error("Missing existing Sonivox host executable");
const output=resolve(outputPath);
if(existsSync(output)||(()=>{try{return lstatSync(output).isSymbolicLink();}catch{return false;}})())
  throw Error("Output must be a new directory");
const staging=mkdtempSync(join(dirname(output),".fermata-original-"));
let published=false;
try{
  const hash=createHash("sha256");
  const parts=[];
  let totalFrames=0;
  const pcmPath=join(staging,"composition.pcm");
  const sink=openSync(pcmPath,"wx");
  try{
    for(const [i,part] of batch.sequence.parts.entries()){
      const name="part-"+String(i+1).padStart(2,"0");
      const midi=join(staging,name+".mid"),pcm=join(staging,name+".pcm");
      const frames=Math.round(part.score.durationUs*48000/1_000_000);
      writeFileSync(midi,part.midi,{flag:"wx"});
      const rendered=spawnSync(executable,[midi,pcm,String(frames)],{encoding:"utf8",timeout:180_000,maxBuffer:1024*1024});
      if(rendered.error||rendered.status!==0||!rendered.stdout.includes("SONIVOX_HOST_REAL_PCM "+frames+" frames"))
        throw Error("Sonivox did not complete "+name+": "+(rendered.error?.message??rendered.stderr));
      if(!lstatSync(pcm).isFile()||statSync(pcm).size!==frames*4)throw Error("Incorrect real PCM size");
      const partHash=createHash("sha256"),source=openSync(pcm,"r"),buffer=Buffer.alloc(256*1024);
      let bytes=0;
      try{
        for(;;){
          const n=readSync(source,buffer,0,buffer.length,null);
          if(!n)break;
          bytes+=n;
          if(bytes>frames*4)throw Error("PCM exceeded original duration");
          const chunk=buffer.subarray(0,n);
          hash.update(chunk);partHash.update(chunk);
          let written=0;
          while(written<n){
            const count=writeSync(sink,chunk,written,n-written,null);
            if(count<1)throw Error("PCM output write stalled");
            written+=count;
          }
        }
      }finally{closeSync(source);}
      if(bytes!==frames*4)throw Error("PCM ended before original duration");
      rmSync(pcm);
      totalFrames+=frames;
      parts.push({name:name+".mid",frames,notes:part.score.notes.length,
        fromTick:part.fromTick,throughTick:part.throughTick,fromToken:part.fromToken,throughToken:part.throughToken,
        midiSha256:sha(part.midi),pcmSha256:partHash.digest("hex")});
    }
  }finally{closeSync(sink);}
  if(statSync(pcmPath).size!==totalFrames*4)throw Error("Incomplete continuous PCM");
  const report={schemaVersion:1,model:"haster/Fermata-0.2B-v1",revision:"18b647098f579ee41db67c0ad4c7f7f39ce0eac1",
    scope:"host-original-receipt-sonivox-diagnostic",vocabularySha256,receiptSha256:sha(raw),velocityInputSha256:sha(velocity),
    calibration:batch.calibration,calibrationReviewed:false,sourceProvenanceVerified:false,productionApproved:false,androidInferenceVerified:false,
    frames:totalFrames,sampleRate:48000,channels:2,format:"s16le",notes:batch.sequence.noteCount,
    durationTicks:batch.sequence.durationTicks,pcmSha256:hash.digest("hex"),parts};
  writeFileSync(join(staging,"render-receipt.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
  if(existsSync(output))throw Error("Output appeared during rendering");
  renameSync(staging,output);published=true;
  console.log("FERMATA_ORIGINAL_HOST_PCM",JSON.stringify(report));
}finally{if(!published)rmSync(staging,{recursive:true,force:true});}
