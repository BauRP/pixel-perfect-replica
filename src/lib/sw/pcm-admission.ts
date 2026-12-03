/** Explicit negative admission: no bytes from this packet reached Android.
 * Never construct this receipt for timeout, ambiguous delivery or disk error. */
export type PcmRevoked={ok:false;code:"ERROR";message:string;preferencesRevoked:true};
export const revokedPcm=():PcmRevoked=>({ok:false,code:"ERROR",
  message:"Настройки изменились до начала композиции",preferencesRevoked:true});
export function isPcmRevoked(value:unknown):value is PcmRevoked{
  return typeof value==="object"&&value!==null&&
    "preferencesRevoked" in value&&value.preferencesRevoked===true&&
    "ok" in value&&value.ok===false&&"code" in value&&value.code==="ERROR";
}
