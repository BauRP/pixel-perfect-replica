/** In-process invalidation for confirmed changes to the retained WAV catalog. */
const listeners=new Set<()=>void>();
let favoriteRevision=0;
export function currentMusicFavoriteRevision():number{return favoriteRevision;}
/** A session's own settings/sensor revision and explicit favorite changes
 * share the existing unplayed-score fence. No observer or extra disk read. */
export function createFavoriteAwareRevision(localRevision:()=>number):()=>number{
  const initialFavoriteRevision=currentMusicFavoriteRevision();
  return ()=>localRevision()+currentMusicFavoriteRevision()-initialFavoriteRevision;
}
export function observeMusicCatalogChanges(listener:()=>void):()=>void{
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
function invalidateMusicCatalog():void{
  for(const listener of [...listeners]){
    if(!listeners.has(listener))continue;
    try{listener();}catch{/* A screen cannot break the audio writer. */}
  }
}

export function publishCommittedMusic():void{invalidateMusicCatalog();}
/** Only a real positive mutation receipt invalidates the catalog, even when
 * the requesting screen has closed or its UI timeout has already expired. */
export async function trackMusicCatalogMutation<T extends {ok:boolean}>(operation:Promise<T>,favoriteChanged=false):Promise<T>{
  const result=await operation;
  if(result.ok&&favoriteChanged)favoriteRevision++;
  if(result.ok)invalidateMusicCatalog();
  return result;
}
/** Coalesce notifications during an outstanding catalog read. A newer
 * request invalidates the previous snapshot and schedules one fresh read.
 * Disposing a page revokes both outstanding and queued results. */
export function createMusicCatalogRefresh(
  read:(isCurrent:()=>boolean)=>Promise<void>,
  onError:(error:unknown)=>void=()=>{},
){
  let version=0,closed=false,dirty=false;
  let active:Promise<void>|null=null;
  const request=():Promise<void>=>{
    if(closed)return Promise.resolve();
    version++;dirty=true;
    if(active)return active;
    const loop=Promise.resolve().then(async()=>{
      while(!closed&&dirty){
        dirty=false;
        const ticket=version;
        const isCurrent=()=>!closed&&ticket===version;
        try{await read(isCurrent);}
        catch(error){if(isCurrent())onError(error);}
      }
    });
    active=loop.finally(()=>{
      active=null;
      // A request arriving between the loop's last iteration and this
      // microtask must not disappear.
      if(!closed&&dirty)return request();
      return undefined;
    });
    return active;
  };
  return {request,settled:()=>active??Promise.resolve(),dispose:()=>{closed=true;dirty=false;version++;}};
}
