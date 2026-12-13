import { describe, it, expect } from "vitest";
import { MusicControlPlanner } from "../lib/sw/music-control";
import { DEFAULT_SETTINGS } from "../lib/sw/settings";
import { INITIAL_POLICY, transitionAudioPolicy } from "../lib/sw/session-policy";

describe("real-world signals to future music directives", () => {
  it("requires confirmed environment, never prompts full regeneration for single transient", () => {
    const p = new MusicControlPlanner();
    expect(p.observeAmbient({atmosphere:"rain",confidence:.2,timestamp:1000},DEFAULT_SETTINGS)).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,1000).regenerate).toBe(false);
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:2000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,2000).regenerate).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,2001).regenerate).toBe(false);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:3000},DEFAULT_SETTINGS)).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,3000).atmosphere).toBe("rain");
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:25000},DEFAULT_SETTINGS)).toBe(true);
  });
  it("expires missing YAMNet environment instead of issuing old musical instructions",()=>{
    const p=new MusicControlPlanner();
    const s={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({
      ...x,enabled:x.id==="rain-soft",
    }))};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:1000},s)).toBe(true);
    expect(p.plan(s,1001).directorEffects).toContain("soften-arrangement");
    expect(p.plan(s,31000).atmosphere).toBe("rain");
    const old=p.plan(s,31001);
    expect(old.atmosphere).toBe("unknown");
    expect(old.directorEffects).not.toContain("soften-arrangement");
    expect(old.regenerate).toBe(false);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:35000},s)).toBe(true);
    expect(p.plan(s,35000).atmosphere).toBe("traffic");
  });
  it("accepts a new confirmed scene after expiry even inside weak-mode cooldown",()=>{
    const p=new MusicControlPlanner(),s={...DEFAULT_SETTINGS,environmentReaction:"weak" as const};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:1000},s)).toBe(true);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.95,timestamp:32000},s)).toBe(true);
    expect(p.plan(s,32000).atmosphere).toBe("traffic");
  });
  it("reacquires the same scene after silence but never restores an older callback",()=>{
    const p=new MusicControlPlanner(),s=DEFAULT_SETTINGS;
    p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:1000},s);
    expect(p.plan(s,1000).regenerate).toBe(true);
    expect(p.plan(s,32000).atmosphere).toBe("unknown");
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.95,timestamp:900},s)).toBe(false);
    expect(p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:33000},s)).toBe(true);
    expect(p.plan(s,33000).regenerate).toBe(true);
  });
  it("locking an expired baseline does not resurrect its old weather",()=>{
    const p=new MusicControlPlanner();
    p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:1000},DEFAULT_SETTINGS);
    expect(p.plan(DEFAULT_SETTINGS,32000).atmosphere).toBe("unknown");
    p.setAtmosphereLock(true);
    expect(p.plan(DEFAULT_SETTINGS,32001).atmosphere).toBe("unknown");
  });
  it("keeps 60+ seconds of continuously verified rain without expensive repeated regeneration",()=>{
    const p=new MusicControlPlanner();
    const settings={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({
      ...x,enabled:x.id==="rain-soft",
    }))};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:1000},settings)).toBe(true);
    expect(p.plan(settings,1000).regenerate).toBe(true);
    for(let at=11000;at<=71000;at+=10000) {
      expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:at},settings)).toBe(false);
      const plan=p.plan(settings,at);
      expect(plan.atmosphere).toBe("rain");
      expect(plan.directorEffects).toContain("soften-arrangement");
      expect(plan.regenerate).toBe(false);
    }
    expect(p.plan(settings,101001).atmosphere).toBe("unknown");
    expect(p.plan(settings,101001).regenerate).toBe(false);
  });
  it("does not regenerate stale scenes that have never been consumed",()=>{
    const p=new MusicControlPlanner();
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:1000},DEFAULT_SETTINGS)).toBe(true);
    const stale=p.plan(DEFAULT_SETTINGS,32000);
    expect(stale.atmosphere).toBe("unknown");
    expect(stale.regenerate).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,32001).regenerate).toBe(false);
  });
  it("discards old ambient callbacks so weather never moves backwards in time",()=>{
    const p=new MusicControlPlanner();
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:20000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:1000},DEFAULT_SETTINGS)).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,21000).atmosphere).toBe("rain");
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:45000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,45000).atmosphere).toBe("traffic");
  });
  it("rejects out-of-order evidence even after a cooldown-suppressed observation",()=>{
    const p=new MusicControlPlanner();
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:1000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:19000},DEFAULT_SETTINGS)).toBe(false);
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:18000},DEFAULT_SETTINGS)).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,31001).atmosphere).toBe("unknown");
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:32000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,32000).atmosphere).toBe("traffic");
  });
  it("uses the same confidence threshold while locked and rejects impossible dates",()=>{
    const p=new MusicControlPlanner();
    const s={...DEFAULT_SETTINGS,environmentReaction:"weak" as const};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:1000},s)).toBe(true);
    p.setAtmosphereLock(true);
    expect(p.observeAmbient({atmosphere:"rain",confidence:.7,timestamp:30000},s)).toBe(false);
    p.setAtmosphereLock(false);
    expect(p.plan(s,31001).atmosphere).toBe("unknown");
    expect(p.observeAmbient({atmosphere:"rain",confidence:1,timestamp:8.64e15+1},s)).toBe(false);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.95,timestamp:37000},s)).toBe(true);
  });
  it("weak mode requires stronger confidence and longer gap between scene changes",()=>{
    const p=new MusicControlPlanner();
    const weak={...DEFAULT_SETTINGS,environmentReaction:"weak" as const};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.7,timestamp:1000},weak)).toBe(false);
    expect(p.observeAmbient({atmosphere:"rain",confidence:.85,timestamp:2000},weak)).toBe(true);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:30000},weak)).toBe(false);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.9,timestamp:38000},weak)).toBe(true);
    const fast=new MusicControlPlanner(),strong={...DEFAULT_SETTINGS,environmentReaction:"strong" as const};
    expect(fast.observeAmbient({atmosphere:"rain",confidence:.6,timestamp:1000},strong)).toBe(true);
    expect(fast.observeAmbient({atmosphere:"traffic",confidence:.6,timestamp:13500},strong)).toBe(true);
  });
  it("honors slow composition tempo when walking or running fast", () => {
    const p = new MusicControlPlanner();
    expect(p.observePace({bpm:180,confidence:.9,timestamp:1000})).toBe(true);
    const x=p.plan({...DEFAULT_SETTINGS,speed:-3},1000);
    expect(x.tempoBpm).toBe(64);
    expect(x.stepPulseBpm).toBe(90);
    expect(x.gainCeiling).toBe(.85);
  });
  it("does not infer rest from missing steps; ignores stale pace", () => {
    const p=new MusicControlPlanner();
    expect(p.plan(DEFAULT_SETTINGS,1000).activity).toBe("unknown");
    expect(p.observePace({bpm:105,confidence:.8,timestamp:1000})).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,8000).stepPulseBpm).toBeNull();
    expect(p.plan(DEFAULT_SETTINGS,8000).activity).toBe("unknown");
  });
  it("rejects broken and impossible sensor confidence instead of triggering step reactions",()=>{
    const planner=new MusicControlPlanner();
    for(const confidence of [Number.NaN,Number.POSITIVE_INFINITY,-1,1.01]){
      expect(planner.observePace({bpm:120,confidence,timestamp:1000})).toBe(false);
    }
    for(const timestamp of [0,-1000,1.5,Number.POSITIVE_INFINITY,8.64e15+1]){
      expect(planner.observePace({bpm:120,confidence:.95,timestamp})).toBe(false);
    }
    expect(planner.plan(DEFAULT_SETTINGS,1000).stepPulseBpm).toBeNull();
    expect(planner.observePace({bpm:120,confidence:.95,timestamp:1000})).toBe(true);
    expect(planner.plan(DEFAULT_SETTINGS,1000).stepPulseBpm).toBe(120);
  });
  it("accepts genuine 250-step sprint cadence as future percussion evidence",()=>{
    const p=new MusicControlPlanner();
    expect(p.observePace({bpm:250,confidence:.9,timestamp:1000})).toBe(true);
    const result=p.plan(DEFAULT_SETTINGS,1000);
    expect(result.activity).toBe("running");
    expect(result.stepPulseBpm).toBe(180); // musical accents remain bounded
  });
  it("does not blend fresh steps with an obsolete pace after a long pause", () => {
    const p = new MusicControlPlanner();
    expect(p.observePace({bpm:80,confidence:.9,timestamp:1000})).toBe(true);
    expect(p.observePace({bpm:175,confidence:.9,timestamp:12000})).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,12000).stepPulseBpm).toBe(175);
    expect(p.observePace({bpm:95,confidence:.9,timestamp:11000})).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,12000).stepPulseBpm).toBe(175);
  });
  it("removes percussion immediately after a real sensor discontinuity and ignores late steps",()=>{
    const p=new MusicControlPlanner();
    expect(p.observePace({bpm:140,confidence:.9,timestamp:1000})).toBe(true);
    expect(p.invalidatePace(1200)).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,1201).stepPulseBpm).toBeNull();
    expect(p.observePace({bpm:150,confidence:.9,timestamp:1100})).toBe(false);
    expect(p.observePace({bpm:85,confidence:.9,timestamp:1300})).toBe(true);
    expect(p.invalidatePace(1250)).toBe(false);
    expect(p.plan(DEFAULT_SETTINGS,1300).stepPulseBpm).toBe(85);
  });
  it("rejects non-integral ambient timestamps before they corrupt evidence ordering",()=>{
    const p=new MusicControlPlanner();
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:1000.5},DEFAULT_SETTINGS)).toBe(false);
    expect(p.observeAmbient({atmosphere:"quiet",confidence:.9,timestamp:1000},DEFAULT_SETTINGS)).toBe(true);
    expect(p.plan(DEFAULT_SETTINGS,1001).atmosphere).toBe("quiet");
  });
  it("locks atmosphere while allowing step percussion instructions", () => {
    const p=new MusicControlPlanner();
    p.setAtmosphereLock(true);
    expect(p.observeAmbient({atmosphere:"rain",confidence:1,timestamp:1000},DEFAULT_SETTINGS)).toBe(false);
    p.observePace({bpm:110,confidence:.8,timestamp:1000});
    const s={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({...x,enabled:x.id==="steps-drums"}))};
    const x=p.plan(s,1000);
    expect(x.atmosphere).toBe("unknown");
    expect(x.directorEffects).toContain("accent-step-percussion");
    expect(x.regenerate).toBe(false);
  });
  it("does not reuse old YAMNet weather or step cadence after toggling music-only privacy",()=>{
    const p=new MusicControlPlanner();
    const rule={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({...x,enabled:x.id==="rain-soft"}))};
    expect(p.observeAmbient({atmosphere:"rain",confidence:.95,timestamp:1000},rule)).toBe(true);
    expect(p.observePace({bpm:120,confidence:.9,timestamp:1000})).toBe(true);
    const before=p.plan(rule,1001);
    expect(before.atmosphere).toBe("rain");
    expect(before.stepPulseBpm).toBe(120);
    const disabled=p.plan({...rule,musicOnlyMode:true},1002);
    expect(disabled.atmosphere).toBe("unknown");
    expect(disabled.stepPulseBpm).toBeNull();
    expect(disabled.directorEffects).not.toContain("soften-arrangement");
    // No new live sensor callback: the old data MUST remain cleared.
    const resumed=p.plan(rule,1003);
    expect(resumed.atmosphere).toBe("unknown");
    expect(resumed.stepPulseBpm).toBeNull();
    expect(resumed.regenerate).toBe(false);
    expect(p.observeAmbient({atmosphere:"traffic",confidence:.95,timestamp:1100},rule)).toBe(true);
    expect(p.plan(rule,1101).atmosphere).toBe("traffic");
  });
  it("keeps explicit manual atmosphere lock after privacy revocation",()=>{
    const p=new MusicControlPlanner();
    p.setAtmosphereLock(true);
    p.plan({...DEFAULT_SETTINGS,musicOnlyMode:true},2000);
    expect(p.plan(DEFAULT_SETTINGS,2001).lockedAtmosphere).toBe(true);
    expect(p.observeAmbient({atmosphere:"rain",confidence:1,timestamp:2002},DEFAULT_SETTINGS)).toBe(false);
    p.setAtmosphereLock(false);
    expect(p.observeAmbient({atmosphere:"rain",confidence:1,timestamp:2003},DEFAULT_SETTINGS)).toBe(true);
  });
  it("music-only mode does not capture or use environment events in control plan", () => {
    const p=new MusicControlPlanner();
    p.observeAmbient({atmosphere:"rain",confidence:1,timestamp:2000},DEFAULT_SETTINGS);
    const x=p.plan({...DEFAULT_SETTINGS,musicOnlyMode:true,useOfEnvironmentSounds:"mixProcessed"},2000);
    expect(x.atmosphere).toBe("unknown");
    expect(x.allowProcessedAmbientAudio).toBe(false);
    expect(x.regenerate).toBe(false);
    expect(x.stepPulseBpm).toBeNull();
  });
  it("ignores wind/insects for bird melody without recent bird evidence",()=>{
    const p=new MusicControlPlanner();
    const settings={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(x=>({
      ...x,enabled:x.id==="birds-melody",
    }))};
    expect(p.observeAmbient({atmosphere:"nature",confidence:.9,timestamp:1000},settings)).toBe(true);
    expect(p.plan(settings,1100).directorEffects).not.toContain("brighter-melody");
    expect(p.observeConfirmedBird(2000)).toBe(true);
    expect(p.plan(settings,2001).directorEffects).toContain("brighter-melody");
    expect(p.plan(settings,12001).directorEffects).not.toContain("brighter-melody");
    expect(p.observeAmbient({atmosphere:"rain",confidence:.9,timestamp:25000},settings)).toBe(true);
    expect(p.plan(settings,25001).directorEffects).not.toContain("brighter-melody");
  });
  it("Studio quiet-sparse director rule uses confirmed Silence, not absence of steps",()=>{
    const planner=new MusicControlPlanner();
    const s={...DEFAULT_SETTINGS,directorRules:DEFAULT_SETTINGS.directorRules.map(r=>({
      ...r,enabled:r.id==="quiet-sparse",
    }))};
    expect(planner.plan(s,5000).directorEffects).not.toContain("sparser-arrangement");
    expect(planner.observeAmbient({atmosphere:"quiet",confidence:.9,timestamp:6000},s)).toBe(true);
    const plan=planner.plan(s,6000);
    expect(plan.atmosphere).toBe("quiet");
    expect(plan.directorEffects).toContain("sparser-arrangement");
    expect(plan.regenerate).toBe(true);
    expect(planner.plan({...s,musicOnlyMode:true},6001).directorEffects).not.toContain("sparser-arrangement");
    const disabled={...s,directorRules:s.directorRules.map(x=>({...x,enabled:false}))};
    expect(planner.plan(disabled,6002).directorEffects).not.toContain("sparser-arrangement");
  });
  it("weak steps still receive quiet accents rather than being disabled",()=>{
    const p=new MusicControlPlanner();p.observePace({bpm:90,confidence:.8,timestamp:1000});
    const weak=p.plan({...DEFAULT_SETTINGS,stepsInfluence:"weak"},1000);
    const active=p.plan({...DEFAULT_SETTINGS,stepsInfluence:"active"},1000);
    expect(weak.stepPulseBpm).toBe(90);
    expect(weak.stepAccentStrength).toBeLessThan(active.stepAccentStrength);
  });
});
describe("audio interruption safety rules",()=>{
  it("calls never autostart a session the user had stopped",()=>{
    const s=transitionAudioPolicy(INITIAL_POLICY,"call-start",true).state;
    expect(transitionAudioPolicy(s,"call-end",true).action).toBe("none");
  });
  it("call resumes only if previously playing and allowed",()=>{
    const a=transitionAudioPolicy(INITIAL_POLICY,"user-play",true);
    const b=transitionAudioPolicy(a.state,"call-start",true);
    expect(b.action).toBe("pause");
    expect(transitionAudioPolicy(b.state,"call-end",false).action).toBe("none");
    expect(transitionAudioPolicy(b.state,"call-end",true).action).toBe("play");
  });
  it("duplicate call notification never cancels an eligible automatic resume",()=>{
    const playing=transitionAudioPolicy(INITIAL_POLICY,"user-play",true).state;
    const first=transitionAudioPolicy(playing,"call-start",true);
    const duplicate=transitionAudioPolicy(first.state,"call-start",true);
    expect(duplicate.action).toBe("none");
    expect(duplicate.state.resumeAfterCall).toBe(true);
    expect(transitionAudioPolicy(duplicate.state,"call-end",true).action).toBe("play");
  });
  it("repeated audio focus losses preserve resume only until a user pause",()=>{
    const playing=transitionAudioPolicy(INITIAL_POLICY,"user-play",true).state;
    const first=transitionAudioPolicy(playing,"audio-focus-loss",true);
    const again=transitionAudioPolicy(first.state,"audio-focus-loss",true);
    expect(again.state.resumeAfterFocus).toBe(true);
    expect(transitionAudioPolicy(again.state,"audio-focus-gain",true).action).toBe("play");
    const userPaused=transitionAudioPolicy(again.state,"user-pause",true).state;
    expect(transitionAudioPolicy(userPaused,"audio-focus-gain",true).action).toBe("none");
  });
  it("manual pause during a call suppresses auto resume",()=>{
    const a=transitionAudioPolicy(INITIAL_POLICY,"user-play",true).state;
    const b=transitionAudioPolicy(a,"call-start",true).state;
    const c=transitionAudioPolicy(b,"user-pause",true).state;
    expect(transitionAudioPolicy(c,"call-end",true).action).toBe("none");
  });
  it("headset unplug does not silently switch to speaker",()=>{
    const a=transitionAudioPolicy(INITIAL_POLICY,"user-play",true).state;
    const b=transitionAudioPolicy(a,"headset-disconnected",true);
    expect(b.action).toBe("pause");
    expect(transitionAudioPolicy(b.state,"audio-focus-gain",true).action).toBe("none");
  });
  it("focus resume requires preceding playback",()=>{
    expect(transitionAudioPolicy(INITIAL_POLICY,"audio-focus-gain",true).action).toBe("none");
    const a=transitionAudioPolicy(INITIAL_POLICY,"user-play",true).state;
    const b=transitionAudioPolicy(a,"audio-focus-loss",true);
    expect(b.action).toBe("pause");
    expect(transitionAudioPolicy(b.state,"audio-focus-gain",true).action).toBe("play");
  });
});

