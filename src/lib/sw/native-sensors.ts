/**
 * Capacitor bridge to actual Android YAMNet and motion sensors.
 * Does not install a music engine. Never synthesizes audio or fake detections.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import {
  registerAdapters, type Adapters, type EnvironmentEvent, type Result, type Unsubscribe,
} from "./engine";
import { AmbientStabilizer, StepPaceEstimator, type Atmosphere } from "./environment-smoothing";
import { getSettingsSnapshot, subscribeSettings, type Settings } from "./settings";
import { sensorsAllowed, SENSOR_MODE_BLOCKED } from "./sensor-mode";
import { manageNativeListener } from "./native-listener";
import { SoundRouteFence } from "./sound-route-fence";
import { NativeSensorOperations } from "./serial-native-operations";
import { withNativeDeadline } from "./native-call-deadline";

type NativeResult = { stepCaptureEpoch?:number; captureEpoch?:number; started?: boolean; stopped?: boolean; granted?: boolean; active?: boolean; name?: string; kind?: string; input?: string; output?: string };
export interface SensorsStatus {
  yamnetIncluded: boolean;
  microphoneGranted: boolean;
  activityGranted: boolean;
  stepsSupported: boolean;
  stepsActive?: boolean;
  recording: boolean;
  actualInput: string;
  preferredInput?: "auto" | "headset" | "phone";
  actualInputCategory?: "headset" | "phone" | "unknown";
  captureRateHz?: number;
  analysisStride?: number;
}
export interface RawSound {
  label: string;
  confidence: number;
  timestamp: number;
  source: "headsetMic" | "phoneMic" | "bluetoothMic";
  routeGeneration?: number;
  captureEpoch?: number;
}
export interface RawStep { timestamp: number; sensor: string; stepCaptureEpoch?:number; discontinuity?:boolean; stepObserved?:boolean }
type SensorForegroundReceipt={revision:number;foreground:boolean};
interface SensorsPlugin {
  sensorForeground():Promise<SensorForegroundReceipt>;
  status(): Promise<SensorsStatus>;
  requestMicrophone(): Promise<{ granted: boolean }>;
  requestActivity(): Promise<{ granted: boolean }>;
  setInputPreference(options:{preference:"auto"|"headset"|"phone"}): Promise<{selected:string}>;
  startAnalysis(): Promise<NativeResult>;
  enableAmbientTexture(options:{captureEpoch:number;extended:boolean;transport:boolean}):Promise<{enabled:boolean}>;
  setBatteryMode(options:{mode:Settings["batteryMode"]}): Promise<{configured:boolean;mode:string}>;
  startMicrophoneProbe(): Promise<NativeResult>;
  stopMicrophoneProbe(): Promise<NativeResult>;
  stopAnalysis(): Promise<NativeResult>;
  startSteps(): Promise<NativeResult>;
  stopSteps(): Promise<NativeResult>;
  updateStepAccent(options:{stepCaptureEpoch:number;serial:number;timestamp:number;bpm:number;strength:number;percussion:boolean;halfTime:boolean}):Promise<{configured:boolean}>;
  actualMicrophone(): Promise<{ name: string; kind: string; active: boolean; output: string; routeConfirmed?:boolean; inputCategory?:"phone"|"headset"|"unknown" }>;
  performanceSnapshot(): Promise<{ramMb?:number;battery?:number;elapsedSec:number;thermalStatus?:number;lowMemory?:boolean;powerSaveMode?:boolean;inferenceSkipped:number;inferenceThrottled:number;analysisStride:number;analysisActive:boolean;captureRateHz:number;batteryMode:string;recording:boolean}>;
  addListener(event: "yamnet" | "step" | "stepCaptureEnded" | "sensorForegroundChanged" | "resourcePressure" | "analysisError" | "micLevel" | "audioRouteChanged", callback: (value: any) => void): Promise<PluginListenerHandle>;
}
const native = registerPlugin<SensorsPlugin>("SoundWorldSensors");

/** Disabling automatic routing means no automatic headset preference. */
export function effectiveMicrophonePreference(
  s: Pick<Settings,"autoAudioRouting"|"microphonePreference">,
): Settings["microphonePreference"] {
  return !s.autoAudioRouting && s.microphonePreference==="auto" ? "phone" : s.microphonePreference;
}
export const androidSensorsAvailable = () => Capacitor.getPlatform() === "android";
const unavailable = (message: string): {ok:false;code:"UNAVAILABLE";message:string} => ({ ok: false, code: "UNAVAILABLE", message });
const safeError = (e: unknown): {ok:false;code:"ERROR";message:string} => ({
  ok: false,
  code: "ERROR",
  message: e instanceof Error ? e.message : "Ошибка модуля Android",
});
export async function getNativePerformanceSnapshot() {
  if (!androidSensorsAvailable()) return null;
  try { return await withNativeDeadline(()=>native.performanceSnapshot(),4000); } catch { return null; }
}
export async function sensorStatus(): Promise<SensorsStatus | null> {
  if (!androidSensorsAvailable()) return null;
  try { return await withNativeDeadline(()=>native.status(),4000); } catch { return null; }
}
let diagnosticEpoch = 0;
// Live microphone and motion commands have independent revocation fences.
// Full diagnostics still invalidate both because their cleanup owns both.
let liveMicCommand=0,liveStepCommand=0,routeSelectionCommand=0;
let activityEpoch=0;
let ambientEpoch=0;
let activeLiveCaptureEpoch:number|null=null,lastEndedCaptureEpoch=-1;
let admittedMicCommand=-1;
// A queued step with a plausible timestamp still needs a matching native owner.
let activeLiveStepEpoch:number|null=null,lastEndedStepEpoch=-1;
let admittedStepCommand=-1;
let stepAccentSerial=0;
// Existing explicit director rule and motion settings govern the output-only
// accent. This neither adds an instrument nor records microphone samples.
function stepAccentPolicy(s:Settings):number{
  if(!sensorsAllowed(s)||s.musicOnlyMode||s.activityMode==="rest"||s.activityMode==="transport"||
    !s.directorRules.some(rule=>rule.id==="steps-drums"&&rule.enabled))return 0;
  return s.stepsInfluence==="weak"?6:s.stepsInfluence==="active"?18:12;
}
// Independent electronic kick is deliberately opt-in through the existing
// explicit kit/kick favorite and steps-drums rule. Do not impose a new
// instrument on an automatic or melodic-only arrangement.
export function allowsIndependentStepPercussion(s:Settings):boolean{
  if(stepAccentPolicy(s)===0)return false;
  const favorites=s.favoriteInstrumentIds.filter(id=>s.dislikes[id]!=="excluded"&&s.dislikes[id]!=="notPreferred");
  return (favorites.includes("i5-01")||favorites.includes("i5-02"))&&
    !["i5-01","i5-02","i2-07","i7-04"].some(id=>s.dislikes[id]!==undefined);
}
function sendStepAccent(epoch:number,timestamp:number,bpm:number,strength:number,halfTime=false):void{
  const serial=++stepAccentSerial;
  const percussion=strength>0&&allowsIndependentStepPercussion(getSettingsSnapshot());
  void Promise.resolve().then(()=>{
    if(activeLiveStepEpoch!==epoch||admittedStepCommand!==liveStepCommand)return;
    const s=getSettingsSnapshot();
    if(strength>0&&(stepAccentPolicy(s)!==strength||!sensorsAllowed(s)||
        percussion!==allowsIndependentStepPercussion(s)))return;
    return native.updateStepAccent({stepCaptureEpoch:epoch,serial,timestamp,bpm,strength,percussion,halfTime});
  }).catch(()=>{/* No optional accent can block base music or sensor events. */});
}
function validCaptureEpoch(value:unknown):value is number{
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>0;
}
// Each sensor serializes its own START/STOP. Diagnostics and full privacy
// release are exclusive across both hardware lanes, including permission UI.
const diagnosticOperations = new NativeSensorOperations();
// withNativeDeadline dispatches work in a microtask. Recheck the command
// and privacy gate inside that microtask, not just at its scheduling site.
function withSensorAdmission<T>(cancelled:()=>boolean,work:()=>Promise<T>,timeoutMs:number):Promise<T>{
  return withNativeDeadline(()=>{
    if(cancelled()||!sensorsAllowed(getSettingsSnapshot()))
      throw Error("Запуск датчика отозван");
    return work();
  },timeoutMs);
}
/** A revoked command may have acquired native hardware before its reply.
 * Only a positive STOP receipt removes that uncertainty. The live owner
 * treats ERROR as outstanding cleanup, not an absent optional sensor. */
