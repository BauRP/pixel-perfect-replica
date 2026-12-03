/** One monotonic budget per real composition, including all continuations.
 * No new budget may be granted by an asynchronous bridge or a retry. */
export function createFermataCompositionDeadline(maxWaitMs:number,now=performance.now()):number{
  if(!Number.isSafeInteger(maxWaitMs)||maxWaitMs<1000||maxWaitMs>300_000||!Number.isFinite(now)||now<0)
    throw Error("Некорректный предел ожидания музыкальной модели");
  return now+maxWaitMs;
}
export function remainingFermataGenerationMs(deadline:number,now=performance.now()):number{
  if(!Number.isFinite(deadline)||!Number.isFinite(now)||now<0)
    throw Error("Некорректный предел ожидания музыкальной модели");
  const remaining=Math.floor(deadline-now);
  if(remaining<1)throw Error("Истекло время музыкальной генерации");
  return remaining;
}
/** Preserve the native 110-second ceiling, even with a longer caller budget. */
export function fermataNativeSamplingDeadline(started:number,compositionDeadline?:number):number{
  const local=started+110_000;
  if(compositionDeadline===undefined)return local;
  remainingFermataGenerationMs(compositionDeadline,started);
  return Math.min(local,compositionDeadline);
}
