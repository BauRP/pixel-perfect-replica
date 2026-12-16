package kz.soundworld.ar;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.AudioTimestamp;
import android.media.AudioDeviceInfo;
import android.media.AudioRouting;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.PowerManager;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Real 48kHz stereo PCM output sink for a future LOCAL generative model.
 * It cannot create music. It does NOT generate dummy samples or begin playback
 * unless real PCM has been submitted. The source must be a user-initiated session.
 */
public final class SoundWorldPlaybackService extends Service {
  public static final String ACTION_START = "kz.soundworld.ar.AUDIO_START";
  public static final String ACTION_PAUSE = "kz.soundworld.ar.AUDIO_PAUSE";
  public static final String ACTION_STOP = "kz.soundworld.ar.AUDIO_STOP";
  private static final String CHANNEL = "soundworld_music";
  private static final String EXTRA_SESSION = "soundworld.session";
  // PendingIntents may outlive the process that allocated a numeric session ID.
  private static final String EXTRA_PROCESS = "soundworld.process";
  private static final String PROCESS_ID = java.util.UUID.randomUUID().toString();
  public static final String EXTRA_START_REQUEST = "soundworld.start_request";
  private static final AtomicInteger START_REQUEST = new AtomicInteger();
  private volatile int activeStartRequest = 0;
  // A reservation covers the gap before Android calls onCreate/onStartCommand.
  // A fresh Play must never adopt or invalidate an existing service or writer.
  private static int pendingStartRequest=0;
  // A failed foreground promotion can disappear before the WebView polls.
  // Keep one immutable failure receipt, scoped to its exact START request.
  private static final class StartupFailure {
    final int request; final String reason;
    StartupFailure(int request,String reason){this.request=request;this.reason=reason;}
  }
  private static volatile StartupFailure startupFailure;
  private static void recordStartupFailure(int request,String reason){
    if(currentStartRequest(request))startupFailure=new StartupFailure(request,reason);
  }
  static void appendStartupFailure(com.getcapacitor.JSObject result){
    StartupFailure failure=startupFailure;
    if(failure!=null&&currentStartRequest(failure.request)){
      result.put("failedStartRequestId",failure.request);
      result.put("startFailure",failure.reason);
    }
  }
  private static long pendingStartDeadline=0;
  private static final long START_RESERVATION_TIMEOUT_MS=15_000L;
  private static void clearStartReservation(){
    pendingStartRequest=0;pendingStartDeadline=0;
  }
  // Called under the class monitor. An abandoned intent cannot reserve the
  // process forever, or become valid again when Android finally delivers it.
  private static void expireStartReservation(){
    if(pendingStartRequest!=0&&SystemClock.elapsedRealtime()>=pendingStartDeadline){
      START_REQUEST.compareAndSet(pendingStartRequest,pendingStartRequest+1);
      clearStartReservation();
    }
  }
  public static synchronized int reserveStartRequest(){
    expireStartReservation();
    if(active!=null||hasOutputOwner()||pendingStartRequest!=0)return 0;
    pendingStartRequest=START_REQUEST.incrementAndGet();
    startupFailure=null;
    pendingStartDeadline=SystemClock.elapsedRealtime()+START_RESERVATION_TIMEOUT_MS;
    return pendingStartRequest;
  }
  private static synchronized void consumeStartReservation(int request){
    expireStartReservation();
    if(pendingStartRequest==request)clearStartReservation();
  }
  public static synchronized void revokeStartRequests(){
    clearStartReservation();
    START_REQUEST.incrementAndGet();
  }
  public static synchronized boolean revokeStartupRequest(int request){
    if(request<=0||!START_REQUEST.compareAndSet(request,request+1))return false;
    if(pendingStartRequest==request)clearStartReservation();
    return true;
  }
  // Activity destruction can revoke only its still-undelivered reservation.
  // An already admitted background music service remains independent.
  public static synchronized void revokePendingStartupRequest(int request){
    if(request>0&&pendingStartRequest==request)revokeStartupRequest(request);
  }
  public int startRequestId(){return activeStartRequest;}
  private static boolean currentStartRequest(int request){
    return request>0&&request==START_REQUEST.get();
  }
  private static final int NOTIFICATION_ID = 412;
  private static volatile SoundWorldPlaybackService active;
  // Session IDs are monotonically increasing for the lifetime of the process.
  // A late PCM packet from an interrupted session cannot play after restart.
  private static final AtomicInteger NEXT_SESSION_ID = new AtomicInteger();
  // Android can create a new Service before the previous writer has fully
  // returned from AudioTrack.release(). Own the hardware process-wide.
  private static final java.util.concurrent.atomic.AtomicReference<SoundWorldPlaybackService> WRITER_OWNER=
    new java.util.concurrent.atomic.AtomicReference<>();
  private static final long OUTPUT_WAKE_TIMEOUT_MS=180_000L;
  private volatile int pcmSessionId = 0;
  private final AtomicLong acceptedFrames = new AtomicLong();
  private final AtomicLong writtenFrames = new AtomicLong();
  private final AtomicLong playedFrames = new AtomicLong();
  // Protected by the service monitor; only the current session may sample it.
  private SoundWorldPlaybackHead playbackHead=new SoundWorldPlaybackHead();
  private final ArrayBlockingQueue<byte[]> chunks = new ArrayBlockingQueue<>(16);
  private final AtomicBoolean running = new AtomicBoolean(false);
  private final AtomicBoolean writerActive = new AtomicBoolean(false);
  private final AtomicBoolean paused = new AtomicBoolean(false);
  // Separate from terminal pauseAudio(): retain the same native track, packet
  // cursor and queue only for an explicit, quiesced producer.
  private volatile boolean retainedPause=false;
  private long retainedPauseAt=0;
  private volatile long retainedPauseRevision=0;
  private Runnable retainedExpiry;
  // System Pause requests the producer's existing packet-boundary hold.
  private long systemPauseDeadline=0;
  private Runnable systemPauseExpiry;
  private static final long SYSTEM_PAUSE_TIMEOUT_MS=4_000L;
  private final AtomicBoolean hadPrivateOutput=new AtomicBoolean(false);
  // True only after Android has acknowledged a foreground music session.
  private final AtomicBoolean foregroundReady = new AtomicBoolean(false);
  private volatile boolean actualPlayback = false;
  private volatile AudioTrack audioTrack;
  private volatile int lastUnderruns = -1; // -1 means not measured
  private volatile String lastAudioError = "";
  private AudioManager audioManager;
  private AudioFocusRequest focusRequest;
  private MediaSession session;
  private Thread writer;
  private BroadcastReceiver unplug;
  // A foreground service that never receives real generated samples should
  // not consume power and display an indefinite "waiting for audio" notice.
  private static final long NEVER_FED_TIMEOUT_MS = 120_000L;
  private static final long STALLED_STREAM_TIMEOUT_MS = 120_000L;
  private static final long RETAINED_PAUSE_TIMEOUT_MS = 120_000L;
  private static final long STALLED_HARDWARE_WRITE_MS = 5_000L;
  private static final long HARDWARE_RETRY_MS = 10L;
  private final Handler idleHandler = new Handler(Looper.getMainLooper());
  private final Runnable noFirstPcm = () -> {
    synchronized(this){
      if (foregroundReady.get() && !writerActive.get()) {
        lastAudioError = "Генератор не передал настоящие PCM за две минуты";
        pauseAudio();
        stopSelf();
      }
    }
  };

