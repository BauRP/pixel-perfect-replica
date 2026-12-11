/** Build-host diagnostic: stream actual Sonivox files through the app's
 * existing continuous MIDI/PCM bridge. Never used by production or Android. */
import {openSync,closeSync,readSync,statSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {createFermataHeader} from "../src/lib/sw/fermata-conditioning";
import {PROJECT_FERMATA_VELOCITY} from "../src/lib/sw/fermata-velocity-profile";
import {prepareFermataCompleteSequence,createFermataDiagnosticSequenceSource} from "../src/lib/sw/fermata-complete-sequence";
import {encodeDecodedMidiFile} from "../src/lib/sw/decoded-midi-events";
import {renderContinuousVerifiedMidiToPcm,type VerifiedMidiRenderer} from "../src/lib/sw/verified-midi-pcm-bridge";

const [input,directory,jazzInput,jazzDirectory,...extra]=process.argv.slice(2);
if(!input||!directory||!jazzInput||!jazzDirectory||extra.length)
  throw Error("Expected original classical and jazz receipts with actual PCM directories");
const raw=JSON.parse(readFileSync(input,"utf8")).sequenceEvidence?.[1];
const h=createFermataHeader({genre:"classical",ensemble:"solo",tempoBpm:45,numerator:3,denominator:4,keySignature:0,mode:"major",programs:[0],drums:false});
if(!h.ok)throw Error(h.reason);
if(raw?.case!=="sequence-3-4-45"||JSON.stringify(raw.header)!==JSON.stringify(h.value.tokens))throw Error("Unexpected saved original header");
const sequence=prepareFermataCompleteSequence(raw.tokens,h.value,PROJECT_FERMATA_VELOCITY);
if(sequence.parts.length!==3||sequence.noteCount!==136||sequence.durationTicks!==4536)throw Error("Saved sequence changed");
const jazzRaw=JSON.parse(readFileSync(jazzInput,"utf8")).sequenceEvidence?.[1];
const j=createFermataHeader({genre:"jazz",ensemble:"band",tempoBpm:50,numerator:4,denominator:4,keySignature:0,mode:"major",programs:[0,33],drums:true});
if(!j.ok)throw Error(j.reason);
if(jazzRaw?.case!=="drum-jazz-4-4-50"||JSON.stringify(jazzRaw.header)!==JSON.stringify(j.value.tokens))
  throw Error("Unexpected original jazz header");
const jazz=prepareFermataCompleteSequence(jazzRaw.tokens,j.value,PROJECT_FERMATA_VELOCITY);
if(jazz.noteCount!==516||jazz.durationTicks!==2256||
   !jazz.parts.some(part=>part.score.notes.some(note=>note.channel===9)))
  throw Error("Saved jazz score changed");
const compositions=[
  {genre:"classical",name:"sequence-3-4-45",directory,sequence,expectedFrames:12096000},
  {genre:"jazz",name:"drum-jazz-4-4-50",directory:jazzDirectory,sequence:jazz,expectedFrames:5414400},
] as const;
const planned=compositions.flatMap(composition=>composition.sequence.parts.map((part,index)=>({
  part,composition,stem:composition.name+"-"+String(index+1).padStart(2,"0"),
})));
const sources=compositions.map(composition=>createFermataDiagnosticSequenceSource(composition.sequence));
let sourceIndex=0;
const source={async next(signal?:AbortSignal){
  while(sourceIndex<sources.length){
    if(signal?.aborted)throw Error("Original sequence cancelled");
    const value=await sources[sourceIndex]!.next(signal);
    if(value!==null)return value;
    sourceIndex++;
  }
  return null;
}};
const perComposition=new Map<string,{frames:number;digest:ReturnType<typeof createHash>}>();
for(const c of compositions)perComposition.set(c.name,{frames:0,digest:createHash("sha256")});
const digest=createHash("sha256");
let current=-1,fd:number|undefined,cursor=0,frames=0,submitted=0;
const renderer:VerifiedMidiRenderer={
  ready:async()=>true,
  async beginScore(score,totalFrames){
    if(fd!==undefined)throw Error("Previous PCM file still open");
    current++;cursor=0;frames=totalFrames;
    const expectedPart=planned[current];
    if(!expectedPart||score!==expectedPart.part.score)throw Error("Original composition order changed");
    const {stem,composition}=expectedPart;
    const midi=readFileSync(join(composition.directory,stem+".mid"));
    const expected=encodeDecodedMidiFile(score);
    if(!midi.equals(Buffer.from(expected)))throw Error("MIDI order or bytes changed");
    const file=join(composition.directory,stem+".pcm");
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
  const result=await renderContinuousVerifiedMidiToPcm(source,renderer,{
    async submit(bytes,_admit,score){
      const entry=planned[current];
      if(!entry||entry.part.score!==score)throw Error("PCM submitted to the wrong composition");
      const receipt=perComposition.get(entry.composition.name)!;
      receipt.frames+=bytes.length/4;receipt.digest.update(bytes);
      digest.update(bytes);submitted+=bytes.length;return {ok:true,value:bytes.length};
    }
  });
  const expectedFrames=compositions.reduce((sum,c)=>sum+c.expectedFrames,0);
  if(!result.ok||result.completedScores!==planned.length||result.totalFrames!==expectedFrames||
     current!==planned.length-1||submitted!==result.totalFrames*4||sourceIndex!==sources.length)
    throw Error("Actual continuous sequence did not finish: "+JSON.stringify(result));
  let boundary=0;
  const receipts=compositions.map(c=>{
    const receipt=perComposition.get(c.name)!;
    if(receipt.frames!==c.expectedFrames)throw Error("Actual composition length changed");
    const fromFrame=boundary;boundary+=receipt.frames;
    return {case:c.name,genre:c.genre,notes:c.sequence.noteCount,parts:c.sequence.parts.length,
      fromFrame,throughFrame:boundary,frames:receipt.frames,sha256:receipt.digest.digest("hex")};
  });
  console.log("FERMATA_CONTINUOUS_PCM_RECEIPT",JSON.stringify({...result,bytes:submitted,sha256:digest.digest("hex"),
    compositions:receipts,scope:"host-cross-composition-original-midi-pcm-diagnostic",productionApproved:false}));
}finally{if(fd!==undefined)closeSync(fd);}