async function cancelledSensorStart(stop:()=>Promise<NativeResult>,message:string,lane:DiagnosticLane):Promise<Result>{
  diagnosticReleaseRequired[lane]=true;
  try{
    const receipt=await withNativeDeadline(stop,5000);
    if(receipt?.stopped===true){diagnosticReleaseRequired[lane]=false;return unavailable(message);}
  }catch{/* retain cleanup ownership */}
  return {ok:false,code:"ERROR",message:"Android не подтвердил освобождение датчика после отмены запуска"};
}
type DiagnosticLane="microphone"|"motion";
// Each lane retains its own diagnostic or live hardware ownership.
// Only the ordered positive STOP receipt clears it, not an early request.
const diagnosticReleaseRequired:Record<DiagnosticLane,boolean>={microphone:false,motion:false};
const diagnosticStop=(lane:DiagnosticLane)=>withNativeDeadline(
  ()=>lane==="microphone"?native.stopMicrophoneProbe():native.stopSteps(),5000);
async function recoverDiagnosticLane(lane:DiagnosticLane):Promise<boolean>{
  if(!diagnosticReleaseRequired[lane])return true;
  try{
    const receipt=await diagnosticStop(lane);
    if(receipt?.stopped===true){
      diagnosticReleaseRequired[lane]=false;return true;
    }
  }catch{/* keep unresolved owner */}
  return false;
}
const releaseUnconfirmed=():Result=>({ok:false,code:"ERROR",message:"Android не подтвердил освобождение предыдущего датчика"});
const stopNativeDiagnostics = async () => {
  activeLiveCaptureEpoch=null;
  activeLiveStepEpoch=null;
  ambientEpoch++;activityEpoch++;
  diagnosticReleaseRequired.microphone=true;
  diagnosticReleaseRequired.motion=true;
  // Both lanes run independently. Failure cannot poison the queue or
  // authorize a new hardware owner before its own recovery succeeds.
  await Promise.all([recoverDiagnosticLane("microphone"),recoverDiagnosticLane("motion")]);
};
export function startSensorDiagnostics(includeSteps: boolean): Promise<Result> {
  if (!androidSensorsAvailable()) return Promise.resolve(unavailable("Только в Android APK"));
  if (!sensorsAllowed(getSettingsSnapshot())) return Promise.resolve(unavailable(SENSOR_MODE_BLOCKED));
  ++liveMicCommand;++liveStepCommand;
  const epoch = ++diagnosticEpoch;
  return diagnosticOperations.enqueue(async ():Promise<Result> => {
    const cancelled = () => epoch !== diagnosticEpoch;
    if (cancelled() || !sensorsAllowed(getSettingsSnapshot()))
      return unavailable("Запуск анализа отменён");
    try {
    const released=await Promise.all([recoverDiagnosticLane("microphone"),recoverDiagnosticLane("motion")]);
    if(cancelled())return unavailable("Проверка микрофона отменена");
    if(!released.every(Boolean))return releaseUnconfirmed();
    const permission = await withSensorAdmission(cancelled,()=>native.requestMicrophone(),60_000);
    if(cancelled()) return unavailable("Проверка микрофона отменена");
    if (!sensorsAllowed(getSettingsSnapshot())) return unavailable(SENSOR_MODE_BLOCKED);
    if (!permission.granted) return {ok:false,code:"PERMISSION_DENIED",message:"Микрофон не разрешён"};
    const availability = await withNativeDeadline(()=>native.status(),5000);
    if(cancelled()) return unavailable("Проверка микрофона отменена");
    if (!sensorsAllowed(getSettingsSnapshot())) return unavailable(SENSOR_MODE_BLOCKED);
    // Request all permissions BEFORE starting audio: Android may pause the
    // Activity while showing a permission dialog, which stops diagnostic capture.
    if (includeSteps && availability.stepsSupported) {
      try {
        const activity = await withSensorAdmission(cancelled,()=>native.requestActivity(),60_000);
        if(cancelled()) return unavailable("Проверка микрофона отменена");
        if (activity.granted) {
          const steps=await withSensorAdmission(cancelled,()=>{
            diagnosticReleaseRequired.motion=true;
            return native.startSteps();
          },8000);
          if(steps.started)activityEpoch++;
          else await recoverDiagnosticLane("motion");
        }
      } catch { await recoverDiagnosticLane("motion"); /* microphone remains independent */ }
    }
    if(cancelled()) return unavailable("Проверка микрофона отменена");
    if (!sensorsAllowed(getSettingsSnapshot())) return unavailable(SENSOR_MODE_BLOCKED);
    await withSensorAdmission(cancelled,()=>native.setInputPreference({preference:effectiveMicrophonePreference(getSettingsSnapshot())}),6000);
    if(cancelled()) return unavailable("Проверка микрофона отменена");
    if (!sensorsAllowed(getSettingsSnapshot())) {
      await recoverDiagnosticLane("motion");
      return unavailable(SENSOR_MODE_BLOCKED);
    }
    const r = await withSensorAdmission(cancelled,()=>{
      diagnosticReleaseRequired.microphone=true;
      return availability.yamnetIncluded?native.startAnalysis():native.startMicrophoneProbe();
    },12_000);
    if(cancelled()) return unavailable("Проверка микрофона отменена");
    if (!sensorsAllowed(getSettingsSnapshot())) {
      await stopNativeDiagnostics();
      return unavailable(SENSOR_MODE_BLOCKED);
    }
    if (r.started)ambientEpoch++;
    if (!r.started) {
      await stopNativeDiagnostics();
      return unavailable("Проверка микрофона не запущена");
    }
    return {ok:true,value:undefined};
    } catch(e) {
      // Serialization guarantees no newer diagnostic has started while the
      // failed operation still owns native capture. Clean both resources.
      await stopNativeDiagnostics();
      return safeError(e);
    } finally {
      // Covers a delayed native start resolving AFTER opt-out or a stop tap.
      // The queued stop will also run before any newer start is permitted.
      if (cancelled() || !sensorsAllowed(getSettingsSnapshot()))
        await stopNativeDiagnostics();
    }
  });
}
/** Independent step-detector test. It must never ask for microphone permission,
 * initialize AudioRecord, or create YAMNet inference resources. */
