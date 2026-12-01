/** Build-host only: reuse the real app decoder, never a second codec.
 * Velocity values are explicit diagnostic representatives, NOT the original
 * Fermata velocity calibration or permission to activate production music.
 */
import {readFileSync, writeFileSync, existsSync} from "node:fs";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {prepareFermataDiagnosticSegment} from "../src/lib/sw/fermata-score-segment";
import {fermataRun37} from "../src/test/fixtures/fermata-run37";

const original=fermataRun37[1];
const [mode,input,output]=process.argv.slice(2);
if(mode==="export-prefix"&&input&&!output){
  writeFileSync(input,JSON.stringify(original)+"\n",{flag:"wx"});
}else if(mode==="decode"&&input&&output){
  if(existsSync(output))throw Error("Diagnostic MIDI already exists");
  const data=JSON.parse(readFileSync(input,"utf8")).savedContextExtension;
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:90,keySignature:0,
    mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  if(!data||!Array.isArray(data.ids)||!Array.isArray(data.tokens)||data.ids.length!==data.tokens.length||
    data.prefixCount!==original.ids.length||JSON.stringify(data.header)!==JSON.stringify(h.value.tokens)||
    original.ids.some((id,i)=>data.ids[i]!==id)||original.tokens.some((token,i)=>data.tokens[i]!==token)){
    throw Error("Saved context or original prefix changed");
  }
  const calibration=Array.from({length:16},(_,i)=>4+8*i);
  let receipt:Record<string,unknown>;
  try{
    const result=prepareFermataDiagnosticSegment(data.tokens,h.value,calibration);
    if(result.status==="ready"){
      const frames=Math.round(result.score.durationUs*48_000/1_000_000);
      writeFileSync(output,result.midi,{flag:"wx"});
      receipt={status:"ready",frames,durationUs:result.score.durationUs,
        notes:result.score.notes.length,boundary:result.boundary,consumedTokenCount:result.consumedTokenCount,
        remainingTokenCount:result.remainingTokens.length};
    }else receipt={...result};
  }catch(error){
    if(existsSync(output))throw error;
    receipt={status:"rejected",reason:error instanceof Error?error.message:String(error)};
  }
  receipt={...receipt,source:"Fermata #37 exact saved prefix + real MNN extension",
    velocityCalibration:"diagnostic-linear-midpoints-not-verified",productionApproved:false,audioGenerated:false};
  console.log("FERMATA_HOST_MIDI_RECEIPT",JSON.stringify(receipt));
  writeFileSync(output+".json",JSON.stringify(receipt)+"\n",{flag:"wx"});
}else throw Error("Use export-prefix <json> or decode <host-result.json> <output.mid>");
