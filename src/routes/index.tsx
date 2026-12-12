import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Heart, SkipBack, SkipForward, Play, Pause, Download, History, Undo2, Lock, Radio, CloudRain, Footprints, Bus, Music2, Activity,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getAdapters, withTimeout, type SessionState, type ClipMeta } from "@/lib/sw/engine";
import { notify } from "@/lib/sw/notify";
import { effectiveDirections, useSettings, getSettingsSnapshot } from "@/lib/sw/settings";
import { genreNameById } from "@/lib/sw/catalog";
import { StatusBadge } from "@/components/sw/ui";
import type {FirstSoundStage} from "@/lib/sw/continuous-midi-scores";
import { cn } from "@/lib/utils";
import { currentStoredPlayback } from "@/lib/sw/native-music-library";
import { latestRealClip, previousRealClip, nextRealClip } from "@/lib/sw/stored-clips";
import { verifiedWavProgress, wavTimestamp, type WavProgress } from "@/lib/sw/wav-progress";
import { observeRawSound, observeRawSteps, observeMicrophoneLevel, sensorStatus, getNativePerformanceSnapshot } from "@/lib/sw/native-sensors";
import { significantPlayerHealthAlerts } from "@/lib/sw/device-health";
import { HISTORY_DISK_SCAN_TIMEOUT_MS } from "@/lib/sw/history-loading";
import { PlaybackEventOrder, reconcileHistoryPlayback } from "@/lib/sw/history-wav-seek";
import { AmbientStabilizer, StepPaceEstimator, type Atmosphere } from "@/lib/sw/environment-smoothing";
import { SoundRouteFence } from "@/lib/sw/sound-route-fence";
import {primaryPlayerAction,primaryPlayerShowsPause,runPlayerPrimary} from "@/lib/sw/player-primary-command";
import {canReturnToLive,playStoredAfterLiveRelease,returnToLive} from "@/lib/sw/player-handoff";
import {createMusicCatalogRefresh,observeMusicCatalogChanges,trackMusicCatalogMutation} from "@/lib/sw/music-catalog-refresh";
import {normalizeHistoryClips} from "@/lib/sw/history-metadata";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Player — SoundWorld AR" },
      { name: "description", content: "Плеер адаптивной инструментальной музыки SoundWorld AR." },
      { property: "og:title", content: "Player — SoundWorld AR" },
      { property: "og:description", content: "Плеер адаптивной инструментальной музыки." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Player,
});

const STATE_LABEL: Record<SessionState, string> = {
  IDLE: "Готово", PREPARING: "Создание музыки…", LIVE: "Живая музыка", PAUSED: "Пауза", HISTORY: "Воспроизведение из истории",
  RESERVE: "Резервный фрагмент", RECOVERING: "Восстановление…", ERROR: "Ошибка", UNAVAILABLE: "Движок не подключён",
};