export function startStepOnlyDiagnostics(): Promise<Result> {
  if (!androidSensorsAvailable()) return Promise.resolve(unavailable("Шагомер доступен только в Android APK"));
  if (!sensorsAllowed(getSettingsSnapshot())) return Promise.resolve(unavailable(SENSOR_MODE_BLOCKED));
  ++liveMicCommand;++liveStepCommand;
  const epoch = ++diagnosticEpoch;
  return diagnosticOperations.enqueue(async ():Promise<Result> => {
    const cancelled = () => epoch !== diagnosticEpoch;
    if (cancelled() || !sensorsAllowed(getSettingsSnapshot()))
      return unavailable("Запуск шагомера отменён");
    try {
    // Step-only diagnostics never acquire the microphone. A previous
    // diagnostic step owner must be released before this new test.
    if(!await recoverDiagnosticLane("motion"))return releaseUnconfirmed();
    if(cancelled())return unavailable("Запуск шагомера отменён");
    const status = await withNativeDeadline(()=>native.status(),5000);
    if (cancelled()) return unavailable("Запуск шагомера отменён");
    if (!sensorsAllowed(getSettingsSnapshot())) return unavailable(SENSOR_MODE_BLOCKED);
    if (!status.stepsSupported) return unavailable("На устройстве отсутствует датчик шагов");
    const permission = await withSensorAdmission(cancelled,()=>native.requestActivity(),60_000);
    if (cancelled()) return unavailable("Запуск шагомера отменён");
    if (!sensorsAllowed(getSettingsSnapshot())) return unavailable(SENSOR_MODE_BLOCKED);
    if (!permission.granted)
      return {ok:false,code:"PERMISSION_DENIED",message:"Разрешите физическую активность для шагомера"};
    const result = await withSensorAdmission(cancelled,()=>{
      diagnosticReleaseRequired.motion=true;
      return native.startSteps();
    },8000);
    if(result.started)activityEpoch++;
    if (cancelled() || !sensorsAllowed(getSettingsSnapshot())) {
      await recoverDiagnosticLane("motion");
      return unavailable("Запуск шагомера отменён");
    }
    if(result.started)return {ok:true,value:undefined};
    await recoverDiagnosticLane("motion");
    return unavailable("Android не подтвердил запуск датчика шагов");
    } catch (e) {
      await stopNativeDiagnostics();
      return safeError(e);
    } finally {
      if (cancelled() || !sensorsAllowed(getSettingsSnapshot()))
        await stopNativeDiagnostics();
    }
  });
}

