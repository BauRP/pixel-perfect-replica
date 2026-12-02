/** Build-host only: reuse the real app decoder, never a second codec.
 * Velocity values are explicit diagnostic representatives, NOT the original
 * Fermata velocity calibration or permission to activate production music.
 */
import {readFileSync, writeFileSync, existsSync} from "node:fs";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {prepareFermataDiagnosticSegment} from "../src/lib/sw/fermata-score-segment";
import {fermataRun37} from "../src/test/fixtures/fermata-run37";
import {fermataRun38} from "../src/test/fixtures/fermata-run38";
import {fermataRun39} from "../src/test/fixtures/fermata-run39";
import {collectFermataCompleteContext} from "../src/lib/sw/fermata-diagnostic-collection";
import {createCompatibleFermataSessionDecoder} from "../src/lib/sw/fermata-session-decoder";
import {splitFermataAtomicBars} from "../src/lib/sw/fermata-atomic-bars";
import {decodeFermataAtomicNotes} from "../src/lib/sw/fermata-atomic-notes";
import {encodeDecodedMidiFile} from "../src/lib/sw/decoded-midi-events";
import {prepareCompleteHostDiagnostic} from "./fermata-complete-host-score";

const original=fermataRun37[1];
const [mode,input,output]=process.argv.slice(2);
if(mode==="export-prefix"&&input&&!output){
  writeFileSync(input,JSON.stringify(original)+"\n",{flag:"wx"});
}else if(mode==="complete-sample"&&input&&output){
  const sample=input==="run37"?fermataRun37[0]:input==="run38"?fermataRun38:undefined;
  if(!sample)throw Error("Unknown real sample");
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:input==="run37"?120:90,keySignature:0,
    mode:"major",numerator:input==="run37"?4:3,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  if(JSON.stringify(h.value.tokens)!==JSON.stringify(sample.header))throw Error("Sample header mismatch");
  const x=prepareCompleteHostDiagnostic(sample.tokens,h.value,Array.from({length:16},(_,i)=>4+8*i));
  writeFileSync(output,x.midi,{flag:"wx"});
  const receipt={status:"diagnostic-only",frames:Math.round(x.score.durationUs*48000/1000000),
    durationUs:x.score.durationUs,notes:x.sourceNotes,reassignedNotes:x.reassignedNotes,
    source:input,velocityCalibration:"diagnostic-linear-midpoints-not-verified",productionApproved:false,audioGenerated:false};
  console.log("FERMATA_HOST_MIDI_RECEIPT",JSON.stringify(receipt));
  writeFileSync(output+".json",JSON.stringify(receipt)+"\n",{flag:"wx"});
}else if(mode==="saved-long"&&input==="run39"&&output){
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,
    mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  if(JSON.stringify(h.value.tokens)!==JSON.stringify(fermataRun39.header))throw Error("Saved long header mismatch");
  const decoder=createCompatibleFermataSessionDecoder(Array.from({length:16},(_,i)=>4+8*i));
  // Replay the real saved receipt through the same complete-context
  // collector and sequence contract as the guarded native session.
  const raw=await collectFermataCompleteContext(h.value,async()=>fermataRun39.tokens,new AbortController().signal);
  const parts=await decoder.decodeSequence!(raw,h.value,splitFermataAtomicBars(raw),decodeFermataAtomicNotes(raw));
  if(parts.length!==1)throw Error("Expected one complete original run39 score");
  const decoded=decoder.prepareSequence(raw,h.value).parts[0]!.score;
  if(JSON.stringify(parts[0])!==JSON.stringify(decoded))throw Error("Sequence contract changed original score");
  const x=decoder.prepare(fermataRun39.tokens,h.value);
  if(x.status!=="ready")throw Error(x.reason);
  const midi=encodeDecodedMidiFile(decoded);
  writeFileSync(output,midi,{flag:"wx"});
  const receipt={status:"ready",frames:Math.round(x.score.durationUs*48000/1000000),
    durationUs:x.score.durationUs,notes:x.score.notes.length,boundary:x.boundary,
    tempoBpm:x.score.fermataTiming?.tempoBpm,meters:x.score.fermataTiming?.meters,
    source:"run39 exact original output",velocityCalibration:"diagnostic-linear-midpoints-not-verified",
    productionApproved:false,audioGenerated:false};
  console.log("FERMATA_HOST_MIDI_RECEIPT",JSON.stringify(receipt));
  writeFileSync(output+".json",JSON.stringify(receipt)+"\n",{flag:"wx"});
}else if(mode==="decode-long"&&input&&output){
  const data=JSON.parse(readFileSync(input,"utf8")).longDecoderEvidence?.[0];
  const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:60,keySignature:0,
    mode:"major",numerator:3,denominator:4,programs:[0],drums:false});
  if(!h.ok)throw Error(h.reason);
  if(!data||JSON.stringify(h.value.tokens)!==JSON.stringify(data.header))throw Error("Long probe header mismatch");
  let receipt:Record<string,unknown>;
  try{
    if(data.status!=="raw-output"||!Array.isArray(data.tokens)||!Array.isArray(data.ids)||data.tokens.length!==data.ids.length)
      throw Error("No original long-probe output");
    const x=prepareFermataDiagnosticSegment(data.tokens,h.value,Array.from({length:16},(_,i)=>4+8*i));
    if(x.status==="ready"){
      writeFileSync(output,x.midi,{flag:"wx"});
      receipt={status:"ready",frames:Math.round(x.score.durationUs*48000/1000000),durationUs:x.score.durationUs,
        notes:x.score.notes.length,boundary:x.boundary};
    }else receipt={...x};
  }catch(error){
    if(existsSync(output))throw error;
    receipt={status:"rejected",reason:error instanceof Error?error.message:String(error)};
  }
  receipt={...receipt,source:"new 60 BPM real MNN conditioning",velocityCalibration:"diagnostic-linear-midpoints-not-verified",
    productionApproved:false,audioGenerated:false};
  console.log("FERMATA_HOST_MIDI_RECEIPT",JSON.stringify(receipt));
  writeFileSync(output+".json",JSON.stringify(receipt)+"\n",{flag:"wx"});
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
}else throw Error("Use export-prefix, complete-sample run37|run38, saved-long run39, decode, or decode-long");
