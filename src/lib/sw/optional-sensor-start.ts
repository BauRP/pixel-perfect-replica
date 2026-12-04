/** A sensor is an optional source of musical context, never a prerequisite.
 * Schedule capture only for the still-active, explicitly prepared session.
 * Do not let a delayed or failing sensor prevent the first score request.
 * The capture owner retains responsibility for serialised stop/cleanup.
 */
export function startOptionalSensorCapture(start:(()=>Promise<void>)|undefined,
  cancelled:()=>boolean):void {
  if(!start||cancelled())return;
  void Promise.resolve().then(async()=>{
    if(!cancelled())await start();
  }).catch(()=>undefined);
}

/** A new Play can stop waiting for old sensor cleanup without revoking its
 * actual native owner. Only a confirmed receipt authorizes new capture. */
export async function waitForPreviousSensorCleanup(close:()=>Promise<void>,
  signal?:AbortSignal,isCancelled?:()=>boolean):Promise<boolean>{
  const cancelled=()=>signal?.aborted===true||isCancelled?.()===true;
  if(cancelled())return false;
  const deadline=performance.now()+8000;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let poll:ReturnType<typeof setInterval>|undefined;
  let detach=()=>{};
  const guard=new Promise<boolean>((resolve,reject)=>{
    const stop=()=>resolve(false);
    signal?.addEventListener("abort",stop,{once:true});
    detach=()=>signal?.removeEventListener("abort",stop);
    if(isCancelled)poll=setInterval(()=>{if(cancelled())stop();},100);
    timer=setTimeout(()=>{
      if(cancelled())stop();
      else reject(Error("Датчики предыдущего сеанса ещё заняты"));
    },8000);
    if(cancelled())stop();
  });
  try{
    const released=await Promise.race([Promise.resolve().then(async()=>{
      if(cancelled())return false;
      if(performance.now()>=deadline)throw Error("Датчики предыдущего сеанса ещё заняты");
      await close();return true;
    }),guard]);
    if(!released||cancelled())return false;
    if(performance.now()>=deadline)throw Error("Датчики предыдущего сеанса ещё заняты");
    return true;
  }finally{
    detach();if(timer!==undefined)clearTimeout(timer);if(poll!==undefined)clearInterval(poll);
  }
}