// A privacy opt-out or route leave may request STOP multiple times from
// AppShell, Settings and Diagnostics. Coalesce only overlapping STOP calls;
// never skip the next STOP after the previous request has settled.
let diagnosticsStopInFlight: Promise<void> | null = null;
export function stopSensorDiagnostics(): Promise<void> {
  ++diagnosticEpoch;++liveMicCommand;++liveStepCommand; // revoke pending START immediately, even for coalesced STOP
  if (!androidSensorsAvailable()) return Promise.resolve();
  if (diagnosticsStopInFlight) return diagnosticsStopInFlight;
  // Immediate STOP plus serialized final STOP protect against a delayed start
  // that arrives after the user leaves the screen.
  activeLiveCaptureEpoch=null;activeLiveStepEpoch=null;
  ambientEpoch++;activityEpoch++;
  // The early request cannot clear the final release requirement.
  void Promise.allSettled([diagnosticStop("microphone"),diagnosticStop("motion")]);
  const pending=diagnosticOperations.enqueue(stopNativeDiagnostics);
  diagnosticsStopInFlight=pending;
  void pending.finally(()=>{
    if (diagnosticsStopInFlight===pending) diagnosticsStopInFlight=null;
  }).catch(()=>{});
  return pending;
}
function subscribe<T>(event: "yamnet"|"step"|"stepCaptureEnded"|"sensorForegroundChanged"|"resourcePressure"|"analysisError"|"micLevel"|"audioRouteChanged", cb: (data:T)=>void):Unsubscribe {
  if (!androidSensorsAvailable()) return () => {};
  let closed = false;
  const unsubscribe = manageNativeListener(() => native.addListener(event, data=>{if(!closed) cb(data as T);}));
  return Object.assign(()=>{closed=true;unsubscribe();},{ready:unsubscribe.ready});
}
/** All registrations needed for this evidence stream must be confirmed. */
function combineSensorObservers(...subscriptions:Unsubscribe[]):Unsubscribe{
  const dispose=()=>{
    for(const unsubscribe of subscriptions){try{unsubscribe();}catch{/* release the others */}}
  };
  const ready=Promise.all(subscriptions.map(subscription=>subscription.ready??true))
    .then(results=>results.every(result=>result===true),()=>false);
  return Object.assign(dispose,{ready});
}
/** Guard diagnostic and live consumers against already queued native events.
 * All current Android builds stamp a physical-route generation. */
export function acceptMicEvidence(value:{timestamp?:unknown;routeGeneration?:unknown},
    floor:number,now:number,maxAge:number):boolean {
  return typeof value.timestamp==="number"&&Number.isSafeInteger(value.timestamp)&&
    value.timestamp<=now+1000&&now-value.timestamp<=maxAge&&
    typeof value.routeGeneration==="number"&&Number.isSafeInteger(value.routeGeneration)&&
    value.routeGeneration>=0&&value.routeGeneration>=floor;
}
function observeMicEvidence<T extends {timestamp:number;routeGeneration?:number}>(
    event:"yamnet"|"micLevel",maxAge:number,cb:(value:T)=>void,admitted?:(value:T)=>boolean):Unsubscribe {
  let floor=-1;
  const route=subscribe<{routeGeneration?:number}>("audioRouteChanged",value=>{
    const generation=value?.routeGeneration;
    if(typeof generation==="number"&&Number.isSafeInteger(generation)&&generation>=0)
      floor=Math.max(floor,generation);
  });
  const data=subscribe<T>(event,value=>{
    if(!value||!sensorsAllowed(getSettingsSnapshot())||
       (admitted&&!admitted(value))||!acceptMicEvidence(value,floor,Date.now(),maxAge))return;
    floor=Math.max(floor,value.routeGeneration!);
    cb(value);
  });
  return combineSensorObservers(data,route);
}
export function observeRawSound(cb:(sound:RawSound)=>void,admitted?:(sound:RawSound)=>boolean):Unsubscribe {
  return observeMicEvidence<RawSound>("yamnet",12000,value=>{
    if(typeof value.label!=="string"||!value.label.trim()||
       !Number.isFinite(value.confidence)||value.confidence<0||value.confidence>1||
       !["headsetMic","phoneMic","bluetoothMic"].includes(value.source))return;
    cb(value);
  },admitted);
}
export function observeMicrophoneLevel(cb:(level:{rms:number;timestamp:number;input:string})=>void):Unsubscribe {
  return observeMicEvidence<{rms:number;timestamp:number;input:string;routeGeneration?:number}>("micLevel",2000,value=>{
    if(Number.isFinite(value.rms)&&value.rms>=0&&value.rms<=1&&
       typeof value.input==="string"&&value.input.trim())cb(value);
  });
}
export function observeRawSteps(cb:(step:RawStep)=>void):Unsubscribe { return subscribe("step",cb); }
export function observeActualRouteChanges(cb:()=>void):Unsubscribe { return subscribe("audioRouteChanged",()=>cb()); }
export function observeSensorErrors(cb:(message:string)=>void):Unsubscribe {
  return subscribe<{message:string}>("analysisError",e=>cb(e.message));
}