function Player() {
  const s = useSettings();
  const [state, setState] = useState<SessionState>("IDLE");
  const [startupStage,setStartupStage]=useState<FirstSoundStage|null>(null);
  const [hasPlayed,setHasPlayed]=useState(false);
  const [playError,setPlayError]=useState<string|null>(null);
  const [busy, setBusy] = useState(false);
  const [recentClips,setRecentClips]=useState<ClipMeta[]>([]);
  const [storedPlayback,setStoredPlayback]=useState<{state:"playing"|"paused"|"stopped"|"preparing";clipId:string}>({state:"stopped",clipId:""});
  const busyRef = useRef(false);
  const playbackOrder = useRef(new PlaybackEventOrder());
  const [health,setHealth]=useState<Awaited<ReturnType<typeof getNativePerformanceSnapshot>>>(null);
  const [wavProgress,setWavProgress]=useState<WavProgress|null>(null);
  const [seekDraft,setSeekDraft]=useState<number|null>(null);
  useEffect(()=>setSeekDraft(null),[storedPlayback.clipId]);
  const [lastEnvironment,setLastEnvironment] = useState<{kind:Atmosphere;at:number}|null>(null);
  const [lastActivity,setLastActivity] = useState<{kind:"walking"|"running";at:number}|null>(null);
  const [microphone,setMicrophone] = useState<{active:boolean;input:string;at:number}>({active:false,input:"",at:0});
  // A privacy-mode switch must destroy displayed evidence, not just hide it.
  // Otherwise switching analysis back on could briefly reveal an old mic scene.
  useEffect(()=>{
    if(s.musicOnlyMode){
      setLastEnvironment(null);
      setLastActivity(null);
      setMicrophone({active:false,input:"",at:0});
    }
  },[s.musicOnlyMode]);

  useEffect(() => getAdapters().engine.observeEngineState((next,failureMessage)=>{
    setState(next);
    if(next==="IDLE"||next==="ERROR"||next==="UNAVAILABLE")setHasPlayed(false);
    if(failureMessage){setPlayError(failureMessage);notify.error(failureMessage);}
    else if(next!=="ERROR"&&next!=="UNAVAILABLE")setPlayError(null);
  }), []);
  useEffect(()=>getAdapters().engine.observeStartupStage?.(stage=>{
    if(stage!==null)setHasPlayed(false);
    setStartupStage(stage);
  }),[]);
  useEffect(()=>getAdapters().engine.observePlaybackState(position=>{
    if(!position.clipId&&Number.isFinite(position.positionSec)&&position.positionSec>0)setHasPlayed(true);
  }),[]);
  useEffect(()=>{
    let mounted=true,reading=false;
    const refresh=()=>{
      if(reading)return;
      reading=true;
      void getNativePerformanceSnapshot().then(x=>{if(mounted)setHealth(x)}).finally(()=>{reading=false});
    };
    refresh();
    // Only while the Player page is open. Android readings, not invented
    // temperatures or inferred battery states; no notifications or mic use.
    const timer=window.setInterval(refresh,20_000);
    return ()=>{mounted=false;window.clearInterval(timer)};
  },[]);
  useEffect(()=>{
    const lib=getAdapters().library;
    let mounted=true;
    // Subscribe before recovery: a confirmed generation completion may
    // arrive while the first catalog read is still pending.
    const refresh=createMusicCatalogRefresh(async isCurrent=>{
      const r=await withTimeout(lib.listJourney(),HISTORY_DISK_SCAN_TIMEOUT_MS);
      if(isCurrent()&&r.ok)setRecentClips(normalizeHistoryClips(r.value).clips);
    });
    const offCommitted=observeMusicCatalogChanges(()=>{void refresh.request();});
    // Recover completed WAVs whose catalog update was interrupted by a crash.
    void (async()=>{
      await withTimeout(lib.recoverLocalMetadata(),HISTORY_DISK_SCAN_TIMEOUT_MS);
      if(mounted)await refresh.request();
    })();
    const revision=playbackOrder.current.snapshot();
    void currentStoredPlayback().then(x=>{
      if(mounted && playbackOrder.current.accepts(revision) && x)setStoredPlayback(x);
    });
    const off=lib.observeStoredPlayback(v=>{
      if(mounted){
        playbackOrder.current.onNativeEvent();
        setStoredPlayback(v);
        if(v.error)notify.error(v.error);
      }
    });
    return ()=>{mounted=false;offCommitted();refresh.dispose();off()};
  },[]);
  useEffect(()=>{
    if(storedPlayback.state==="stopped"){
      setWavProgress(null);
      return;
    }
    let active=true,reading=false;
    const refresh=async()=>{
      if(reading)return;
      reading=true;
      const revision=playbackOrder.current.snapshot();
      try {
        const status=await currentStoredPlayback();
        if(!active || !playbackOrder.current.accepts(revision) || !status)return;
        const changed=reconcileHistoryPlayback(storedPlayback,status);
        if(changed) {
          setStoredPlayback(previous=>
            previous.state===storedPlayback.state && previous.clipId===storedPlayback.clipId
              ? changed : previous);
          return;
        }
        if(status.clipId===storedPlayback.clipId) {
          setWavProgress(verifiedWavProgress(status.positionMs,status.durationMs));
        }
      } finally {reading=false;}
    };
    void refresh();
    const interval=window.setInterval(()=>void refresh(),1000);
    return ()=>{active=false;window.clearInterval(interval)};
  },[storedPlayback.state,storedPlayback.clipId]);
  useEffect(()=>{
    const stabilizer=new AmbientStabilizer();
    const pace=new StepPaceEstimator();
    const routeFence=new SoundRouteFence();
    let mounted=true;
    void sensorStatus().then(s=>{if(mounted&&s?.recording)setMicrophone({active:true,input:s.actualInput,at:Date.now()})});
    const offSound=observeRawSound(event=>{
      if(getSettingsSnapshot().musicOnlyMode){
        routeFence.reset();
        stabilizer.reset();
        return;
      }
      // Distinct hardware devices may share "headsetMic". Only the native
      // per-route generation can prevent mixing their YAMNet confirmations.
      const route=routeFence.observe(event);
      if(route==="stale")return;
      if(route==="changed"){
        stabilizer.reset();
        setLastEnvironment(null);
      }
      const stable=stabilizer.update(event);
      if(stable)setLastEnvironment({kind:stable.atmosphere,at:Date.now()});
    });
    const offSteps=observeRawSteps(event=>{
      if(getSettingsSnapshot().musicOnlyMode)return;
      const next=pace.ingest(event.timestamp);
      if(next.activity!=="unknown")setLastActivity({kind:next.activity,at:Date.now()});
    });
    // The native audio meter can emit many times per second. Its only Player
    // purpose is an active/inactive label: throttle React updates to 1 Hz.
    let lastMicUiAt=0;
    const offMicrophone=observeMicrophoneLevel(event=>{
      if(getSettingsSnapshot().musicOnlyMode)return;
      const now=Date.now();
      if(now-lastMicUiAt<1000)return;
      lastMicUiAt=now;
      setMicrophone({active:true,input:event.input,at:now});
    });
    // Never show old sensor readings as if detection was still active.
    const interval=window.setInterval(()=>{
      const now=Date.now();
      setLastEnvironment(x=>x&&now-x.at>7000?null:x);
      setLastActivity(x=>x&&now-x.at>5000?null:x);
      setMicrophone(x=>x.active&&now-x.at>5000?{active:false,input:"",at:0}:x);
    },3000);
    return ()=>{mounted=false;routeFence.reset();stabilizer.reset();pace.reset();offSound();offSteps();offMicrophone();window.clearInterval(interval)};
  },[]);

  const run = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return; // debounce rapid taps
    busyRef.current = true;
    setBusy(true);
    try { await fn(); } catch(e) { notify.error(e instanceof Error?e.message:"Ошибка команды"); } finally { busyRef.current = false; setBusy(false); }
  };

  const { engine, library } = getAdapters();
  const live = state === "LIVE";
  const latestClip = latestRealClip(recentClips);
  const primaryAction=primaryPlayerAction(state,storedPlayback,latestClip?.id);
  const primaryPause=primaryPlayerShowsPause(primaryAction);
  const storedNavigation=storedPlayback.state!=="stopped"||state==="UNAVAILABLE";
  const canReturn=canReturnToLive(state,storedPlayback);
  // A playing WAV that is not yet in the catalog must never let Heart or
  // Export target a different, older file while the refresh is pending.
  const currentClip = storedPlayback.clipId?latestRealClip(recentClips.filter(c=>c.id===storedPlayback.clipId)):latestClip;
  const knownSelection=!storedPlayback.clipId||currentClip!==null;
  const previousClip = knownSelection?previousRealClip(recentClips,storedPlayback.clipId):null;
  const nextClip = knownSelection?nextRealClip(recentClips,storedPlayback.clipId):null;
  const hasClip = !!currentClip; // only real, verified and completed files
  // Hide any cached sensor display immediately when user enables the
  // no-analysis privacy mode, not five seconds after the last callback.
  const visibleEnvironment = s.musicOnlyMode ? null : lastEnvironment;
  const visibleActivity = s.musicOnlyMode ? null : lastActivity;
  const visibleMicrophone = !s.musicOnlyMode && microphone.active;
  const healthWarnings = significantPlayerHealthAlerts(health);

  const onPlay = () => run(async () => {
    const receipt=await runPlayerPrimary(primaryAction,engine,library,s,currentStoredPlayback,storedPlayback.clipId,latestClip?.id);
    // Primary transport status is shown by actual engine state, not an admission toast.
    if(!receipt.result.ok){setPlayError(receipt.result.message);notify.error(receipt.result.message);}
  });
  const onNext = () => run(async () => {
    if(storedNavigation){
      if(!nextClip) return;
      notify.result(await playStoredAfterLiveRelease(engine,library,nextClip.id),"Воспроизведение следующего сохранённого WAV");
    } else {
      notify.result(await withTimeout(engine.requestNextVariation(s)),"Запрошена новая вариация");
    }
  });
  const commitSeek = () => {
    if(seekDraft===null || !wavProgress || !storedPlayback.clipId)return;
    const positionMs=seekDraft,clipId=storedPlayback.clipId;
    setSeekDraft(null);
    void run(async()=>notify.result(await withTimeout(library.seekStoredClip(clipId,positionMs)),"Перемотка WAV запрошена"));
  };
  const onHeart = () => run(async () => {
    if(!currentClip)return;
    const favorite=!currentClip.favorite;
    const r=await withTimeout(trackMusicCatalogMutation(library.markFavorite(currentClip.id,favorite),true));
    if(r.ok)setRecentClips(prev=>prev.map(c=>c.id===currentClip.id?{...c,favorite}:c));
    if(r.ok)notify.saved("Избранное обновлено");else notify.result(r,"");
  });
  const onExport = () => run(async () => {
    if(!currentClip)return;
    // The native MediaStore read-back may hash up to two minutes of WAV.
    // The old 5-second timeout falsely reported export failures and invited
    // duplicate user taps even when Android completed the file correctly.
    const r = await withTimeout(trackMusicCatalogMutation(library.exportRealAudio(currentClip.id)),120_000);
    if (r.ok)notify.saved("Файл сохранён на телефон"); else notify.result(r, "");
  });

  const dirs = effectiveDirections(s);
  const genreSummary = s.allowedAllGenres
    ? "Все жанры"
    : dirs.filter((d) => !d.includes("-")).map((d) => genreNameById[d]).slice(0, 2).join(", ") ||
      dirs.slice(0, 2).map((d) => genreNameById[d]).join(", ");

  return (
    <div className="sw-player flex flex-col px-3">
      <div className="sticky top-0 z-20 -mx-3 flex items-center justify-between gap-2 border-b border-border/40 bg-background/95 px-3 pb-1.5 pt-safe backdrop-blur-md">
        <span className="font-display text-[10px] tracking-[0.22em] text-muted-foreground">SOUNDWORLD AR</span>
        <Link to="/history" className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[11px] font-semibold hover:bg-secondary">
          <History className="size-4 text-primary" /> История и избранное
        </Link>
      </div>

      {/* Cover: decorative illustration, not AI album art */}
      <div className="sw-player-cover relative mt-2 w-full overflow-hidden rounded-2xl bg-cover-art shadow-card" role="img" aria-label="Декоративная обложка, не созданная ИИ">
        <div className="absolute left-1/2 top-1/2 size-36 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/10 animate-breathe" />
        <div className="absolute left-1/2 top-1/2 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/15" />
        <div className="absolute left-1/2 top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-background/40 backdrop-blur-sm" />
        <span className="absolute bottom-2 right-3 text-[10px] text-foreground/60">иллюстрация</span>
      </div>

      <div className="mt-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">Живая музыка</h1>
          <p className="truncate text-xs text-muted-foreground">{genreSummary} · настроение {s.mood > 0 ? `+${s.mood}` : s.mood}</p>
        </div>
        <StatusBadge tone={state==="UNAVAILABLE"||state==="ERROR"?"amber":"blue"} announce>
          {storedPlayback.state==="playing"?"Воспроизведение WAV":storedPlayback.state==="paused"?"Пауза WAV":storedPlayback.state==="preparing"?"Подготовка WAV…":state==="PREPARING"&&hasPlayed?"Буферизация…":STATE_LABEL[state]}
        </StatusBadge>
      </div>

      {state==="PREPARING"&&storedPlayback.state==="stopped"&&
        <p role="status" className="mt-1 text-xs" style={{color:"#b7ddfa"}}>
          {hasPlayed?"Звук уже воспроизводился. Ожидание следующей порции музыки.":startupStage?`Этап: ${startupStage}. Музыка ещё не звучит.`:"Подготовка звука…"}
        </p>}
      {playError&&<p role="alert" className="mt-2 rounded-lg p-2 text-xs"
        style={{color:"#ffd5a0",backgroundColor:"#38251a",border:"1px solid #9d6b38"}}>{playError}</p>}
      {healthWarnings.length>0 && <section role="status" aria-label="Состояние устройства Android"
        className="mt-2 rounded-xl border border-warning/40 p-2 text-xs">
        {healthWarnings.map(w=><p key={w.id}
          className={w.severity==="critical"?"text-destructive":"text-warning"}>
          {w.message}
        </p>)}
      </section>}

      {/* Mic activity: truthful inactive state */}
      <div className="mt-2 flex min-h-9 items-center gap-2 rounded-lg border border-dashed border-border px-3 text-xs text-muted-foreground">
        <Activity className="size-4" />
        <div className="h-px flex-1 bg-border" />
        <span>{visibleMicrophone ? `Микрофон: ${microphone.input || "активен"}` : "Микрофон выключен — нет сигнала"}</span>
      </div>

      <div className="mt-2 flex items-center justify-between">
        <button aria-label="В избранное (сердце)" aria-pressed={currentClip?.favorite??false} disabled={busy || !hasClip} onClick={onHeart} className="grid size-11 place-items-center rounded-full text-muted-foreground hover:text-heart">
          <Heart className={cn("size-5",currentClip?.favorite&&"fill-current text-rose-500")} />
        </button>
        <button aria-label="Предыдущий фрагмент" disabled={busy || !previousClip || state==="RECOVERING" || storedPlayback.state==="preparing"} onClick={() => void run(async()=>{
          if(!previousClip)return;
          notify.result(await playStoredAfterLiveRelease(engine,library,previousClip.id),"Воспроизведение предыдущего фрагмента");
        })} className="grid size-11 place-items-center rounded-full text-foreground disabled:opacity-35">
          <SkipBack className="size-5" fill="currentColor" />
        </button>
        <button aria-label={primaryPause ? "Пауза" : "Играть"} disabled={busy||primaryAction==="blocked"} onClick={onPlay} className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-play transition-transform active:scale-95 disabled:opacity-70">
          {primaryPause ? <Pause className="size-6" fill="currentColor" /> : <Play className="ml-1 size-6" fill="currentColor" />}
        </button>
        <button aria-label={storedNavigation?"Следующий сохранённый фрагмент":"Следующая вариация"} disabled={busy||state==="RECOVERING"||storedPlayback.state==="preparing"||(storedNavigation&&!nextClip)} onClick={onNext} className="grid size-11 place-items-center rounded-full text-foreground">
          <SkipForward className="size-5" fill="currentColor" />
        </button>
        <button aria-label="Сохранить на телефон" disabled={busy || !hasClip} onClick={onExport} className="grid size-11 place-items-center rounded-full text-muted-foreground hover:text-foreground">
          <Download className="size-5" />
        </button>
      </div>
      {wavProgress && storedPlayback.state!=="stopped" &&
        <div className="mt-1.5 space-y-1" aria-label="Фактическая длительность сохранённого WAV">
          <input type="range" aria-label="Перемотать сохранённый WAV"
            min={0} max={wavProgress.durationMs} step={1000}
            value={seekDraft??wavProgress.positionMs}
            onChange={e=>setSeekDraft(Number(e.target.value))}
            onPointerUp={commitSeek} onKeyUp={commitSeek} onBlur={commitSeek}
            disabled={busy||storedPlayback.state==="preparing"}
            className="w-full accent-primary" />
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>{wavTimestamp(wavProgress.positionMs)}</span>
            <span>{wavTimestamp(wavProgress.durationMs)}</span>
          </div>
        </div>}
      {!hasClip && <p className="mt-1 text-center text-xs text-muted-foreground">Предыдущих фрагментов пока нет</p>}
      {state==="UNAVAILABLE" && hasClip &&
        <p className="mt-1 text-center text-xs text-muted-foreground">Если музыкальный движок недоступен, Play воспроизведёт последний настоящий WAV.</p>}

      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {[
          { icon: Undo2, label: "Отменить смену атмосферы", enabled:live, fn: () => withTimeout(engine.undoAtmosphereChange()) },
          { icon: Lock, label: "Сохранить / отпустить атмосферу", enabled:live&&!!engine.toggleAtmosphereLock, fn: () => withTimeout(engine.toggleAtmosphereLock?.()??Promise.resolve({ok:false as const,code:"UNAVAILABLE" as const,message:"Команда недоступна"})) },
          { icon: Radio, label: "Вернуться к живой музыке", enabled:canReturn, fn: () => returnToLive(engine,library,s,currentStoredPlayback) },
        ].map((a) => (
          <button
            key={a.label}
            disabled={busy || !a.enabled}
            aria-disabled={!a.enabled}
            onClick={() => run(async () => notify.result(await a.fn(), a.label))}
            className={cn("flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border border-border bg-surface px-1 py-1.5 text-center text-[10px] leading-tight", !a.enabled && "opacity-55")}
          >
            <a.icon className="size-4 text-primary" /> {a.label}
          </button>
        ))}
      </div>

      <section aria-labelledby="compass" className="mt-2 rounded-xl border border-border bg-surface p-2.5">
        <div className="flex items-center justify-between">
          <h2 id="compass" className="text-sm font-semibold">Музыкальный компас</h2>
          <StatusBadge tone={visibleEnvironment||visibleActivity?"blue":"amber"} dot>
            {s.musicOnlyMode?"Без анализа":visibleEnvironment||visibleActivity?"Есть данные":visibleMicrophone?"Слушает":"Нет сигнала"}
          </StatusBadge>
        </div>
        <ul className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
          {[
            { icon: CloudRain, label: "Дождь", v: visibleEnvironment?.kind==="rain"?"Обнаружен":"нет данных" },
            { icon: Footprints, label: "Ходьба", v: visibleActivity?.kind==="walking"?"Обнаружена":visibleActivity?.kind==="running"?"Бег":"нет данных" },
            { icon: Bus, label: "Транспорт", v: visibleEnvironment?.kind==="traffic"?"Обнаружен":"нет данных" },
            { icon: Music2, label: "Жанр", v: genreSummary || "—" },
          ].map((f) => (
            <li key={f.label} className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background/50 px-2 py-1.5">
              <f.icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">{f.label}</span>
              <span className="ml-auto min-w-0 truncate text-muted-foreground">{f.v}</span>
            </li>
          ))}
        </ul>
        {s.musicOnlyMode && <p className="mt-3 text-xs text-muted-foreground">Включён режим «Без анализа окружения».</p>}
      </section>
      <div className="h-2" />
    </div>
  );
}
