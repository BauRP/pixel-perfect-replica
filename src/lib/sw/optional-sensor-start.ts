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
