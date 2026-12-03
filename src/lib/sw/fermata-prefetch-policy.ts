import type {Settings} from "./settings";
export type PrefetchHealth=Readonly<{lowMemory?:boolean;thermalStatus?:number;battery?:number}>;

/** Existing Android battery/thermal thresholds govern extra speculative work,
 * not the mandatory next composition. No substitute for native inference guards. */
export function allowsFermataPrefetch(health:PrefetchHealth|null,measuredAt:number,now:number,
  mode:Settings["batteryMode"]):boolean{
  if(!health||!Number.isFinite(measuredAt)||!Number.isFinite(now)||
     now<measuredAt||now-measuredAt>15_000||health.lowMemory!==false)return false;
  const {thermalStatus,battery}=health;
  if(typeof thermalStatus!=="number"||!Number.isInteger(thermalStatus)||thermalStatus<0||thermalStatus>=3||
     typeof battery!=="number"||!Number.isInteger(battery)||battery<0||battery>100)return false;
  return battery>(mode==="maxPerformance"?5:15);
}
