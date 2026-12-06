/**
 * One-at-a-time lifecycle commands for Android sensors.
 * Cancellation is tracked separately by diagnosticEpoch; serial ordering
 * prevents a delayed native START from reopening a microphone after STOP.
 * Errors cannot permanently poison the chain. No timers or device access.
 */
export class SerialNativeOperations {
  private tail:Promise<void>=Promise.resolve();
  enqueue<T>(work:()=>Promise<T>):Promise<T> {
    const operation=this.tail.then(work,work);
    this.tail=operation.then(()=>undefined,()=>undefined);
    return operation;
  }
}


/** Native microphone and movement hardware have independent owners. A full
 * diagnostic or privacy command reserves both lanes synchronously, so later
 * live commands cannot overtake its cleanup or a permission dialog. */
export class NativeSensorOperations {
  private microphone:Promise<void>=Promise.resolve();
  private motion:Promise<void>=Promise.resolve();

  enqueueFor<T>(lane:"microphone"|"motion",work:()=>Promise<T>):Promise<T>{
    const operation=this[lane].then(work,work);
    this[lane]=operation.then(()=>undefined,()=>undefined);
    return operation;
  }

  /** Exclusive across both lanes, including failed operations. The shared
   * tail is installed before any queued microtask can request another lane. */
  enqueue<T>(work:()=>Promise<T>):Promise<T>{
    const operation=Promise.all([this.microphone,this.motion]).then(work);
    const tail=operation.then(()=>undefined,()=>undefined);
    this.microphone=tail;
    this.motion=tail;
    return operation;
  }
}