it("distinguishes confirmed wind from generic nature and revokes it with sensor evidence",()=>{
  const p=new MusicControlPlanner(),s=DEFAULT_SETTINGS;
  p.observeAmbient({atmosphere:"nature",confidence:.95,timestamp:1000},s);
  expect(p.plan(s,1000).directorEffects).not.toContain("wind-air");
  expect(p.observeConfirmedWind(2000)).toBe(true);
  expect(p.plan(s,2000).directorEffects).toContain("wind-air");
  expect(p.plan(s,2000).directorEffects).not.toContain("brighter-melody");
  expect(p.plan(s,12001).directorEffects).not.toContain("wind-air");
  p.invalidateAmbient();
  expect(p.plan(s,12002).directorEffects).not.toContain("wind-air");
});

it("anchors request phase to actual fresh step time and revokes it with pace evidence",()=>{
  const planner=new MusicControlPlanner();
  const s={...DEFAULT_SETTINGS,activityMode:"auto" as const};
  expect(planner.observePace({bpm:120,confidence:.95,timestamp:1000})).toBe(true);
  expect(planner.plan(s,1000).stepPulsePhase).toBe(0);
  expect(planner.plan(s,1125).stepPulsePhase).toBe(.25);
  expect(planner.plan(s,1250).stepPulsePhase).toBe(.5);
  expect(planner.plan(s,1500).stepPulsePhase).toBe(0);
  expect(planner.plan({...s,activityMode:"rest"},1250).stepPulsePhase).toBeUndefined();
  expect(planner.plan(s,5501).stepPulsePhase).toBeUndefined();
  expect(planner.invalidatePace(6000)).toBe(true);
  expect(planner.plan(s,6000).stepPulsePhase).toBeUndefined();
  expect(planner.observePace({bpm:160,confidence:.95,timestamp:7000})).toBe(true);
  expect(planner.plan({...s,speed:-2},7375).stepPulsePhase).toBe(.5);
  expect(planner.plan({...s,musicOnlyMode:true},7375).stepPulsePhase).toBeUndefined();
});
