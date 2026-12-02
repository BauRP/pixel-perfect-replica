/** Build-host diagnostic: stream actual Sonivox files through the app's
 * existing continuous MIDI/PCM bridge. Never used by production or Android. */
import {openSync,closeSync,readSync,statSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {prepareFermataCompleteSequence,createFermataDiagnosticSequenceSource} from "../src/lib/sw/fermata-complete-sequence";
import {encodeDecodedMidiFile} from "../src/lib/sw/decoded-midi-events";
import {renderContinuousVerifiedMidiToPcm,type VerifiedMidiRenderer} from "../src/lib/sw/verified-midi-pcm-bridge";

const [input,directory]=process.argv.slice(2);
if(!input||!directory)throw Error("Expected original receipt and actual PCM directory");
const raw=JSON.parse(readFileSync(input,"utf8")).sequenceEvidence?.[1];
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,numerator:3,denominator:4,keySignature:0,mode:"major",programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
if(raw?.case!=="sequence-3-4-45"||JSON.stringify(raw.header)!==JSON.stringify(h.value.tokens))throw Error("Unexpected saved original header");
const sequence=prepareFermataCompleteSequence(raw.tokens,h.value,Array.from({length:16},(_,i)=>4+8*i));
if(sequence.parts.length!==3||sequence.noteCount!==136||sequence.durationTicks!==4536)throw Error("Saved sequence changed");
const digest=createHash("sha256");
let current=-1,fd:number|undefined,cursor=0,frames=0,submitted=0;
const renderer:VerifiedMidiRenderer={
  ready:async()=>true,
  async beginScore(score,totalFrames){
    if(fd!==undefined)throw Error("Previous PCM file still open");
    current++;cursor=0;frames=totalFrames;
    const stem="sequence-3-4-45-"+String(current+1).padStart(2,"0");
    const midi=readFileSync(join(directory,stem+".mid"));
    const expected=encodeDecodedMidiFile(score);
    if(!midi.equals(Buffer.from(expected)))throw Error("MIDI order or bytes changed");
    const file=join(directory,stem+".pcm");
    if(statSync(file).size!==totalFrames*4)throw Error("Incorrect genuine PCM length");
    fd=openSync(file,"r");
  },
  async render({fromFrame,frameCount}){
    if(fd===undefined||fromFrame!==cursor||cursor+frameCount>frames)throw Error("PCM range is out of order");
    const chunk=new Uint8Array(frameCount*4);
    let offset=0;
    while(offset<chunk.length){
      const count=readSync(fd,chunk,offset,chunk.length-offset,fromFrame*4+offset);
      if(count<1)throw Error("Incomplete genuine PCM");
      offset+=count;
    }
    cursor+=frameCount;
    return chunk;
  },
  async endScore(){if(fd!==undefined){closeSync(fd);fd=undefined;}if(cursor!==frames)throw Error("Incomplete score");}
};
try{
  const result=await renderContinuousVerifiedMidiToPcm(createFermataDiagnosticSequenceSource(sequence),renderer,{
    async submit(bytes){digest.update(bytes);submitted+=bytes.length;return {ok:true,value:bytes.length};}
  });
  if(!result.ok||result.completedScores!==3||result.totalFrames!==12096000||submitted!==result.totalFrames*4)
    throw Error("Actual continuous sequence did not finish: "+JSON.stringify(result));
  console.log("FERMATA_CONTINUOUS_PCM_RECEIPT",JSON.stringify({...result,bytes:submitted,sha256:digest.digest("hex"),productionApproved:false}));
}finally{if(fd!==undefined)closeSync(fd);}
