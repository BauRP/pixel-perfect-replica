/** In-process signal for a successfully committed native generated WAV.
 * It is an invalidation, not an invented history item. No polling or native
 * listener is needed. Subscribers always read the actual retained catalog. */
const listeners=new Set<()=>void>();
export function observeCommittedMusic(listener:()=>void):()=>void{
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function publishCommittedMusic():void{
  for(const listener of [...listeners]){
    if(!listeners.has(listener))continue;
    try{listener();}catch{/* A screen cannot break the audio writer. */}
  }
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
    });
    return active;
  };
  return {request,dispose:()=>{closed=true;dirty=false;version++;}};
}