  public static SoundWorldPlaybackService current() { return active; }
  // Writer can outlive onDestroy while its AudioTrack is being released.
  public static boolean hasOutputOwner(){return WRITER_OWNER.get()!=null;}

  // Report actual native termination with the old session ID, never the
  // next session. Deliver outside the service's synchronization lock.
  interface StopObserver { void stopped(int sessionId); }
  interface SessionStopObserver { void stopped(int sessionId,int startRequestId,String reason); }
  private static final java.util.concurrent.CopyOnWriteArraySet<SessionStopObserver> STOP_OBSERVERS=
    new java.util.concurrent.CopyOnWriteArraySet<>();
  static void addStopObserver(SessionStopObserver observer){STOP_OBSERVERS.add(observer);}
  static void removeStopObserver(SessionStopObserver observer){STOP_OBSERVERS.remove(observer);}
  // Native cancellation must not wait for the main looper or a vendor
  // AudioTrack pause/flush. These observers may ONLY set cancellation flags
  // and queue work, never call UI, wait for workers or acquire service locks.
  private static final java.util.concurrent.CopyOnWriteArraySet<StopObserver> NATIVE_STOP_OBSERVERS=
    new java.util.concurrent.CopyOnWriteArraySet<>();
  static void addNativeStopObserver(StopObserver observer){NATIVE_STOP_OBSERVERS.add(observer);}
  static void removeNativeStopObserver(StopObserver observer){NATIVE_STOP_OBSERVERS.remove(observer);}
  private void revokeNativeMusic(int stoppedSession){
    if(stoppedSession<=0)return;
    for(StopObserver observer:NATIVE_STOP_OBSERVERS){
      try{observer.stopped(stoppedSession);}catch(RuntimeException ignored){}
    }
  }
  private void announceStopped(int stoppedSession,int stoppedStart){
    if(stoppedSession<=0||stoppedStart<=0)return;
    final String stoppedReason=lastAudioError;
    idleHandler.post(()->{
      for(SessionStopObserver observer:STOP_OBSERVERS){
        try{observer.stopped(stoppedSession,stoppedStart,stoppedReason);}catch(RuntimeException ignored){}
      }
    });
  }

  public enum EnqueueResult { ACCEPTED, BACKPRESSURE, UNAVAILABLE }

  public int sessionId() { return pcmSessionId; }


  @Override public void onCreate() {
    super.onCreate();
    active = this;
    NotificationManager notifications = (NotificationManager)getSystemService(NOTIFICATION_SERVICE);
    if (notifications != null) {
      notifications.createNotificationChannel(new NotificationChannel(
        CHANNEL, "SoundWorld AR музыка", NotificationManager.IMPORTANCE_LOW));
    }
    audioManager = (AudioManager)getSystemService(AUDIO_SERVICE);
    // MediaSession and noisy receiver belong to each actual PCM session.
  }

