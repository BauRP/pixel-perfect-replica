/** A single operation-scoped reply from the verified Android vocabulary.
 * Reject incompatible or inconsistent replies instead of issuing a second
 * asynchronous tokenizer request against potentially different state. */
export function readNativeFermataGenerationReceipt(value:unknown,operationId:string,maxTokens:number):readonly string[]{
  const receipt=value as {operationId?:unknown;tokenIds?:unknown;tokens?:unknown}|null;
  const ids=receipt?.tokenIds,tokens=receipt?.tokens;
  if(receipt?.operationId!==operationId||!Array.isArray(ids)||!Array.isArray(tokens)||
     ids.length<1||ids.length>maxTokens||ids.length!==tokens.length)
    throw Error("MNN не вернула настоящие музыкальные токены");
  const byId=new Map<number,string>(),byToken=new Map<string,number>();
  const snapshot:string[]=[];
  for(let i=0;i<ids.length;i++){
    const id:unknown=ids[i],token:unknown=tokens[i];
    if(typeof id!=="number"||!Number.isSafeInteger(id)||id<0||id>=9507||typeof token!=="string"||!token.length)
      throw Error("Некорректные музыкальные токены Fermata");
    if((byId.has(id)&&byId.get(id)!==token)||(byToken.has(token)&&byToken.get(token)!==id))
      throw Error("Несогласованные оригинальные токены Fermata");
    byId.set(id,token);byToken.set(token,id);snapshot.push(token);
  }
  return Object.freeze(snapshot);
}
