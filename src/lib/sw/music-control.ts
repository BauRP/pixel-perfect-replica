/**
 * Deterministic control signals for a FUTURE streaming music generator/DSP.
 * This module NEVER outputs sound or claims that Magenta is running.
 * All inputs must be confirmed real events from the native sensors.
 */
import type { Settings } from "./settings";
import type { Atmosphere, StableAmbientEvent } from "./environment-smoothing";

export type ActivityEstimate = { bpm: number; confidence: number; timestamp: number };
export interface ControlPlan {
  atmosphere: Atmosphere;
  tempoBpm: number; // requested composition tempo, NOT playback-rate manipulation
  stepPulseBpm: number | null; // separate accent layer; does not speed up source music
  /** Fraction of a pulse since the latest confirmed step at request snapshot. */
  stepPulsePhase?: number;
  stepAccentStrength: number; // weak/normal/active affect intensity, not sensor availability
  mood: number;
  activity: "walking" | "running" | "unknown";
  density: number; // 0..1, no playback-volume changes
  transitionMs: number;
  regenerate: boolean;
  lockedAtmosphere: boolean;
  directorEffects: string[];
  allowProcessedAmbientAudio: boolean;
  gainCeiling: 0.85; // limiter setting for eventual audio runtime, NOT a claim of real limiting
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const transitions = { smooth: 8000, fast: 2800, auto: 4800 } as const;
// A measured atmosphere is an expiring sensor observation, not a persistent
// claim about the environment. The user may stop YAMNet while music continues.
const AMBIENT_EVIDENCE_MAX_AGE_MS = 30_000;

export class MusicControlPlanner {
  private atmosphere: Atmosphere = "unknown";
  private locked = false;
  private lastMajorChangeAt = -Infinity;
  private lastAmbientEvidenceAt = -Infinity;
  private lastAmbientObservationAt = -Infinity;
  private lastPace: ActivityEstimate | null = null;
  private lastPaceEventAt = -Infinity;
  private regenerationDue = false;
  private birdVerifiedAt = 0;
  private windVerifiedAt = 0;
  private previousAtmosphere:{atmosphere:Atmosphere;evidenceAt:number}|null=null;

  /** Undo one confirmed scene change, not an invented or expired observation. */
  undoAtmosphereChange(settings:Settings,now:number):boolean {
    this.expireAmbient(now);
    const previous=this.previousAtmosphere;
    if(settings.musicOnlyMode||this.locked||!previous||this.atmosphere==="unknown"||
       !Number.isSafeInteger(now)||now<previous.evidenceAt||now-previous.evidenceAt>AMBIENT_EVIDENCE_MAX_AGE_MS||
       now<this.lastAmbientEvidenceAt||now-this.lastAmbientEvidenceAt>AMBIENT_EVIDENCE_MAX_AGE_MS)return false;
    this.previousAtmosphere=null;
    this.atmosphere=previous.atmosphere;
    this.lastAmbientEvidenceAt=previous.evidenceAt; // Never renew old sensor evidence.
    this.lastMajorChangeAt=now; // Respect cooldown after the explicit command.
    this.birdVerifiedAt=0;
    this.windVerifiedAt=0;
    this.regenerationDue=true;
    return true;
  }

