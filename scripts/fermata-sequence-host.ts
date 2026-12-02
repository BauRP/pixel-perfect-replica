/** Developer-only bridge: preserve full real output and emit every accepted
 * part for the existing Sonivox renderer. No production approval or new notes. */
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {prepareFermataCompleteSequence} from "../src/lib/sw/fermata-complete-sequence";

const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error("Usage: fermata-sequence-host.ts receipt.json output-directory");
const data=JSON.parse(readFileSync(input,"utf8"));
if(!Array.isArray(data.sequenceEvidence)||data.sequenceEvidence.length!==2)
  throw Error("Expected two original sequence probes");
mkdirSync(output,{recursive:false});
const probes=[{name:"sequence-4-4-60",tempo:60,meter:4},{name:"sequence-3-4-45",tempo:45,meter:3}] as const;
const receipts:unknown[]=[];
for(const [index,probe] of probes.entries()){
  const raw=data.sequenceEvidence[index];
  const header=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:probe.tempo,
    numerator:probe.meter,denominator:4,keySignature:0,mode:"major",programs:[0],drums:false});
  if(!header.ok)throw Error(header.reason);
  if(raw?.case!==probe.name||JSON.stringify(raw.header)!==JSON.stringify(header.value.tokens))
    throw Error("Original sequence probe header mismatch");
  let seq:ReturnType<typeof prepareFermataCompleteSequence>;
  try{
    if(raw.status!=="raw-output"||!Array.isArray(raw.tokens)||!Array.isArray(raw.ids)||
       raw.tokens.length!==raw.ids.length||raw.ids.some((id:unknown)=>typeof id!=="number"||!Number.isSafeInteger(id)||id<0||id>=9507))
      throw Error("No valid original model receipt");
    seq=prepareFermataCompleteSequence(raw.tokens,header.value,Array.from({length:16},(_,i)=>4+8*i));
    if(seq.parts.length<2)throw Error("Original complete score does not require multiple parts");
  }catch(e){
    const receipt={case:probe.name,status:"rejected",reason:e instanceof Error?e.message:String(e),productionApproved:false};
    receipts.push(receipt);console.log("FERMATA_SEQUENCE_RECEIPT",JSON.stringify(receipt));continue;
  }
  // All parts were validated before any file is emitted. Preserve order,
  // source token ranges and original timing for independent reconstruction.
  const parts=seq.parts.map((part,i)=>{
    const name=probe.name+"-"+String(i+1).padStart(2,"0")+".mid";
    const frames=Math.round(part.score.durationUs*48000/1000000);
    return {name,frames,durationUs:part.score.durationUs,notes:part.score.notes.length,
      fromToken:part.fromToken,throughToken:part.throughToken,fromTick:part.fromTick,throughTick:part.throughTick,
      midiSha256:createHash("sha256").update(part.midi).digest("hex")};
  });
  for(const [i,part] of seq.parts.entries()){
    const record=parts[i]!;
    writeFileSync(join(output,record.name),part.midi,{flag:"wx"});
    writeFileSync(join(output,record.name+".json"),JSON.stringify(record)+"\n",{flag:"wx"});
  }
  const receipt={case:probe.name,status:"ready",parts,sourceTokens:seq.rawTokens.length,
    durationTicks:seq.durationTicks,notes:seq.noteCount,productionApproved:false,
    velocityCalibration:"diagnostic-linear-midpoints-not-verified"};
  receipts.push(receipt);console.log("FERMATA_SEQUENCE_RECEIPT",JSON.stringify(receipt));
}
writeFileSync(join(output,"sequence-receipts.json"),JSON.stringify(receipts,null,2)+"\n",{flag:"wx"});