  private void registerSessionUnplug(int expectedSession){
    releaseSessionUnplug();
    unplug = new BroadcastReceiver() {
      @Override public void onReceive(Context context, Intent intent) {
        if(AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction()))
          stopInterruptedSession(expectedSession);
      }
    };
    IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
    // Only receives the system ACTION_AUDIO_BECOMING_NOISY broadcast.
    // Android exempts system-only broadcasts from dynamic export flags.
    try {
      registerReceiver(unplug, filter);
    } catch (SecurityException ex) {
      if (Build.VERSION.SDK_INT >= 33)
        registerReceiver(unplug, filter, Context.RECEIVER_NOT_EXPORTED);
      else throw ex;
    }
  }

  private void releaseSessionUnplug(){
    BroadcastReceiver old=unplug;
    unplug=null;
    if(old!=null){try{unregisterReceiver(old);}catch(RuntimeException|OutOfMemoryError ignored){}}
  }

  private void releaseMediaSession(){
    MediaSession old=session;
    session=null;
    if(old!=null){
      try{old.setActive(false);}catch(RuntimeException|OutOfMemoryError ignored){}
      try{old.release();}catch(RuntimeException|OutOfMemoryError ignored){}
    }
  }

  private void createMediaSession(int expectedSession){
    releaseMediaSession();
    session=new MediaSession(this,"SoundWorld AR");
    session.setCallback(new MediaSession.Callback(){
      @Override public void onPause(){pauseFromSystem(expectedSession);}
      @Override public void onStop(){stopInterruptedSession(expectedSession);}
    });
    session.setActive(true);
    publishState(false);
  }

  private Notification notification(String message) {
    Intent pause = new Intent(this, SoundWorldPlaybackService.class).setAction(ACTION_PAUSE)
      .putExtra(EXTRA_SESSION,pcmSessionId)
      .putExtra(EXTRA_PROCESS,PROCESS_ID)
      .setIdentifier(PROCESS_ID+":"+pcmSessionId);
    PendingIntent pauseIntent = PendingIntent.getService(
      this, pcmSessionId, pause, PendingIntent.FLAG_IMMUTABLE);
    Intent stop = new Intent(this, SoundWorldPlaybackService.class).setAction(ACTION_STOP)
      .putExtra(EXTRA_SESSION,pcmSessionId)
      .putExtra(EXTRA_PROCESS,PROCESS_ID)
      .setIdentifier(PROCESS_ID+":"+pcmSessionId);
    PendingIntent stopIntent = PendingIntent.getService(
      this, pcmSessionId, stop, PendingIntent.FLAG_IMMUTABLE);
    // Opening the existing Activity is not a Play command. Resume still
    // requires explicit user action and the RESUMED lifecycle gate.
    Intent open = new Intent(this, MainActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .setIdentifier(PROCESS_ID+":"+pcmSessionId);
    PendingIntent openIntent=PendingIntent.getActivity(this,pcmSessionId,open,PendingIntent.FLAG_IMMUTABLE);
    Notification.Builder builder=new Notification.Builder(this, CHANNEL)
      .setContentIntent(openIntent)
      .setContentTitle("SoundWorld AR")
      .setContentText(message)
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()));
    // A confirmed hold is already paused. Never expose a native-only Resume.
    if(!retainedPause)builder.addAction(android.R.drawable.ic_media_pause, "Пауза", pauseIntent);
    else builder.addAction(android.R.drawable.ic_media_play, "Открыть приложение", openIntent);
    return builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Стоп", stopIntent).build();
  }

  @Override public synchronized int onStartCommand(Intent intent, int flags, int startId) {
    String action = intent == null ? ACTION_STOP : intent.getAction();
    if(intent!=null&&(ACTION_PAUSE.equals(action)||ACTION_STOP.equals(action))&&
       (!PROCESS_ID.equals(intent.getStringExtra(EXTRA_PROCESS))||
        !SoundWorldPcmLifecyclePolicy.matchesSession(pcmSessionId,intent.getIntExtra(EXTRA_SESSION,0)))){
      // A notification from an old session must not stop a new one, or
      // leave a newly-created but idle service alive.
      if(!foregroundReady.get())stopSelf(startId);
      return START_NOT_STICKY;
    }
    if (ACTION_STOP.equals(action)) {
      pauseAudio();
      stopSelf(startId);
      return START_NOT_STICKY;
    }
    if (ACTION_PAUSE.equals(action)) {
      if(!foregroundReady.get()){pauseAudio();stopSelf(startId);}
      else pauseFromSystem(pcmSessionId);
      return START_NOT_STICKY;
    }
    if (!ACTION_START.equals(action)) { pauseAudio(); stopSelf(startId); return START_NOT_STICKY; }
    final int requestedStart=intent.getIntExtra(EXTRA_START_REQUEST,0);
    consumeStartReservation(requestedStart);
    if(!currentStartRequest(requestedStart)){
      if(!foregroundReady.get()){
        // A revoked startForegroundService request still needs to satisfy
        // Android's foreground promotion obligation before stopping.
        // This notice does not claim music is playing.
        try{
          startForeground(NOTIFICATION_ID,new Notification.Builder(this,CHANNEL)
            .setContentTitle("SoundWorld AR").setContentText("Запуск отменён")
            .setSmallIcon(android.R.drawable.ic_media_pause).build(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        }catch(RuntimeException ignored){}
        stopSelf(startId);
      }
      return START_NOT_STICKY;
    }
    // A second START request must never pause an already active PCM writer.
    if (SoundWorldPcmLifecyclePolicy.ignoreDuplicateStart(foregroundReady.get(),paused.get()))
      return START_NOT_STICKY;
    if(!SoundWorldPcmLifecyclePolicy.canStartFresh(writerActive.get())){
      lastAudioError="Предыдущий аудиовыход ещё освобождается";
      recordStartupFailure(requestedStart,lastAudioError);
      pauseAudio();
      stopSelf(startId);
      return START_NOT_STICKY;
    }
    foregroundReady.set(false);
    paused.set(true); // never accept PCM before the foreground notification exists
    pcmSessionId = NEXT_SESSION_ID.incrementAndGet();
    try {
      createMediaSession(pcmSessionId);
      startForeground(NOTIFICATION_ID, notification("Ожидание настоящего аудио"),
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      registerSessionUnplug(pcmSessionId);
      if(!currentStartRequest(requestedStart)){
        pauseAudio();
        stopSelf(startId);
        return START_NOT_STICKY;
      }
      activeStartRequest=requestedStart;
      lastAudioError = "";
      lastUnderruns = -1;
      acceptedFrames.set(0);
      writtenFrames.set(0);
      playedFrames.set(0);
      playbackHead=new SoundWorldPlaybackHead();
      retainedPause=false;retainedPauseAt=0;retainedPauseRevision=0;
      hadPrivateOutput.set(false);
      paused.set(false);
      foregroundReady.set(true);
      idleHandler.removeCallbacks(noFirstPcm);
      idleHandler.postDelayed(noFirstPcm, NEVER_FED_TIMEOUT_MS);
    } catch (RuntimeException ex) {
      lastAudioError = "Android отказал в запуске фонового звука: " + ex.getMessage();
      recordStartupFailure(requestedStart,lastAudioError);
      try{pauseAudio();}finally{stopSelf(startId);}
    } catch (OutOfMemoryError exhausted) {
      lastAudioError="Недостаточно оперативной памяти для запуска аудиослужбы";
      recordStartupFailure(requestedStart,lastAudioError);
      try{pauseAudio();}finally{stopSelf(startId);}
    }
    return START_NOT_STICKY; // Android must never auto-restart mic or audio by itself
  }

  /** A full queue is temporary backpressure, NOT evidence that the
   *  real generator, audio session or WAV data is broken. Rejection occurs
   *  without enqueuing, so a bounded producer retry cannot duplicate audio. */
  public synchronized EnqueueResult offerPcm(byte[] pcm, int requestedSessionId,int requestedStart) {
    if (requestedStart<=0||activeStartRequest!=requestedStart||
        !SoundWorldPcmLifecyclePolicy.matchesSession(pcmSessionId, requestedSessionId) ||
        !readyForPcm() || pcm == null || pcm.length == 0 ||
        pcm.length % 4 != 0 || pcm.length > 192000)
      return EnqueueResult.UNAVAILABLE;
    if(expireSystemPause(requestedSessionId))return EnqueueResult.UNAVAILABLE;
    if(retainedPause)return EnqueueResult.BACKPRESSURE;
    if (!running.get() && writerActive.get())
      return EnqueueResult.UNAVAILABLE; // old writer releasing its AudioTrack
    if (writerActive.compareAndSet(false, true)) {
      if(!WRITER_OWNER.compareAndSet(null,this)){
        writerActive.set(false);
        return EnqueueResult.UNAVAILABLE;
      }
      if (!chunks.offer(pcm)) {
        writerActive.set(false);
        WRITER_OWNER.compareAndSet(this,null);
        return EnqueueResult.BACKPRESSURE;
      }
      running.set(true);
      try{
        writer = new Thread(this::writeAudio, "SoundWorld-PCM-Output");
        writer.setDaemon(true);
        writer.start();
      }catch(RuntimeException|OutOfMemoryError ex){
        lastAudioError="Не удалось запустить вывод звука";
        try{pauseAudio();}finally{
          writerActive.set(false);
          WRITER_OWNER.compareAndSet(this,null);
          stopSelf();
        }
        return EnqueueResult.UNAVAILABLE;
      }
    } else {
      if (!running.get()) return EnqueueResult.UNAVAILABLE;
      if (!chunks.offer(pcm)) return SoundWorldPcmLifecyclePolicy.canRetryFullQueue(
        foregroundReady.get(), paused.get(), running.get(), true)
        ? EnqueueResult.BACKPRESSURE : EnqueueResult.UNAVAILABLE;
    }
    acceptedFrames.addAndGet(pcm.length/4);
    idleHandler.removeCallbacks(noFirstPcm);
    return EnqueueResult.ACCEPTED; // queued, NOT necessarily audible
  }

  private final SoundWorldAmbientTexture.Mixer ambientMixer=new SoundWorldAmbientTexture.Mixer();
  private byte[] ambientScratch;
  private final AudioTimestamp stepOutputTimestamp=new AudioTimestamp();
  private static boolean texturePrivateRoute(AudioTrack track){
    try{
      if(Build.VERSION.SDK_INT>=36){
        java.util.List<AudioDeviceInfo> devices=track.getRoutedDevices();
        if(devices.isEmpty())return false;
        for(AudioDeviceInfo device:devices)if(!isPrivateOutput(device))return false;
        return true;
      }
      return isPrivateOutput(track.getRoutedDevice());
    }catch(RuntimeException e){return false;}
  }
  private static boolean isPrivateOutput(AudioDeviceInfo device) {
    if(device==null)return false;
    int type=device.getType();
    return type==AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
      type==AudioDeviceInfo.TYPE_WIRED_HEADSET ||
      type==AudioDeviceInfo.TYPE_USB_HEADSET ||
      type==AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
      type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
      type==AudioDeviceInfo.TYPE_BLE_HEADSET ||
      type==AudioDeviceInfo.TYPE_HEARING_AID;
  }

  // Android 16+ may route a track to multiple outputs simultaneously.
  // Older Android versions retain the original single-route API.
  private void checkPrivateOutputRoute(AudioTrack track,AtomicBoolean hadPrivateOutput,int expectedSession){
    if(audioTrack!=track||pcmSessionId!=expectedSession||!foregroundReady.get())return;
    boolean hasPrivate=false,hasPublic=false;
    if(Build.VERSION.SDK_INT>=36){
      for(AudioDeviceInfo device:track.getRoutedDevices()){
        if(device==null)continue;
        if(isPrivateOutput(device))hasPrivate=true;
        else hasPublic=true;
      }
    }else{
      AudioDeviceInfo device=track.getRoutedDevice();
      if(device==null)return;
      hasPrivate=isPrivateOutput(device);
      hasPublic=!hasPrivate;
    }
    if(hasPrivate)hadPrivateOutput.set(true);
    if(SoundWorldPcmLifecyclePolicy.mustStopForOutputRoute(hadPrivateOutput.get(),hasPrivate,hasPublic))
      stopInterruptedSession(expectedSession);
  }

  /** Retry cleanup only for the abandoned session, never revoke a new START. */
  public synchronized boolean retryAbandonedRelease(int expectedSession,int expectedStart){
    if(active!=this||expectedStart<=0||activeStartRequest!=expectedStart||
       !SoundWorldPcmLifecyclePolicy.matchesSession(pcmSessionId,expectedSession))return false;
    pauseAudio();
    stopSelf();
    return true;
  }

  private void clearSystemPauseRequest(){
    if(systemPauseExpiry!=null)idleHandler.removeCallbacks(systemPauseExpiry);
    systemPauseExpiry=null;
    systemPauseDeadline=0;
  }

  // Both Handler and the writer enforce the fallback independently.
  private boolean expireSystemPause(int expectedSession){
    if(pcmSessionId!=expectedSession||systemPauseDeadline==0||
       SystemClock.elapsedRealtime()<systemPauseDeadline)return false;
    stopInterruptedSession(expectedSession);
    return true;
  }

  private synchronized void pauseFromSystem(int expectedSession){
    if(active!=this||expectedSession<=0||pcmSessionId!=expectedSession||!foregroundReady.get())return;
    if(retainedPause||systemPauseDeadline!=0)return;
    // Without admitted real audio, retain the immediate terminal behavior.
    if(!readyForPcm()||playedFrames.get()<=0){stopInterruptedSession(expectedSession);return;}
    systemPauseDeadline=SystemClock.elapsedRealtime()+SYSTEM_PAUSE_TIMEOUT_MS;
    final long deadline=systemPauseDeadline;
    systemPauseExpiry=()->{
      synchronized(this){
        if(active==this&&pcmSessionId==expectedSession&&systemPauseDeadline==deadline)
          stopInterruptedSession(expectedSession);
      }
    };
    // If the WebView is suspended or the packet lease cannot settle promptly,
    // stop safely rather than claiming a hold or continuing indefinitely.
    if(!idleHandler.postDelayed(systemPauseExpiry,SYSTEM_PAUSE_TIMEOUT_MS))
      stopInterruptedSession(expectedSession);
  }

  private synchronized void stopInterruptedSession(int expectedSession) {
    // Delayed callbacks from an old focus request or AudioTrack must never
    // stop a subsequently started session.
    if(expectedSession<=0||pcmSessionId!=expectedSession||!foregroundReady.get())return;
    pauseAudio();
    stopSelf();
  }

  /** Fence slow vendor preparation against both native identities.
   * Read-only checks never acquire the service monitor during driver I/O. */
  private boolean currentWriterPreparation(int expectedSession,int expectedStart){
    return expectedSession>0&&pcmSessionId==expectedSession&&activeStartRequest==expectedStart&&
      currentStartRequest(expectedStart)&&
      SoundWorldPcmLifecyclePolicy.mayPrepareOutput(foregroundReady.get(),paused.get(),running.get());
  }

  private void writeAudio() {
    AudioTrack observedTrack=null;
    AudioRouting.OnRoutingChangedListener routingListener=null;
    PowerManager.WakeLock outputWake=null;
    long wakeRenewedAt=0;
    final int expectedSession=pcmSessionId;
    final int expectedStart=activeStartRequest;
    try {
      // Stop may have happened between spawning the writer and this callback.
      if (!currentWriterPreparation(expectedSession,expectedStart)) return;
      if (audioManager == null) { lastAudioError = "Аудиосистема Android недоступна"; return; }
      long lastRealPcmAt = SystemClock.elapsedRealtime();
      // Only a writer with genuine queued PCM may keep the CPU awake while
      // the screen is off. A timeout bounds a broken driver's resource use.
      PowerManager power=(PowerManager)getSystemService(POWER_SERVICE);
      if(power!=null){
        outputWake=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"SoundWorld:GeneratedPCM");
        outputWake.setReferenceCounted(false);
        if(!currentWriterPreparation(expectedSession,expectedStart))return;
        outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS);
        wakeRenewedAt=SystemClock.elapsedRealtime();
      }
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener(change -> {
          if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ||
              change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            // A phone call or another app wins focus. Ignore obsolete callbacks.
            stopInterruptedSession(expectedSession);
          }
        },idleHandler).build();
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      if (audioManager.requestAudioFocus(focusRequest) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
        lastAudioError = "Android не предоставил аудиофокус";return;
      }
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      int min = AudioTrack.getMinBufferSize(48000, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
      if (min <= 0) { lastAudioError = "Устройство не поддерживает PCM 48 кГц"; return; }
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      audioTrack = new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
        .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(48000).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
        .setBufferSizeInBytes(Math.max(min * 4, 38400))
        .setTransferMode(AudioTrack.MODE_STREAM).build();
      if (audioTrack.getState() != AudioTrack.STATE_INITIALIZED) {
        lastAudioError = "AudioTrack не инициализирован";return;
      }
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      // A large vendor buffer must not require several genuine packets
      // before starting. The producer may still be persisting the first
      // 250ms packet to WAV. Keep capacity, lower only the start threshold.
      if(Build.VERSION.SDK_INT>=31){
        try{
          int firstPacketFrames=Math.min(12000,audioTrack.getBufferSizeInFrames());
          if(firstPacketFrames>0&&audioTrack.getStartThresholdInFrames()>firstPacketFrames)
            audioTrack.setStartThresholdInFrames(firstPacketFrames);
        }catch(RuntimeException ignored){/* device retains its own threshold */}
      }
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      observedTrack=audioTrack;
      final AudioTrack routeTrack=observedTrack;
      long observedPauseRevision=retainedPauseRevision;
      checkPrivateOutputRoute(routeTrack,hadPrivateOutput,expectedSession);
      routingListener=router->{
        if(router!=routeTrack||audioTrack!=routeTrack||!currentWriterPreparation(expectedSession,expectedStart))return;
        try{checkPrivateOutputRoute(routeTrack,hadPrivateOutput,expectedSession);}
        catch(RuntimeException unavailable){stopInterruptedSession(expectedSession);}
      };
      if(!currentWriterPreparation(expectedSession,expectedStart))return;
      observedTrack.addOnRoutingChangedListener(routingListener,idleHandler);
      final SoundWorldPlaybackHead head;
      synchronized(this){
        if(audioTrack!=routeTrack||!currentWriterPreparation(expectedSession,expectedStart))return;
        head=playbackHead;
      }
      while (running.get() && !paused.get()) {
        synchronized(this){
          if(!awaitRetainedResume(expectedSession,routeTrack,outputWake))break;
          if(observedPauseRevision!=retainedPauseRevision){
            observedPauseRevision=retainedPauseRevision;
            lastRealPcmAt=SystemClock.elapsedRealtime();
          }
        }
        byte[] pcm = chunks.poll(actualPlayback||pendingHardwareFrames()>0?100:500, TimeUnit.MILLISECONDS);
        if (pcm == null) {
          synchronized(this){
            if(retainedPause||observedPauseRevision!=retainedPauseRevision)continue;
            if (SoundWorldPcmLifecyclePolicy.idleExpired(
                lastRealPcmAt, SystemClock.elapsedRealtime(), STALLED_STREAM_TIMEOUT_MS)) {
              lastAudioError = "Поток настоящего PCM не поступал две минуты";
              foregroundReady.set(false);
              running.set(false);
              stopSelf();
              break;
            }
          }
          refreshPlaybackHead(routeTrack,head,expectedSession);
          lastUnderruns = routeTrack.getUnderrunCount();
          continue;
        }
        try {
        lastRealPcmAt = SystemClock.elapsedRealtime();
        // Same lock as pauseAudio: late writer must not call play AFTER stop.
        synchronized (this) {
          if(!awaitRetainedResume(expectedSession,routeTrack,outputWake))break;
          if(observedPauseRevision!=retainedPauseRevision){
            observedPauseRevision=retainedPauseRevision;
            lastRealPcmAt=SystemClock.elapsedRealtime();
          }
          if (!SoundWorldPcmLifecyclePolicy.mayPrepareOutput(
              foregroundReady.get(), paused.get(), running.get())) break;
          // A retained pause can outlast the remaining wake-lock lease.
          // Renew only after the same session is allowed to write again.
          if(outputWake!=null&&(!outputWake.isHeld()||lastRealPcmAt-wakeRenewedAt>=60_000L)){
            outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS);
            wakeRenewedAt=lastRealPcmAt;
          }
          if (audioTrack.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) audioTrack.play();
        }
        checkPrivateOutputRoute(routeTrack,hadPrivateOutput,expectedSession);
        if(!running.get()||paused.get())break;
        int at = 0;
        long lastHardwareProgress=SystemClock.elapsedRealtime();
        while (at < pcm.length && running.get() && !paused.get()) {
          checkPrivateOutputRoute(routeTrack,hadPrivateOutput,expectedSession);
          final int written;
          final int remaining=pcm.length-at;
          // A blocking driver write can hold ownership indefinitely. A
          // nonblocking write and a bounded wait preserve exact packet order
          // while allowing Pause/Stop to revoke output between writes.
          synchronized(this){
            if(!awaitRetainedResume(expectedSession,routeTrack,outputWake))break;
            if(observedPauseRevision!=retainedPauseRevision){
              observedPauseRevision=retainedPauseRevision;
              lastHardwareProgress=SystemClock.elapsedRealtime();
              lastRealPcmAt=lastHardwareProgress;
              if(outputWake!=null&&(!outputWake.isHeld()||lastRealPcmAt-wakeRenewedAt>=60_000L)){
                outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS);
                wakeRenewedAt=lastRealPcmAt;
              }
            }
            if(pcmSessionId!=expectedSession||audioTrack!=routeTrack||
               !currentStartRequest(activeStartRequest)||
               !SoundWorldPcmLifecyclePolicy.mayPrepareOutput(foregroundReady.get(),paused.get(),running.get()))break;
            int texture=playedFrames.get()>0?SoundWorldAmbientTexture.parameters(
                SystemClock.elapsedRealtime(),expectedSession,activeStartRequest):0;
            int mixed=0;
            if(texture!=0&&texturePrivateRoute(routeTrack)){
              try{
                if(ambientScratch==null)ambientScratch=new byte[4096];
                mixed=ambientMixer.mix(pcm,at,Math.min(remaining,ambientScratch.length),ambientScratch,texture);
              }catch(RuntimeException|OutOfMemoryError ignored){mixed=0;}
            }
            final boolean ambientApplied=mixed>0;
            SoundWorldAmbientTexture.StepAccent step=playedFrames.get()>0?
                SoundWorldAmbientTexture.StepAccent.current(SystemClock.elapsedRealtimeNanos(),
                    expectedSession,activeStartRequest):null;
            boolean stepApplied=false;
            if(step!=null){
              try{
                if(routeTrack.getTimestamp(stepOutputTimestamp)){
                  long projected=SoundWorldAmbientTexture.StepAccent.project(
                      stepOutputTimestamp.framePosition,stepOutputTimestamp.nanoTime,writtenFrames.get(),
                      System.nanoTime(),SystemClock.elapsedRealtimeNanos());
                  if(projected>=0){
                    if(ambientScratch==null)ambientScratch=new byte[4096];
                    int length=ambientApplied?mixed:Math.min(remaining,ambientScratch.length);
                    int accented=step.mix(ambientApplied?ambientScratch:pcm,ambientApplied?0:at,
                        length,ambientScratch,projected);
                    if(accented>0){mixed=accented;stepApplied=true;}
                  }
                }
              }catch(RuntimeException|OutOfMemoryError ignored){
                // A partial modification of shared scratch is not valid PCM.
                if(ambientScratch!=null)java.util.Arrays.fill(ambientScratch,(byte)0);
                mixed=0;
              }
            }
            if(mixed>0&&(!ambientApplied||(texturePrivateRoute(routeTrack)&&
                SoundWorldAmbientTexture.parameters(SystemClock.elapsedRealtime(),
                expectedSession,activeStartRequest)==texture))&&
                (!stepApplied||SoundWorldAmbientTexture.StepAccent.current(SystemClock.elapsedRealtimeNanos(),
                    expectedSession,activeStartRequest)==step)){
              try{written=routeTrack.write(ambientScratch,0,mixed,AudioTrack.WRITE_NON_BLOCKING);}
              finally{java.util.Arrays.fill(ambientScratch,(byte)0);}
            }else{
              if(ambientScratch!=null&&mixed>0)java.util.Arrays.fill(ambientScratch,(byte)0);
              written=routeTrack.write(pcm,at,remaining,AudioTrack.WRITE_NON_BLOCKING);
            }
            if(written>0&&written%4==0&&written<=remaining){
              writtenFrames.addAndGet(written/4);
              at+=written;
            }
          }
          if(written<0||written%4!=0||written>remaining){
            lastAudioError="Некорректная запись AudioTrack: код "+written;
            running.set(false);break;
          }
          refreshPlaybackHead(routeTrack,head,expectedSession);
          if(written==0){
            synchronized(this){
              if(retainedPause||observedPauseRevision!=retainedPauseRevision)continue;
              if(SoundWorldPcmLifecyclePolicy.idleExpired(lastHardwareProgress,
                 SystemClock.elapsedRealtime(),STALLED_HARDWARE_WRITE_MS)){
                lastAudioError="Android не принимает PCM более пяти секунд";
                running.set(false);break;
              }
            }
            Thread.sleep(HARDWARE_RETRY_MS);
          }else lastHardwareProgress=SystemClock.elapsedRealtime();
        }
        lastUnderruns = audioTrack.getUnderrunCount();
        refreshPlaybackHead(routeTrack,head,expectedSession);
        }finally{java.util.Arrays.fill(pcm,(byte)0);}
      }
    } catch (OutOfMemoryError exhausted) {
      // A writer that failed to allocate must never return as an apparently
      // reusable, healthy sink with its old queued samples still retained.
      lastAudioError="Недостаточно оперативной памяти для аудиовыхода Android";
      running.set(false);
      foregroundReady.set(false);
    } catch (Exception ex) {
      lastAudioError = ex.getClass().getSimpleName() + ": " + String.valueOf(ex.getMessage());
      actualPlayback = false;
    } finally {
      // MediaSession must never remain PLAYING when the writer exits due to
      // an audio focus error, interrupted write, or normal output shutdown.
      actualPlayback = false;
      // Optional MediaSession/notification failures must not skip release
      // of the actual AudioTrack or retain its process-wide writer lease.
      try{publishState(false);}catch(RuntimeException|OutOfMemoryError ignored){}
      if (!lastAudioError.isEmpty()) foregroundReady.set(false);
      if(observedTrack!=null&&routingListener!=null){
        try{observedTrack.removeOnRoutingChangedListener(routingListener);}
        catch(RuntimeException|OutOfMemoryError ignored){}
      }
      try{releaseAudio();}
      finally{
        try{if(outputWake!=null&&outputWake.isHeld())outputWake.release();}
        catch(RuntimeException|OutOfMemoryError ignored){}
        synchronized(this){
          running.set(false);
          try{
            // A failed writer must revoke the session and wipe its queue before
            // another producer can submit or a new writer can take ownership.
            if (!lastAudioError.isEmpty()) {
              foregroundReady.set(false);
              try{pauseAudio();}finally{stopSelf();}
            }
          }finally{
            writerActive.set(false);
            WRITER_OWNER.compareAndSet(this,null);
          }
        }
      }
    }
  }

  private synchronized void refreshPlaybackHead(AudioTrack track,SoundWorldPlaybackHead head,int expectedSession){
    if(pcmSessionId!=expectedSession||audioTrack!=track||
       !currentStartRequest(activeStartRequest)||!foregroundReady.get()||!running.get()||paused.get()||retainedPause)return;
    long now=SystemClock.elapsedRealtime(),written=writtenFrames.get();
    head.observePauseRevision(retainedPauseRevision,now);
    head.observe(written,track.getPlaybackHeadPosition(),now);
    playedFrames.set(head.playedFrames());
    if(head.stalled(now)){
      lastAudioError="Android не воспроизводит принятый PCM более пяти секунд";
      pauseAudio();
      stopSelf();
      return;
    }
    boolean playing=head.playing(written,now)&&track.getPlayState()==AudioTrack.PLAYSTATE_PLAYING;
    if(actualPlayback!=playing){actualPlayback=playing;publishState(playing);}
  }

  private synchronized void publishState(boolean playing) {
    // MediaSession/notification are observations, not hardware admission.
    // A broken vendor UI must never terminate genuine PCM or a retained hold.
    try{publishStateInternal(playing);}
    catch(RuntimeException|OutOfMemoryError ignored){}
  }
  private void publishStateInternal(boolean playing) {
    MediaSession currentSession = session;
    if (currentSession == null) return;
    final boolean held=retainedPause;
    final long phase=retainedPauseRevision;
    final boolean ownsSession=pcmSessionId>0;
    int playbackState=!ownsSession?PlaybackState.STATE_STOPPED:
      held?PlaybackState.STATE_PAUSED:playing?PlaybackState.STATE_PLAYING:PlaybackState.STATE_BUFFERING;
    long actions=!ownsSession?0L:held?PlaybackState.ACTION_STOP:
      PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP;
    PlaybackState state = new PlaybackState.Builder()
      .setActions(actions)
      .setState(playbackState,PlaybackState.PLAYBACK_POSITION_UNKNOWN,playing?1f:0f).build();
    try { currentSession.setPlaybackState(state); } catch (IllegalStateException ignored) {}
    final int expectedSession=pcmSessionId;
    if(expectedSession<=0||!foregroundReady.get()||!currentStartRequest(activeStartRequest))return;
    // Media notification starts in PREPARING. Update it only after the
    // real writer changes state, and never resurrect a stopped session.
    idleHandler.post(()->{
      synchronized(this){
        if(active!=this||pcmSessionId!=expectedSession||session!=currentSession||
           !foregroundReady.get()||!currentStartRequest(activeStartRequest)||
           actualPlayback!=playing||paused.get()||retainedPause!=held||retainedPauseRevision!=phase)return;
        try{
          NotificationManager manager=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
          if(manager!=null)
            manager.notify(NOTIFICATION_ID,notification(playing?
              "Воспроизведение музыки":retainedPause?"Пауза":"Ожидание настоящего аудио"));
        }catch(RuntimeException|OutOfMemoryError ignored){/* Audio ownership is unchanged. */}
      }
    });
  }

  /** Explicit retained pause only after genuine playback has begun.
   * No flush, no new service, no new session ID. Existing terminal controls
   * remain unchanged until the producer is wired to this contract. */
  private void clearRetainedExpiry(){
    if(retainedExpiry!=null){idleHandler.removeCallbacks(retainedExpiry);retainedExpiry=null;}
  }

  public synchronized boolean retainAudioPause(int expectedSession,int expectedStart){
    AudioTrack track=audioTrack;
    if(expectedStart<=0||activeStartRequest!=expectedStart||
       !SoundWorldPcmLifecyclePolicy.matchesSession(pcmSessionId,expectedSession)||
       !readyForPcm()||!running.get()||track==null||playedFrames.get()<=0)return false;
    if(expireSystemPause(expectedSession))return false;
    if(retainedPause){
      // A delayed Handler/writer must not acknowledge an expired hold.
      if(SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS){
        pauseAudio();stopSelf();return false;
      }
      return true;
    }
    try{
      if(track.getPlayState()!=AudioTrack.PLAYSTATE_PLAYING)return false;
      track.pause();
      if(track.getPlayState()!=AudioTrack.PLAYSTATE_PAUSED)throw new IllegalStateException("AudioTrack pause not confirmed");
      // Vendor pause/read can take time while the Handler waits for this lock.
      if(expireSystemPause(expectedSession))return false;
      retainedPauseAt=SystemClock.elapsedRealtime();
      // Count the frames that actually played before pause confirmation. The
      // writer shares this head, so Resume cannot mistake them for new sound.
      playbackHead.observe(writtenFrames.get(),track.getPlaybackHeadPosition(),retainedPauseAt);
      playedFrames.set(playbackHead.playedFrames());
      if(expireSystemPause(expectedSession))return false;
      retainedPauseRevision++;
      retainedPause=true;
      clearSystemPauseRequest();
      final long expectedPause=retainedPauseRevision;
      clearRetainedExpiry();
      retainedExpiry=()->{
        synchronized(this){
          if(active!=this||pcmSessionId!=expectedSession||!retainedPause||retainedPauseRevision!=expectedPause)return;
          pauseAudio();stopSelf();
        }
      };
      if(!idleHandler.postDelayed(retainedExpiry,RETAINED_PAUSE_TIMEOUT_MS))
        throw new IllegalStateException("Retained pause deadline not scheduled");
      actualPlayback=false;
      publishState(false);
      return true;
    }catch(RuntimeException failure){
      lastAudioError="Android не подтвердил сохранённую паузу";
      pauseAudio();stopSelf();return false;
    }
  }

  private boolean retainedRouteSafe(AudioTrack track){
    if(!hadPrivateOutput.get())return true;
    // A previously private stream cannot resume into an unknown/public route.
    if(Build.VERSION.SDK_INT>=36){
      boolean confirmed=false;
      for(AudioDeviceInfo device:track.getRoutedDevices()){
        if(device==null||!isPrivateOutput(device))return false;
        confirmed=true;
      }
      return confirmed;
    }
    AudioDeviceInfo device=track.getRoutedDevice();
    return device!=null&&isPrivateOutput(device);
  }

  public synchronized boolean resumeRetainedAudio(int expectedSession,int expectedStart){
    AudioTrack track=audioTrack;
    if(expectedStart<=0||activeStartRequest!=expectedStart||
       !SoundWorldPcmLifecyclePolicy.matchesSession(pcmSessionId,expectedSession)||
       !readyForPcm()||!running.get()||track==null||!retainedPause)return false;
    try{
      if(SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS||
         !retainedRouteSafe(track)){
        pauseAudio();stopSelf();return false;
      }
      checkPrivateOutputRoute(track,hadPrivateOutput,expectedSession);
      if(!readyForPcm()||pcmSessionId!=expectedSession)return false;
      // Route queries can block while the expiry Handler waits on this monitor.
      if(SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS){
        pauseAudio();stopSelf();return false;
      }
      track.play();
      if(track.getPlayState()!=AudioTrack.PLAYSTATE_PLAYING)throw new IllegalStateException("AudioTrack resume not confirmed");
      if(SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS||
         !readyForPcm()||pcmSessionId!=expectedSession){
        pauseAudio();stopSelf();return false;
      }
      // Recheck a private route after play; never confirm a resumed owner
      // whose route became unsafe during the vendor call.
      if(!retainedRouteSafe(track)){
        pauseAudio();stopSelf();return false;
      }
      if(SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS){
        pauseAudio();stopSelf();return false;
      }
      clearRetainedExpiry();
      retainedPause=false;retainedPauseAt=0;
      // Actual LIVE is still confirmed only by advancing playback head.
      actualPlayback=false;
      notifyAll();
      publishState(false);
      return true;
    }catch(RuntimeException failure){
      lastAudioError="Android не подтвердил возобновление звука";
      pauseAudio();stopSelf();return false;
    }
  }

  // Called under the same monitor as STOP and nonblocking writes. wait()
  // releases the monitor, retaining the local packet cursor without spinning.
  private synchronized boolean awaitRetainedResume(int expectedSession,AudioTrack track,
      PowerManager.WakeLock outputWake)throws InterruptedException{
    if(expireSystemPause(expectedSession))return false;
    boolean slept=false;
    while(retainedPause&&pcmSessionId==expectedSession&&audioTrack==track&&running.get()){
      // A retained pause keeps the hardware cursor, not the CPU awake.
      // Only the same writer owns this non-reference-counted wake lock.
      if(outputWake!=null&&outputWake.isHeld())outputWake.release();
      slept=true;
      long left=RETAINED_PAUSE_TIMEOUT_MS-(SystemClock.elapsedRealtime()-retainedPauseAt);
      if(left<=0){pauseAudio();stopSelf();return false;}
      wait(Math.min(left,250L));
    }
    boolean allowed=pcmSessionId==expectedSession&&audioTrack==track&&currentStartRequest(activeStartRequest)&&
      SoundWorldPcmLifecyclePolicy.mayPrepareOutput(foregroundReady.get(),paused.get(),running.get());
    // An explicit, matching Resume restores the bounded lease, including
    // a composition gap before the next PCM arrives. STOP never reacquires.
    if(allowed&&slept&&outputWake!=null&&!outputWake.isHeld())
      outputWake.acquire(OUTPUT_WAKE_TIMEOUT_MS);
    return allowed;
  }

  public synchronized void pauseAudio() {
    // Invalidate all producer requests before releasing foreground audio.
    int stoppedSession=pcmSessionId;
    int stoppedStart=activeStartRequest;
    pcmSessionId = 0;
    revokeNativeMusic(stoppedSession);
    releaseSessionUnplug();
    activeStartRequest=0;
    idleHandler.removeCallbacks(noFirstPcm);
    foregroundReady.set(false);
    paused.set(true);
    running.set(false);
    clearRetainedExpiry();
    clearSystemPauseRequest();
    retainedPause=false;retainedPauseAt=0;notifyAll();
    byte[] pending;
    while((pending=chunks.poll())!=null)java.util.Arrays.fill(pending,(byte)0);
    // Stopping the JS queue alone is insufficient: AudioTrack may still hold
    // buffered real PCM that would otherwise spill into a phone call or the
    // loudspeaker after a headset is disconnected.
    AudioTrack activeTrack=audioTrack;
    if(activeTrack!=null) {
      // A vendor pause failure must not skip flush or native termination.
      try {activeTrack.pause();} catch(RuntimeException|OutOfMemoryError ignored) {}
      try {activeTrack.flush();} catch(RuntimeException|OutOfMemoryError ignored) {}
    }
    actualPlayback = false;
    try{publishState(false);}catch(RuntimeException|OutOfMemoryError ignored){}
    announceStopped(stoppedSession,stoppedStart);
    // Never resume automatically after focus loss or an unplug event.
  }

  /** The native bridge may enqueue only while foreground playback is ready. */
  public boolean readyForPcm() {
    SoundWorldPlaybackService owner=WRITER_OWNER.get();
    return currentStartRequest(activeStartRequest)&&(owner==null||owner==this)&&SoundWorldPcmLifecyclePolicy.canAccept(
      foregroundReady.get(), paused.get(), running.get(), writerActive.get());
  }

  public boolean isAudible() { return currentStartRequest(activeStartRequest)&&actualPlayback && running.get() && !paused.get() && !retainedPause; }
  public synchronized com.getcapacitor.JSObject statusSnapshot(){
    // A sleeping device may delay Handler timers. Do not expose an expired
    // command/hold as a valid status receipt when a client returns.
    expireSystemPause(pcmSessionId);
    if(retainedPause&&SystemClock.elapsedRealtime()-retainedPauseAt>=RETAINED_PAUSE_TIMEOUT_MS){
      pauseAudio();stopSelf();
    }
    com.getcapacitor.JSObject r=new com.getcapacitor.JSObject();
    r.put("audible",isAudible());r.put("queuedChunks",bufferedChunks());
    r.put("serviceActive",active==this);r.put("readyForPcm",active==this&&readyForPcm());
    r.put("sessionId",pcmSessionId);r.put("startRequestId",activeStartRequest);
    r.put("underruns",measuredUnderruns());r.put("acceptedFrames",acceptedFrameCount());
    r.put("writtenFrames",writtenFrameCount());r.put("drained",drained(pcmSessionId));
    r.put("playedFrames",pcmSessionId>0?playedFrames.get():0);
    r.put("writerActive",hasOutputOwner());
    r.put("retainedPause",retainedPause);
    r.put("systemPauseRequested",systemPauseDeadline!=0);
    r.put("lastAudioError",audioError());
    return r;
  }
  public int bufferedChunks() { return chunks.size(); }
  public long acceptedFrameCount(){return acceptedFrames.get();}
  public long writtenFrameCount(){return writtenFrames.get();}
  // AudioTrack's unsigned 32-bit head wraps; subtract modulo 2^32.
  // Valid outstanding data is bounded by the actual AudioTrack buffer.
  private long pendingHardwareFrames(){
    AudioTrack track=audioTrack;
    if(track==null)return -1;
    try{
      long written=writtenFrames.get();
      long head=Integer.toUnsignedLong(track.getPlaybackHeadPosition());
      return (written-head)&0xffffffffL;
    }catch(IllegalStateException e){return -1;}
  }
  public synchronized boolean drained(int requested){
    if(requested<=0||requested!=pcmSessionId||!readyForPcm()||retainedPause||systemPauseDeadline!=0||
       !lastAudioError.isEmpty()||acceptedFrames.get()<=0||
       acceptedFrames.get()!=writtenFrames.get()||!chunks.isEmpty())return false;
    AudioTrack track=audioTrack;
    if(track==null)return false;
    // Use the same checked monotonic head as the writer and retained pause.
    try{
      long written=writtenFrames.get(),now=SystemClock.elapsedRealtime();
      playbackHead.observePauseRevision(retainedPauseRevision,now);
      playbackHead.observe(written,track.getPlaybackHeadPosition(),now);
      playedFrames.set(playbackHead.playedFrames());
      return playbackHead.playedFrames()==written;
    }catch(RuntimeException failure){return false;}
  }
  public int measuredUnderruns() { return lastUnderruns; }
  public String audioError() { return lastAudioError; }

  private void releaseAudio() {
    AudioTrack track = audioTrack;
    audioTrack = null;
    if (track != null) {
      try { track.pause(); } catch (Exception ignored) {}
      try { track.flush(); } catch (Exception ignored) {}
      try { track.release(); } catch (Exception ignored) {}
    }
    if (audioManager != null && focusRequest != null) {
      AudioFocusRequest oldFocus=focusRequest;
      focusRequest=null;
      try{audioManager.abandonAudioFocusRequest(oldFocus);}
      catch(RuntimeException|OutOfMemoryError ignored){}
    }
  }

  @Override public void onDestroy() {
    try{
      idleHandler.removeCallbacks(noFirstPcm);
      pauseAudio();
    }finally{
      try{releaseSessionUnplug();}
      finally{
        try{releaseMediaSession();}
        finally{
          // The independent WRITER_OWNER still blocks replacement until
          // actual hardware release. Do not retain a destroyed service.
          if(active==this)active=null;
          super.onDestroy();
        }
      }
    }
  }

  @Override public IBinder onBind(Intent intent) { return null; }
}
