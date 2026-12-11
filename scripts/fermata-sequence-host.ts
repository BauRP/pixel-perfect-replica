/** Developer-only bridge: preserve full real output and emit every accepted
 * part for the existing Sonivox renderer. No production approval or new notes. */
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {PROJECT_FERMATA_VELOCITY} from "../src/lib/sw/fermata-velocity-profile";
import {prepareFermataCompleteSequence} from "../src/lib/sw/fermata-complete-sequence";
import {missingFermataPlanParts} from "../src/lib/sw/fermata-plan-coverage";

const [input,output,mode]=process.argv.slice(2);
if(!input||!output||(mode!==undefined&&mode!=="ensemble"&&mode!=="drums"))throw Error("Usage: fermata-sequence-host.ts receipt.json output-directory [ensemble|drums]");
const data=JSON.parse(readFileSync(input,"utf8"));
if(!Array.isArray(data.sequenceEvidence)||data.sequenceEvidence.length!==2)
  throw Error("Expected two original sequence probes");
mkdirSync(output,{recursive:false});
const probes=mode==="drums"?[
  {name:"drum-band-4-4-45",tempo:45,meter:4,genre:"popular",ensemble:"band",programs:[0,33],drums:true},
  {name:"drum-jazz-4-4-50",tempo:50,meter:4,genre:"jazz",ensemble:"band",programs:[0,33],drums:true},
] as const:mode==="ensemble"?[
  {name:"ensemble-duo-3-4-60",tempo:60,meter:3,genre:"classical",ensemble:"duo",programs:[0,42],drums:false},
  {name:"ensemble-band-4-4-60",tempo:60,meter:4,genre:"popular",ensemble:"band",programs:[0,33],drums:true},
] as const:[
  {name:"sequence-4-4-60",tempo:60,meter:4,genre:"classical",ensemble:"solo",programs:[0],drums:false},
  {name:"sequence-3-4-45",tempo:45,meter:3,genre:"classical",ensemble:"solo",programs:[0],drums:false},
] as const;
const receipts:unknown[]=[];
for(const [index,probe] of probes.entries()){
  const raw=data.sequenceEvidence[index];
  const header=createFermataHeader({genre:probe.genre,ensemble:probe.ensemble,tempoBpm:probe.tempo,
    numerator:probe.meter,denominator:4,keySignature:0,mode:"major",programs:probe.programs,drums:probe.drums});
  if(!header.ok)throw Error(header.reason);
  if(raw?.case!==probe.name||JSON.stringify(raw.header)!==JSON.stringify(header.value.tokens))
    throw Error("Original sequence probe header mismatch");
  let seq:ReturnType<typeof prepareFermataCompleteSequence>;
  try{
    if(raw.status!=="raw-output"||!Array.isArray(raw.tokens)||!Array.isArray(raw.ids)||
       raw.tokens.length!==raw.ids.length||raw.ids.some((id:unknown)=>typeof id!=="number"||!Number.isSafeInteger(id)||id<0||id>=9507))
      throw Error("No valid original model receipt");
    seq=prepareFermataCompleteSequence(raw.tokens,header.value,PROJECT_FERMATA_VELOCITY);
    if(mode===undefined&&seq.parts.length<2)throw Error("Original complete score does not require multiple parts");
    if(mode!==undefined&&missingFermataPlanParts(header.value,seq.parts.flatMap(p=>p.score.notes)).length)
      throw Error("Original composition omitted a planned instrument or drum part");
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
    actualPrograms:[...new Set(seq.parts.flatMap(p=>p.score.notes.filter(n=>n.channel!==9).map(n=>n.program)))].sort((a,b)=>a-b),
    drumNotes:seq.parts.reduce((count,p)=>count+p.score.notes.filter(n=>n.channel===9).length,0),
    velocityCalibration:"diagnostic-linear-midpoints-not-verified"};
  receipts.push(receipt);console.log("FERMATA_SEQUENCE_RECEIPT",JSON.stringify(receipt));
}
writeFileSync(join(output,"sequence-receipts.json"),JSON.stringify(receipts,null,2)+"\n",{flag:"wx"});