  setAtmosphereLock(value: boolean) { this.locked = value; }
  get isAtmosphereLocked():boolean {return this.locked;}
  /** Physical input changed: old microphone evidence is no longer valid.
   * An explicit atmosphere lock remains a user choice, not a fresh reading. */
  invalidateAmbient():void {
    this.previousAtmosphere=null;
    this.lastAmbientEvidenceAt=-Infinity;
    this.lastAmbientObservationAt=-Infinity;
    this.lastMajorChangeAt=-Infinity;
    this.birdVerifiedAt=0;
    this.windVerifiedAt=0;
    this.regenerationDue=false;
    if(!this.locked)this.atmosphere="unknown";
  }
  /** Consent revocation invalidates every sensor-derived planning signal.
   * Keep the user's explicit atmosphere lock selection, but never replay
   * an earlier environment or step rate when analysis is re-enabled. */
  private clearSensorEvidence():void {
    this.previousAtmosphere=null;
    this.atmosphere="unknown";
    this.lastPace=null;
    this.lastPaceEventAt=-Infinity;
    this.lastMajorChangeAt=-Infinity;
    this.lastAmbientEvidenceAt=-Infinity;
    this.lastAmbientObservationAt=-Infinity;
    this.regenerationDue=false;
    this.birdVerifiedAt=0;
    this.windVerifiedAt=0;
  }
  /** Confirmed bird-only YAMNet evidence, never generic wind/nature. */
  observeConfirmedBird(timestamp:number):boolean {
    if(this.atmosphere!=="nature"||!Number.isSafeInteger(timestamp)||
       timestamp<=0||timestamp<=this.birdVerifiedAt||
       timestamp<this.lastMajorChangeAt)return false;
    this.birdVerifiedAt=timestamp;
    return true;
  }
  /** Wind is distinct from birds; only a confirmed specific classifier label qualifies. */
  observeConfirmedWind(timestamp:number):boolean {
    if(this.atmosphere!=="nature"||!Number.isSafeInteger(timestamp)||timestamp<=0||
       timestamp<=this.windVerifiedAt||timestamp<this.lastMajorChangeAt)return false;
    this.windVerifiedAt=timestamp;
    return true;
  }
  /** Expiry is a transition back to the baseline, not merely a display
   * filter. Preserve the observation ordering fence across this transition. */
  private expireAmbient(now:number):void {
    if(this.locked||!Number.isSafeInteger(now)||now-this.lastAmbientEvidenceAt<=AMBIENT_EVIDENCE_MAX_AGE_MS)return;
    this.previousAtmosphere=null;
    this.atmosphere="unknown";
    this.lastAmbientEvidenceAt=-Infinity;
    this.lastMajorChangeAt=-Infinity;
    this.birdVerifiedAt=0;
    this.windVerifiedAt=0;
    this.regenerationDue=false;
  }
  observeAmbient(input: StableAmbientEvent, settings: Settings): boolean {
    if (settings.musicOnlyMode) {
      this.clearSensorEvidence();
      return false;
    }
    if (input.atmosphere === "unknown") return false;
    const threshold = settings.environmentReaction==="weak" ? .8 : settings.environmentReaction==="strong" ? .53 : .65;
    if (!Number.isFinite(input.confidence) || input.confidence > 1 || input.confidence < threshold ||
        !Number.isSafeInteger(input.timestamp) || input.timestamp <= 0 ||
        input.timestamp > 8.64e15 || input.timestamp <= this.lastAmbientObservationAt) return false;
    // Record a confirmed observation even when cooldown/lock prevents a
    // scene change. An older callback must never refresh the previous scene.
    this.expireAmbient(input.timestamp);
    this.lastAmbientObservationAt=input.timestamp;
    if(this.locked){
      if(input.atmosphere===this.atmosphere)this.lastAmbientEvidenceAt=input.timestamp;
      return false;
    }
    // A new CONFIRMED window from the same scene refreshes its validity,
    // but must never force a full AI recomposition.
    if (input.atmosphere === this.atmosphere) {
      this.lastAmbientEvidenceAt=input.timestamp;
      return false;
    }
    // At least 20s before another full AI composition request; micro-adjustments do not use this.
    const minimumMajorInterval = settings.environmentReaction==="weak" ? 35000 :
      settings.environmentReaction==="strong" ? 12000 : 20000;
    if (this.atmosphere !== "unknown" && input.timestamp - this.lastMajorChangeAt < minimumMajorInterval) return false;
    this.previousAtmosphere=this.atmosphere!=="unknown"&&Number.isSafeInteger(this.lastAmbientEvidenceAt)
      ?{atmosphere:this.atmosphere,evidenceAt:this.lastAmbientEvidenceAt}:null;
    this.atmosphere = input.atmosphere;
    if(input.atmosphere!=="nature"){this.birdVerifiedAt=0;this.windVerifiedAt=0;}
    this.lastMajorChangeAt = input.timestamp;
    this.lastAmbientEvidenceAt = input.timestamp;
    this.regenerationDue = true;
    return true;
  }
  /** Explicit stop invalidates pace even within the same millisecond as its last event. */
  revokePaceEvidence(now:number):void {
    this.lastPace=null;
    if(Number.isSafeInteger(now)&&now>0)this.lastPaceEventAt=Math.max(this.lastPaceEventAt,now);
  }
  /** A real sensor discontinuity or confirmed rest/transport invalidates
   * old step percussion immediately; late samples cannot restore it. */
  invalidatePace(timestamp:number):boolean {
    if(!Number.isSafeInteger(timestamp)||timestamp<=0||timestamp>8.64e15||
       timestamp<=this.lastPaceEventAt)return false;
    this.lastPaceEventAt=timestamp;
    this.lastPace=null;
    return true;
  }
  observePace(input: ActivityEstimate): boolean {
    // Do not accept NaN/Infinity or an impossible sensor confidence as
    // evidence of real steps. A value over 1 previously passed the threshold.
    if (!Number.isSafeInteger(input.timestamp) || input.timestamp <= 0 ||
        input.timestamp > 8.64e15 || !Number.isFinite(input.bpm) ||
        !Number.isFinite(input.confidence) ||
        input.confidence < 0.55 || input.confidence > 1 ||
        input.bpm < 40 || input.bpm > 300) return false;
    if (input.timestamp <= this.lastPaceEventAt) return false;
    // An old cadence is not evidence for the user's new walking speed.
    // After a long sensor gap, adopt the fresh measured pace without blending
    // it with the rate from before a pause or stopped walk.
    const recent = this.lastPace && input.timestamp - this.lastPace.timestamp <= 4500;
    const bpm = recent ? this.lastPace!.bpm * .7 + input.bpm * .3 : input.bpm;
    this.lastPace = { ...input, bpm };
    this.lastPaceEventAt=input.timestamp;
    return true;
  }
  plan(settings: Settings, now: number): ControlPlan {
    if (settings.musicOnlyMode) this.clearSensorEvidence();
    else this.expireAmbient(now);
    const tempoBpm = 94 + clamp(settings.speed, -3, 3) * 10;
    const fresh = !settings.musicOnlyMode && this.lastPace && now >= this.lastPace.timestamp &&
      now - this.lastPace.timestamp <= 4500 ? this.lastPace : null;
    const basePulse = fresh && settings.activityMode !== "rest" &&
      settings.activityMode !== "transport" ? fresh.bpm : null;
    // Respect deliberate slow tempo even while the listener is running:
    // step accents may be HALF-TIME, without retiming the generated music.
    const halfTime = basePulse !== null && settings.speed <= -2 && basePulse > 125;
    const stepPulseBpm = basePulse === null ? null :
      Math.round(clamp(halfTime ? basePulse / 2 : basePulse, 55, 180));
    // Use actual elapsed time from the last accepted hardware step, not an
    // invented phase zero. This is the request clock, not Android output clock.
    const stepPulsePhase=stepPulseBpm!==null&&fresh&&Number.isSafeInteger(now)?
      ((now-fresh.timestamp)*stepPulseBpm/60_000)%1:undefined;
    const activity = settings.musicOnlyMode ? "unknown" :
      settings.activityMode === "running" ? "running" : settings.activityMode === "walking" ? "walking" :
      settings.activityMode === "rest" || settings.activityMode === "transport" ? "unknown" :
      !fresh ? "unknown" : fresh.bpm >= 145 ? "running" : "walking";
    const stepStrength = settings.stepsInfluence === "weak" ? .12 :
      settings.stepsInfluence === "active" ? .6 : .32;
    const density = clamp(.36 + Math.max(0, settings.mood) * .035 +
      (activity === "running" && basePulse!==null ? .11 : 0) * stepStrength / .32, .25, .7);
    const ambientFresh = !settings.musicOnlyMode &&
      Number.isSafeInteger(now) && Number.isSafeInteger(this.lastAmbientEvidenceAt) &&
      this.lastAmbientEvidenceAt > 0 && now >= this.lastAmbientEvidenceAt &&
      now - this.lastAmbientEvidenceAt <= AMBIENT_EVIDENCE_MAX_AGE_MS;
    // Old YAMNet scenes must not keep affecting arrangement after analysis
    // ends or Bluetooth switches. Do not synthesize a new "quiet" observation.
    const env: Atmosphere = !settings.musicOnlyMode && (ambientFresh || this.locked)
      ? this.atmosphere : "unknown";
    const directorEffects: string[] = [];
    const enabled = new Set(settings.directorRules.filter(x=>x.enabled).map(x=>x.id));
    if (stepPulseBpm !== null && enabled.has("steps-drums")) directorEffects.push("accent-step-percussion");
    if (env === "rain" && enabled.has("rain-soft")) directorEffects.push("soften-arrangement");
    if (env === "traffic" && enabled.has("transport-pads")) directorEffects.push("deeper-pads");
    if (env === "nature" && enabled.has("birds-melody") &&
        this.birdVerifiedAt>0 && now>=this.birdVerifiedAt &&
        now-this.birdVerifiedAt<=10000) directorEffects.push("brighter-melody");
    // Wind uses the general environment reaction setting, not the bird rule.
    if (env==="nature"&&this.windVerifiedAt>0&&now>=this.windVerifiedAt&&
        now-this.windVerifiedAt<=10000) directorEffects.push("wind-air");
    if (env === "quiet" && enabled.has("quiet-sparse")) directorEffects.push("sparser-arrangement");
    const regenerate = ambientFresh && !this.locked && this.regenerationDue;
    this.regenerationDue = false;
    return {
      atmosphere: env, tempoBpm, stepPulseBpm,
      ...(stepPulsePhase!==undefined?{stepPulsePhase}:{}),
      stepAccentStrength: stepStrength,
      mood: settings.mood,
      activity, density, transitionMs: transitions[settings.atmosphereTransition],
      regenerate, lockedAtmosphere: this.locked,
      directorEffects, allowProcessedAmbientAudio: !settings.musicOnlyMode &&
        settings.useOfEnvironmentSounds === "mixProcessed",
      gainCeiling: .85,
    };
  }
  reset() {
    this.clearSensorEvidence();
    this.locked=false;
  }
}