/** Subscribe before reading the initial native state. The newest real
 * revision wins, including an event racing a slow snapshot. */
export function observeSensorForeground(cb:(foreground:boolean)=>void):Unsubscribe{
  let closed=false,floor=-1;
  const accept=(receipt:SensorForegroundReceipt):boolean=>{
    if(closed||!receipt||!Number.isSafeInteger(receipt.revision)||receipt.revision<=0||
      typeof receipt.foreground!=="boolean")return false;
    if(receipt.revision>floor){floor=receipt.revision;cb(receipt.foreground);}
    return true;
  };
  const subscription=subscribe<SensorForegroundReceipt>("sensorForegroundChanged",accept);
  const ready=Promise.resolve(subscription.ready??true).then(async registered=>{
    if(!registered||closed)return false;
    const state=await withNativeDeadline(()=>native.sensorForeground(),1500);
    return accept(state)&&!closed;
  }).catch(()=>false);
  return Object.assign(()=>{closed=true;subscription();},{ready});
}

/** Use real native data only. No microphone/sensor capture before an explicit Play/test action. */
export function installNativeSensorAdapters(): void {
  if (!androidSensorsAvailable()) return;
  const adapters: Partial<Adapters> = {
    permissions: {
      observeSensorForeground,
      microphone: async () => {
        const s=await sensorStatus();
        return s?{ok:true,value:s.microphoneGranted?"granted" as const:"prompt" as const}:unavailable("Нет данных о разрешении");
      },
      requestMicrophone: async () => {
        if(!sensorsAllowed(getSettingsSnapshot()))return unavailable(SENSOR_MODE_BLOCKED);
        try {
          const r=await native.requestMicrophone();
          if(!sensorsAllowed(getSettingsSnapshot()))return unavailable(SENSOR_MODE_BLOCKED);
          return {ok:true,value:r.granted?"granted" as const:"denied" as const};
        }
        catch(e){return safeError(e);}
      }
    },
    environment: {
      checkAvailability: async () => {
        const s=await sensorStatus();
        return s?.yamnetIncluded?{ok:true,value:undefined}:unavailable("Файл YAMNet отсутствует");
      },
      startCapture: () => {
        if (!sensorsAllowed(getSettingsSnapshot()))
          return Promise.resolve(unavailable(SENSOR_MODE_BLOCKED));
        // A diagnostic reserves both lanes. Ordinary live microphone
        // startup only owns its own lane and cannot stall independent motion.
        ++diagnosticEpoch;
        const epoch=++liveMicCommand;
        activeLiveCaptureEpoch=null;
        return diagnosticOperations.enqueueFor("microphone",async ():Promise<Result> => {
          const cancelled=()=>epoch!==liveMicCommand ||
            !sensorsAllowed(getSettingsSnapshot());
          if(cancelled())return unavailable("Запуск анализа отменён");
          let dispatched=false;
          const cleanupCancelled=()=>{
            activeLiveCaptureEpoch=null;
            ambientEpoch++;
            return cancelledSensorStart(()=>native.stopAnalysis(),"Запуск анализа отменён","microphone");
          };
          try {
            if(!await recoverDiagnosticLane("microphone"))return releaseUnconfirmed();
            if(cancelled())return unavailable("Запуск анализа отменён");
            const status=await withNativeDeadline(()=>native.status(),5000);
            if(cancelled())return unavailable("Запуск анализа отменён");
            if(!status.microphoneGranted)
              return {ok:false,code:"PERMISSION_DENIED" as const,
                message:"Разрешите микрофон при запуске музыки"};
            await withSensorAdmission(cancelled,()=>native.setInputPreference({
              preference:effectiveMicrophonePreference(getSettingsSnapshot()),
            }),6000);
            if(cancelled())return unavailable("Запуск анализа отменён");
            const result=await withSensorAdmission(cancelled,()=>{
              dispatched=true;
              diagnosticReleaseRequired.microphone=true;
              return native.startAnalysis();
            },12_000);
            if(cancelled())return await cleanupCancelled();
            if(!result.started)return await cancelledSensorStart(()=>native.stopAnalysis(),"Модель YAMNet недоступна","microphone");
            if(!validCaptureEpoch(result.captureEpoch)||result.captureEpoch<=lastEndedCaptureEpoch)
              throw Error("Android не подтвердил действующий сеанс микрофона");
            activeLiveCaptureEpoch=result.captureEpoch;
            admittedMicCommand=epoch;
            ambientEpoch++;
            const captureEpoch=result.captureEpoch;
            // No consent travels with an unconfirmed START. Only the
            // current live owner can enable the optional texture afterward.
            const textureAllowed=()=>{
              const s=getSettingsSnapshot();
              return !cancelled()&&activeLiveCaptureEpoch===captureEpoch&&
                admittedMicCommand===epoch&&s.useOfEnvironmentSounds==="mixProcessed"&&
                s.processedAmbientConsent===true&&!s.musicOnlyMode;
            };
            if(textureAllowed())void Promise.resolve().then(()=>{
              if(textureAllowed())return native.enableAmbientTexture({captureEpoch,
                extended:getSettingsSnapshot().processedAmbientExtendedConsent===true,
                transport:getSettingsSnapshot().processedAmbientTransportConsent===true});
              return undefined;
            }).catch(()=>undefined);
            return {ok:true as const,value:undefined};
          }catch(e){
            // Do not release an independent step stream, or issue a redundant
            // hardware STOP when the permission/dispatch gate prevented START.
            if(cancelled())return dispatched?await cleanupCancelled():unavailable("Запуск анализа отменён");
            activeLiveCaptureEpoch=null;
            ambientEpoch++;
            if(dispatched){
              const cleanup=await cancelledSensorStart(()=>native.stopAnalysis(),"Запуск анализа отменён","microphone");
              if(!cleanup.ok&&cleanup.code==="ERROR")return cleanup;
            }
            return safeError(e);
          }
        });
      },
      stopCapture: () => {
        ++diagnosticEpoch;++liveMicCommand;ambientEpoch++;
        activeLiveCaptureEpoch=null;
        // Do not wait for an old permission callback before telling Android
        // to release the microphone. The ordered stop below closes late starts.
        void Promise.resolve().then(()=>native.stopAnalysis()).catch(()=>undefined);
        return diagnosticOperations.enqueueFor("microphone",async ():Promise<Result> => {
          try {
            diagnosticReleaseRequired.microphone=true;
            const result=await withNativeDeadline(()=>native.stopAnalysis(),5000);
            if(result?.stopped===true)diagnosticReleaseRequired.microphone=false;
            return result?.stopped===true?{ok:true as const,value:undefined}:unavailable("Android не подтвердил остановку микрофона");
          }catch(e){return safeError(e);}
          finally{ambientEpoch++;}
        });
      },
      observeCaptureEnded: cb=>subscribe<{captureStopped?:boolean;captureEpoch?:number}>("audioRouteChanged",event=>{
        if(event?.captureStopped!==true||!validCaptureEpoch(event.captureEpoch))return;
        lastEndedCaptureEpoch=Math.max(lastEndedCaptureEpoch,event.captureEpoch);
        if(activeLiveCaptureEpoch!==event.captureEpoch)return;
        activeLiveCaptureEpoch=null;
        ambientEpoch++;
        cb();
      }),
      observeEnvironment: cb => {
        const stability=new AmbientStabilizer();
        const routeFence=new SoundRouteFence();
        let seenEpoch=ambientEpoch;
        const syncEpoch=()=>{
          if(seenEpoch!==ambientEpoch){
            seenEpoch=ambientEpoch;stability.reset();routeFence.reset();
          }
        };
        const unsubscribeRoute=subscribe<{routeGeneration?:number}>("audioRouteChanged",event=>{
          syncEpoch();
          if(routeFence.advanceGeneration(event.routeGeneration))stability.reset();
        });
        const unsubscribeSound=observeRawSound(e=>{
        if (!sensorsAllowed(getSettingsSnapshot())) {
          stability.reset();routeFence.reset();return;
        }
        syncEpoch();
        const age=Date.now()-e.timestamp;
        if(!Number.isSafeInteger(e.timestamp)||age< -1000||age>12000)return;
        // One physical Android mic route = one evidence stream. Different
        // headsets of the SAME type must still invalidate old observations.
        const route=routeFence.observe(e);
        if(route==="stale")return;
        if(route==="changed")stability.reset();
        const stable=stability.update(e);
        if (!stable) return;
        const mapped:EnvironmentEvent={label:stable.atmosphere,rawLabel:e.label,confidence:stable.confidence,timestamp:stable.timestamp,source:e.source};
        cb(mapped);
        },e=>activeLiveCaptureEpoch!==null&&e.captureEpoch===activeLiveCaptureEpoch&&admittedMicCommand===liveMicCommand);
        return combineSensorObservers(unsubscribeSound,unsubscribeRoute);
      },
    },
    activity: {
      startCapture:()=>{
        if(!sensorsAllowed(getSettingsSnapshot()))return Promise.resolve(unavailable(SENSOR_MODE_BLOCKED));
        ++diagnosticEpoch;
        const epoch=++liveStepCommand;
        activeLiveStepEpoch=null;
        return diagnosticOperations.enqueueFor("motion",async():Promise<Result>=>{
          const cancelled=()=>epoch!==liveStepCommand||!sensorsAllowed(getSettingsSnapshot());
          if(cancelled())return unavailable("Шагомер остановлен");
          let dispatched=false;
          const cleanupCancelled=()=>{
            activeLiveStepEpoch=null;
            activityEpoch++;
            return cancelledSensorStart(()=>native.stopSteps(),"Шагомер остановлен","motion");
          };
          try{
            if(!await recoverDiagnosticLane("motion"))return releaseUnconfirmed();
            if(cancelled())return unavailable("Шагомер остановлен");
            const status=await withNativeDeadline(()=>native.status(),5000);
            if(cancelled())return unavailable("Шагомер остановлен");
            if(!status.stepsSupported)return unavailable("Датчик шагов отсутствует");
            if(!status.activityGranted)return {ok:false,code:"PERMISSION_DENIED",message:"Физическая активность не разрешена"};
            const result=await withSensorAdmission(cancelled,()=>{
              dispatched=true;
              diagnosticReleaseRequired.motion=true;
              return native.startSteps();
            },8000);
            if(cancelled())return await cleanupCancelled();
            if(!result.started)return await cancelledSensorStart(()=>native.stopSteps(),"Датчик шагов не запущен","motion");
            if(!validCaptureEpoch(result.stepCaptureEpoch)||result.stepCaptureEpoch<=lastEndedStepEpoch)
              throw Error("Android не подтвердил действующий сеанс шагомера");
            activeLiveStepEpoch=result.stepCaptureEpoch;
            admittedStepCommand=epoch;
            activityEpoch++;
            return {ok:true,value:undefined};
          }catch(e){
            if(cancelled())return dispatched?await cleanupCancelled():unavailable("Шагомер остановлен");
            if(dispatched){
              const cleanup=await cancelledSensorStart(()=>native.stopSteps(),"Шагомер остановлен","motion");
              if(!cleanup.ok&&cleanup.code==="ERROR")return cleanup;
            }
            return safeError(e);
          }
        });
      },
      stopCapture:()=>{
        ++diagnosticEpoch;++liveStepCommand;activityEpoch++;
        activeLiveStepEpoch=null;
        // Movement release is independent of a slow microphone start or
        // permission callback. The ordered final STOP still closes a late START.
        void Promise.resolve().then(()=>native.stopSteps()).catch(()=>undefined);
        return diagnosticOperations.enqueueFor("motion",async():Promise<Result>=>{
          try{
            diagnosticReleaseRequired.motion=true;
            const result=await withNativeDeadline(()=>native.stopSteps(),5000);
            if(result?.stopped===true)diagnosticReleaseRequired.motion=false;
            return result?.stopped===true?{ok:true,value:undefined}:unavailable("Android не подтвердил остановку шагомера");
          }catch(e){return safeError(e);}
        });
      },
      observeCaptureEnded:cb=>subscribe<{stepCaptureEpoch?:number}>("stepCaptureEnded",event=>{
        if(!validCaptureEpoch(event?.stepCaptureEpoch))return;
        lastEndedStepEpoch=Math.max(lastEndedStepEpoch,event.stepCaptureEpoch);
        if(activeLiveStepEpoch!==event.stepCaptureEpoch)return;
        activeLiveStepEpoch=null;
        activityEpoch++;
        cb();
      }),
      observeWalkingRunningTransportRest: cb => {
        const pace=new StepPaceEstimator();
        let seenEpoch=activityEpoch;
        let latestEventAt=0;
        let policyKey="";
        const policy=()=>{
          const s=getSettingsSnapshot();
          return `${stepAccentPolicy(s)}:${s.speed<=-2}:${allowsIndependentStepPercussion(s)}`;
        };
        policyKey=policy();
        const stopPolicy=subscribeSettings(()=>{
          const next=policy();
          if(next===policyKey)return;
          policyKey=next;
          if(activeLiveStepEpoch!==null)sendStepAccent(activeLiveStepEpoch,0,0,0);
        });
        const observed=observeRawSteps(e=>{
        if (!sensorsAllowed(getSettingsSnapshot())) {
          activityEpoch++;pace.reset();latestEventAt=0;return;
        }
        if(seenEpoch!==activityEpoch){seenEpoch=activityEpoch;pace.reset();latestEventAt=0;}
        if(activeLiveStepEpoch===null||e?.stepCaptureEpoch!==activeLiveStepEpoch||admittedStepCommand!==liveStepCommand)return;
        const age=Date.now()-e.timestamp;
        if(!Number.isSafeInteger(e.timestamp)||age< -1000||age>4500||e.timestamp<=latestEventAt)return;
        latestEventAt=e.timestamp;
        if(e.discontinuity===true||pace.hasDiscontinuity(e.timestamp)){
          pace.reset();
          // Invalidate the director's previous cadence immediately. Unknown
          // is not a fabricated rest or transport classification.
          cb({activity:"unknown",confidence:0,timestamp:e.timestamp});
          if(activeLiveStepEpoch!==null)sendStepAccent(activeLiveStepEpoch,0,0,0);
        }
        if(e.stepObserved===false)return;
        const rate=pace.ingest(e.timestamp);
        if(rate.activity!=="unknown"){
          const s=getSettingsSnapshot(),strength=stepAccentPolicy(s);
          const halfTime=s.speed<=-2&&rate.bpm>125;
          const bpm=Math.round(Math.min(180,Math.max(55,halfTime?rate.bpm/2:rate.bpm)));
          if(strength>0&&activeLiveStepEpoch!==null&&age>=0&&age<=1200)
            sendStepAccent(activeLiveStepEpoch,e.timestamp,bpm,strength,halfTime);
          cb({activity:rate.activity,confidence:rate.confidence,bpm:rate.bpm,timestamp:e.timestamp});
        }
        });
        const dispose=()=>{stopPolicy();observed();};
        return observed.ready?Object.assign(dispose,{ready:observed.ready}):dispose;
      },
    },
    performance: {
      observeResourcePressure:cb=>subscribe<{reason?:string}>("resourcePressure",event=>{
        if(event?.reason==="thermal"||event?.reason==="memory")cb();
      }),
      snapshot: async () => {
        try {const r=await withNativeDeadline(()=>native.performanceSnapshot(),4000);return {ok:true,value:{...(r.ramMb === undefined?{}:{ramMb:r.ramMb}),...(r.battery===undefined?{}:{battery:r.battery}),elapsedSec:r.elapsedSec}};}
        catch(e){return safeError(e);}
      },
      applyBatteryMode:async(mode)=>{
        try{
          const configured=await withNativeDeadline(()=>native.setBatteryMode({mode}),5000);
          return configured.configured&&configured.mode===mode?{ok:true,value:undefined}:unavailable("Режим нагрузки не подтверждён Android");
        }catch(e){return safeError(e);}
      },
    },
    router: {
      currentActualMicrophone:async()=>{
        try {const r=await withNativeDeadline(()=>native.actualMicrophone(),4000);return r.active&&r.routeConfirmed===true?{ok:true,value:{name:r.name,kind:r.kind}}:unavailable("Фактический маршрут микрофона пока не подтверждён");}
        catch(e){return safeError(e);}
      },
      verifyActualRoute:async()=>{
        try {const r=await withNativeDeadline(()=>native.actualMicrophone(),4000);return r.active&&r.routeConfirmed===true?{ok:true,value:{input:r.name,output:r.output}}:unavailable("Фактический вход Android пока не подтверждён");}
        catch(e){return safeError(e);}
      },
      chooseBestSupportedRoute:async(signal)=>{
        let detach=()=>{};
        try {
          if(signal?.aborted)return unavailable("Переключение микрофона отменено");
          if(!sensorsAllowed(getSettingsSnapshot()))return unavailable(SENSOR_MODE_BLOCKED);
          const preference=effectiveMicrophonePreference(getSettingsSnapshot());
          const command=++routeSelectionCommand,micCommand=liveMicCommand;
          const revoked=()=>signal?.aborted===true||command!==routeSelectionCommand||micCommand!==liveMicCommand||
            !sensorsAllowed(getSettingsSnapshot())||effectiveMicrophonePreference(getSettingsSnapshot())!==preference;
          const selected=await withSensorAdmission(revoked,()=>native.setInputPreference({preference}),6000);
          const notConfirmed=()=>unavailable("Предпочтение сохранено, фактический маршрут ещё не подтверждён");
          if(revoked()||selected.selected!==preference)return notConfirmed();
          // The preference receipt precedes physical Android rerouting.
          // Verify the actual active recorder within ONE four-second budget,
          // without restarting the microphone or accepting an old route.
          const deadline=performance.now()+4000;
          // Only the observation is read-only. Keep the preceding mutable
          // preference command ordered, but release a cancelled read wait
          // immediately without granting evidence from its late result.
          const cancelledRead=new Promise<null>(resolve=>{
            const abort=()=>resolve(null);
            signal?.addEventListener("abort",abort,{once:true});
            detach=()=>signal?.removeEventListener("abort",abort);
            if(signal?.aborted)abort();
          });
          for(;;){
            const left=Math.floor(deadline-performance.now());
            if(revoked()||left<1)return notConfirmed();
            const actual=await Promise.race([withSensorAdmission(revoked,()=>native.actualMicrophone(),left),cancelledRead]);
            if(!actual||revoked()||performance.now()>=deadline||!actual.active)return notConfirmed();
            if(actual.routeConfirmed===true&&(preference==="auto"||actual.inputCategory===preference))
              return {ok:true,value:undefined};
            const delay=Math.floor(Math.min(150,deadline-performance.now()));
            if(delay<1)return notConfirmed();
            let timer:ReturnType<typeof setTimeout>|undefined;
            try{
              await Promise.race([new Promise<void>(resolve=>{timer=setTimeout(resolve,delay);}),cancelledRead]);
            }finally{if(timer!==undefined)clearTimeout(timer);}
          }
        }
        catch(e){return safeError(e);}
        finally{detach();}
      },
      observeInputOutputChanges:cb=>{
        // Live capture termination has its own epoch-matched observer.
        // A delayed STOP from an older recorder is not a new route change.
        let floor=-1;
        return subscribe<{captureStopped?:boolean;routeGeneration?:number}>("audioRouteChanged",event=>{
          if(!event||event.captureStopped===true)return;
          const generation=event.routeGeneration;
          if(typeof generation==="number"&&Number.isSafeInteger(generation)&&generation>=0){
            if(generation<=floor)return;
            floor=generation;
          }
          cb();
        });
      },
    }
  };
  registerAdapters(adapters);
}
export const ATMOSPHERE_RU: Record<Atmosphere,string> = {
  rain:"Дождь", traffic:"Транспорт", nature:"Природа", indoor:"Помещение", quiet:"Тишина", unknown:"Обстановка не определена"
};
