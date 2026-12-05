/** Safe native event registration for Capacitor plugins.
 *
 * A registration can reject if Android has destroyed the bridge, and may
 * resolve after React has unmounted. Neither outcome may leak an unhandled
 * Promise rejection or a listener attached to a dead screen.
 */
export type RemovableNativeListener = { remove(): Promise<void> };

export function manageNativeListener(register: () => Promise<RemovableNativeListener>): (()=>void)&{readonly ready:Promise<boolean>} {
  let disposed = false;
  let confirm!:(registered:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{confirm=resolve;});
  let live: RemovableNativeListener | null = null;
  const remove = (handle: RemovableNativeListener) => {
    try { void Promise.resolve(handle.remove()).catch(() => {}); }
    catch { /* bridge may already be destroyed */ }
  };
  try {
    void register().then(
      (handle) => {
        if (disposed) {remove(handle);confirm(false);}
        else {live = handle;confirm(true);}
      },
      () => {confirm(false);},
    );
  } catch {
    // A synchronously unavailable bridge must also be safe.
    confirm(false);
  }
  const dispose=()=>{
    if (disposed) return;
    disposed = true;
    confirm(false);
    if (live) remove(live);
    live = null;
  };
  return Object.assign(dispose,{ready});
}
