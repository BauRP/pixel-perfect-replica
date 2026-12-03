/** Developer-only admission of original header/token receipts.
 * Accept the actual raw header-array layout used by MNN evidence, as well
 * as the older typed header object. Derive absent IDs ONLY from the exact
 * externally hash-verified dictionary, never from a guessed tokenizer.
 */
import {createFermataHeader,type FermataHeader,type FermataGenre,type FermataEnsemble,type FermataMode} from "../src/lib/sw/fermata-conditioning";
export function normalizeFermataReferenceReceipt(input:unknown,vocab:Readonly<Record<string,number>>):Readonly<{
  header:FermataHeader;tokens:readonly string[];ids:readonly number[];idSource:"supplied-and-verified"|"exact-vocabulary";
}>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid reference receipt");
  const data=input as {header?:unknown;tokens?:unknown;ids?:unknown;status?:unknown};
  if(data.status!==undefined&&data.status!=="raw-output")throw Error("Reference is not original raw output");
  const typed=data.header&&!Array.isArray(data.header)&&typeof data.header==="object"?
    data.header as Partial<FermataHeader>:undefined;
  const h=typed?.tokens??data.header;
  if(!Array.isArray(h)||h.length<9||h.length>24||h.some(t=>typeof t!=="string"))throw Error("Invalid reference header");
  const match=(at:number,re:RegExp)=>{
    const m=re.exec(h[at] as string);
    if(!m)throw Error("Invalid reference conditioning token");
    return m;
  };
  const genre=match(1,/^<GENRE_([a-z]+)>$/)[1] as FermataGenre;
  const ensemble=match(2,/^<ENSEMBLE_([a-z]+)>$/)[1] as FermataEnsemble;
  const tempo=Number(match(3,/^<TEMPO_([1-9][0-9]{0,2})>$/)[1]);
  const key=match(4,/^<KEY_(-?[0-7]):([a-z]+)>$/);
  const meter=match(5,/^<METER_(2|3|4|6)\/(4|8)>$/);
  const numerator=Number(meter[1]),denominator=Number(meter[2]) as 4|8;
  const plan=h.slice(7,-1) as string[];
  const drums=plan.at(-1)==="<DRUM_TRACK>";
  const programs=(drums?plan.slice(0,-1):plan).map(t=>{
    const m=/^<TRACK_(0|[1-9][0-9]{0,2})>$/.exec(t);
    if(!m)throw Error("Invalid reference track plan");
    return Number(m[1]);
  });
  const created=createFermataHeader({genre,ensemble,tempoBpm:tempo,keySignature:Number(key[1]),
    mode:key[2] as FermataMode,numerator,denominator,programs,drums});
  if(!created.ok||created.value.tokens.length!==h.length||created.value.tokens.some((t,i)=>t!==h[i]))
    throw Error("Reference header differs from original conditioning");
  if(typed&&(typed.genre!==genre||typed.ensemble!==ensemble||typed.drums!==drums||
     !Array.isArray(typed.programs)||typed.programs.length!==programs.length||
     typed.programs.some((p,i)=>p!==programs[i])))throw Error("Reference header metadata differs from its tokens");
  const exactId=(token:unknown):number=>{
    if(typeof token!=="string"||!Object.hasOwn(vocab,token))throw Error("Unknown original reference token");
    const id=vocab[token];
    if(typeof id!=="number"||!Number.isSafeInteger(id)||id<0||id>=9507)throw Error("Invalid original reference ID");
    return id;
  };
  h.forEach(exactId);
  if(!Array.isArray(data.tokens)||!data.tokens.length||h.length+data.tokens.length>4096)
    throw Error("Invalid original reference context length");
  const ids=Object.freeze(Array.from(data.tokens,exactId));
  if(data.ids!==undefined&&(!Array.isArray(data.ids)||data.ids.length!==ids.length||
    ids.some((id,i)=>id!==(data.ids as unknown[])[i])))throw Error("Reference token IDs differ from original vocabulary");
  return Object.freeze({header:created.value,tokens:Object.freeze([...data.tokens] as string[]),ids,
    idSource:data.ids===undefined?"exact-vocabulary":"supplied-and-verified"});
}
