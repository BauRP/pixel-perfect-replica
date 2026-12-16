package kz.soundworld.ar;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioDeviceInfo;
import android.media.AudioDeviceCallback;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.SystemClock;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PermissionState;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.ArrayList;
import java.util.concurrent.TimeUnit;
import android.app.ActivityManager;
import android.os.BatteryManager;
import android.os.PowerManager;
import com.google.mediapipe.tasks.audio.audioclassifier.AudioClassifier;
import com.google.mediapipe.tasks.audio.audioclassifier.AudioClassifier.AudioClassifierOptions;
import com.google.mediapipe.tasks.audio.audioclassifier.AudioClassifierResult;
import com.google.mediapipe.tasks.components.containers.AudioData;
import com.google.mediapipe.tasks.components.containers.AudioData.AudioDataFormat;
import com.google.mediapipe.tasks.components.containers.Category;
import com.google.mediapipe.tasks.components.containers.Classifications;
import com.google.mediapipe.tasks.components.containers.ClassificationResult;
import com.google.mediapipe.tasks.core.BaseOptions;
import java.io.IOException;

/**
 * Real on-device microphone routing/probe and Android step detector.
 * NO fake YAMNet output: inference stays unavailable until a verified local
 * TFLite model/runtime is added. No microphone use before an explicit action.
 * Not a background media service: the probe stops on pause/destroy.
 */
@CapacitorPlugin(
  name = "SoundWorldSensors",
  permissions = {
    @Permission(alias = "mic", strings = {Manifest.permission.RECORD_AUDIO}),
    @Permission(alias = "activity", strings = {Manifest.permission.ACTIVITY_RECOGNITION})
  }
)
public class SoundWorldSensorsPlugin extends Plugin implements SensorEventListener {
  private final Object captureLock = new Object();
  // Model asset is immutable for the lifetime of this installed APK.
  // Avoid reopening the asset file on each status poll/navigation.
  private volatile Boolean yamnetAssetPresent;
  // System Binder calls for RAM/battery/thermal info may stall. Never issue
  // them on Capacitor's request thread or queue unbounded overlapping polls.
  private final ExecutorService snapshotWorker = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "SoundWorld-Health-Snapshot");
    t.setDaemon(true);
    return t;
  });
  private final AtomicBoolean snapshotInFlight = new AtomicBoolean(false);
  // Resource pressure is independent of microphone ownership: music-only
  // sessions must receive the same Android thermal and memory warnings.
  private PowerManager pressurePower;
  private PowerManager.OnThermalStatusChangedListener pressureThermal;
  private Context pressureContext;
  private android.content.ComponentCallbacks2 pressureMemory;

  private void emitResourcePressure(String reason){
    if(stepsDestroyed)return;
    try{
      JSObject event=new JSObject();
      event.put("reason",reason);
      notifyListeners("resourcePressure",event);
    }catch(RuntimeException ignored){}
  }

  private void registerResourcePressure(){
    try{
      pressurePower=(PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
      if(pressurePower!=null){
        pressureThermal=status->{
          if(status>=PowerManager.THERMAL_STATUS_SEVERE)emitResourcePressure("thermal");
        };
        pressurePower.addThermalStatusListener(pressureThermal);
      }
    }catch(RuntimeException ignored){/* periodic snapshot remains available */}
    try{
      pressureContext=getContext().getApplicationContext();
      if(pressureContext!=null){
        pressureMemory=new android.content.ComponentCallbacks2(){
          @Override public void onConfigurationChanged(android.content.res.Configuration config){}
          @Override public void onLowMemory(){emitResourcePressure("memory");}
          @Override public void onTrimMemory(int level){
            // UI_HIDDEN alone is not resource pressure.
            if((level>=TRIM_MEMORY_RUNNING_LOW&&level<=TRIM_MEMORY_RUNNING_CRITICAL)||
                level>=TRIM_MEMORY_BACKGROUND)emitResourcePressure("memory");
          }
        };
        pressureContext.registerComponentCallbacks(pressureMemory);
      }
    }catch(RuntimeException ignored){/* independent thermal/snapshot fallback */}
  }

  private void unregisterResourcePressure(){
    PowerManager power=pressurePower;
    PowerManager.OnThermalStatusChangedListener thermal=pressureThermal;
    pressurePower=null;pressureThermal=null;
    if(power!=null&&thermal!=null){
      try{power.removeThermalStatusListener(thermal);}catch(RuntimeException ignored){}
    }
    Context context=pressureContext;
    android.content.ComponentCallbacks2 memory=pressureMemory;
    pressureContext=null;pressureMemory=null;
    if(context!=null&&memory!=null){
      try{context.unregisterComponentCallbacks(memory);}catch(RuntimeException ignored){}
    }
  }
  private final AtomicBoolean capturing = new AtomicBoolean(false);
  private final AtomicLong captureEpoch = new AtomicLong();
  private volatile boolean captureLifecycleAllowed = false;
  private volatile long processedAmbientEpoch=-1;
  private volatile long processedAmbientExtendedEpoch=-1;
  private volatile long processedAmbientTransportEpoch=-1;
  private volatile long lastStopEpoch = 0;
  private volatile long activeCaptureEpoch = -1;
  // A new microphone session gets NEW inference flags, isolating old workers.
  private volatile AtomicBoolean inferenceHealthy = new AtomicBoolean(true);
  private AudioRecord recorder;
  private volatile AudioClassifier analyzer;
  private volatile boolean analysisActive = false;
  private ExecutorService inferenceWorker;
  private final AtomicBoolean inferenceCleanupPending = new AtomicBoolean(false);
  // One bounded worker owns startup, stop and cleanup commands; vendor HAL
  // stalls must not spawn unbounded waiting threads.
  private final java.util.concurrent.ThreadPoolExecutor captureCommands = new java.util.concurrent.ThreadPoolExecutor(
    1, 1, 0L, TimeUnit.MILLISECONDS, new java.util.concurrent.ArrayBlockingQueue<>(4), r -> {
      Thread t = new Thread(r, "SoundWorld-Capture-Commands"); t.setDaemon(true); return t;
    }, new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
  private final AtomicBoolean captureStartQueued = new AtomicBoolean(false);
  private final Object captureStopQueueLock = new Object();
  private final ArrayList<PluginCall> pendingStopCalls = new ArrayList<>();
  private boolean captureStopScheduled = false;
  private volatile AtomicBoolean inferenceBusy = new AtomicBoolean(false);
  private volatile int skippedInferenceWindows = 0;
  private final long appStartedAt = SystemClock.elapsedRealtime();
  private volatile int actualInputType = -1;
  // Reject queued YAMNet classification from a previous physical mic.
  private final AtomicLong micRouteGeneration = new AtomicLong();
  private volatile int captureRateHz = 0;
  private Thread captureThread;
  private SensorManager sensorManager;
  private Sensor stepDetector;
  private volatile long lastCounterValue=-1;
  // Process-wide identity survives Activity/plugin recreation.
  private static final AtomicLong nextStepCaptureEpoch = new AtomicLong();
  private volatile long activeStepCaptureEpoch=0;
  private long stepSessionStartNanos=0;
  private long lastStepEventNanos=0;
  private long lastObservedStepNanos=0,lastObservedStepWall=0,stepAccentRevision=0;
  private volatile boolean listeningSteps = false;
  // One looper owns vendor motion registration, callbacks and unregister.
  // Activity lifecycle never waits for this worker or a vendor Sensor HAL.
  private HandlerThread stepThread;
  private Handler stepHandler;
  private final Object stepCommandLock=new Object();
  private final AtomicLong stepCommandRevision=new AtomicLong();
  private volatile long activeStepCommandRevision=-1;
  private boolean stepStartQueued=false,stepStopQueued=false;
  // Permission can disappear while the user is stationary. No reliance on
  // a new physical step, privileged permission listeners or WebView timers.
  private Runnable stepPermissionWatch;
  private void cancelStepPermissionWatch(){
    if(stepPermissionWatch!=null&&stepHandler!=null)
      stepHandler.removeCallbacks(stepPermissionWatch);
    stepPermissionWatch=null;
  }
  private boolean watchStepPermission(long revision,long epoch){
    cancelStepPermissionWatch();
    if(!currentStepCommand(revision)||stepHandler==null)return false;
    stepPermissionWatch=new Runnable(){
      @Override public void run(){
        if(stepPermissionWatch!=this)return;
        if(!currentStepCommand(revision)||activeStepCaptureEpoch!=epoch||!listeningSteps){
          stepPermissionWatch=null;return;
        }
        boolean permitted=false;
        try{permitted=granted(Manifest.permission.ACTIVITY_RECOGNITION);}
        catch(RuntimeException ignored){/* unknown permission is not admission */}
        if(!permitted||!currentStepCommand(revision)){
          stopStepsInternal();return;
        }
        if(!stepHandler.postDelayed(this,2000))stopStepsInternal();
      }
    };
    return stepHandler.postDelayed(stepPermissionWatch,2000);
  }
  private final ArrayList<PluginCall> stepStopCalls=new ArrayList<>();
  private boolean currentStepCommand(long revision){
    return stepsLifecycleAllowed&&!stepsDestroyed&&stepCommandRevision.get()==revision;
  }
  private void initializeStepWorker(){
    HandlerThread worker=new HandlerThread("SoundWorld-Motion");
    worker.start();
    Handler handler=new Handler(worker.getLooper());
    synchronized(stepCommandLock){stepThread=worker;stepHandler=handler;}
  }
  // An uncertain vendor registration/unregister must be released before
  // reusing this listener, even though no evidence is admitted meanwhile.
  private boolean stepsReleasePending=false;
  private volatile boolean stepsLifecycleAllowed = false;
  private volatile boolean stepsDestroyed = false;
  // One immutable stamp encodes the lifecycle revision and foreground bit.
  // A read cannot combine the old revision with the new Activity state.
  private static final AtomicLong nextSensorLifecycleRevision = new AtomicLong();
  private volatile long sensorForegroundStamp=0;
  private void updateSensorForeground(boolean foreground,boolean emit){
    long stamp=nextSensorLifecycleRevision.incrementAndGet()*2+(foreground?1:0);
    sensorForegroundStamp=stamp;
    if(emit){
      try{notifyListeners("sensorForegroundChanged",sensorForegroundReceipt(stamp));}
      catch(RuntimeException ignored){}
    }
  }
  private JSObject sensorForegroundReceipt(long stamp){
    JSObject result=new JSObject();
    result.put("revision",stamp/2);
    result.put("foreground",(stamp&1)==1);
    return result;
  }
  @PluginMethod
  public void sensorForeground(PluginCall call){
    call.resolve(sensorForegroundReceipt(sensorForegroundStamp));
  }
  private volatile String actualInput = "";
  private volatile String actualKind = "";
  private volatile String inputPreference = "auto";
  private volatile String batteryMode = "auto";
  private final java.util.concurrent.atomic.AtomicLong powerModeRevision=new java.util.concurrent.atomic.AtomicLong();
  private volatile int analysisStride = 1;
  private volatile int scheduledWindows = 0;
  private volatile int batteryThrottledWindows = 0;
  private AudioManager routingManager;
  private AudioDeviceCallback audioDeviceObserver;
  // Serial rerouting is done off the Capacitor/Android UI thread. A device
  // disappearing never restarts the microphone or requests new permissions.
  // Device bursts and rapid preference changes are latest-state requests.
  // At most one route job may be pending/running per plugin.
  private final AtomicBoolean routeUpdatePending = new AtomicBoolean(false);
  private final AtomicBoolean routeReadPending = new AtomicBoolean(false);
  private final AtomicLong routeUpdateRevision = new AtomicLong();
  private final ExecutorService routeWorker = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "SoundWorld-Input-Route");
    t.setDaemon(true);
    return t;
  });

  private static boolean headsetInput(AudioDeviceInfo device) {
    int type = device.getType();
    return type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
      type == AudioDeviceInfo.TYPE_USB_HEADSET ||
      type == AudioDeviceInfo.TYPE_USB_DEVICE ||
      type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
      type == AudioDeviceInfo.TYPE_BLE_HEADSET;
  }

  private AudioDeviceInfo preferredInputDevice() {
    AudioManager manager = routingManager;
    if (manager == null)
      manager = (AudioManager)getContext().getSystemService(Context.AUDIO_SERVICE);
    if (manager == null) return null;
    AudioDeviceInfo headset = null;
    AudioDeviceInfo builtIn = null;
    for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
      if (!device.isSource()) continue;
      if (headsetInput(device) && headset == null) headset = device;
      if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC && builtIn == null)
        builtIn = device;
    }
    // "headset" is a preference, not a promise that unplugged hardware exists.
    // "auto" retains existing headset-first behavior and "phone" favors built-in.
    return "phone".equals(inputPreference)
      ? (builtIn != null ? builtIn : headset)
      : (headset != null ? headset : builtIn);
  }

  private void updateActiveInputRoute() {
    routeUpdateRevision.incrementAndGet();
    scheduleLatestInputRoute();
  }

  private void scheduleLatestInputRoute() {
    if(stepsDestroyed||!captureLifecycleAllowed||!routeUpdatePending.compareAndSet(false,true))return;
    try {
      routeWorker.execute(() -> {
        final long revision=routeUpdateRevision.get();
        try {
          synchronized (captureLock) {
            AudioRecord active = recorder;
            final long epoch=activeCaptureEpoch;
            if (stepsDestroyed || !captureLifecycleAllowed || active == null || !currentCapture(active,epoch) ||
                !granted(Manifest.permission.RECORD_AUDIO)) return;
            try {
              // The route is only a requested preference. getRoutedDevice()
              // in the capture loop remains the authoritative actual route.
              AudioDeviceInfo preferred=preferredInputDevice();
              AudioDeviceInfo actual=active.getRoutedDevice();
              if(stepsDestroyed||!captureLifecycleAllowed||recorder!=active||!currentCapture(active,epoch)||
                 !granted(Manifest.permission.RECORD_AUDIO)||revision!=routeUpdateRevision.get())return;
              if(preferred==null||actual==null||preferred.getId()!=actual.getId()){
                if(!active.setPreferredDevice(preferred))
                  sendError("Android отклонил предпочтительный маршрут микрофона");
              }
            } catch (RuntimeException ex) {
              if(!stepsDestroyed&&captureLifecycleAllowed&&revision==routeUpdateRevision.get())
                sendError("Android не смог переключить микрофон: " + ex.getMessage());
            }
          }
        } finally {
          routeUpdatePending.set(false);
          // One newer request is enough even if dozens arrived during I/O.
          if(revision!=routeUpdateRevision.get())scheduleLatestInputRoute();
        }
      });
    } catch (java.util.concurrent.RejectedExecutionException ignored) {
      routeUpdatePending.set(false);
      // Activity was destroyed; never restart capture for a stale device event.
    }
  }
  // Battery/thermal/LMK binder queries must never block AudioRecord.read().
  // Power policy is always enabled; it only runs on its own bounded worker.
  private volatile ExecutorService powerWorker;
  private volatile AtomicBoolean powerRefreshBusy = new AtomicBoolean(false);

  private int calculateAnalysisStride() {
    PowerManager power = (PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
    BatteryManager battery = (BatteryManager)getContext().getSystemService(Context.BATTERY_SERVICE);
    ActivityManager memory = (ActivityManager)getContext().getSystemService(Context.ACTIVITY_SERVICE);
    int thermal = power == null ? -1 : power.getCurrentThermalStatus();
    int batteryPercent = battery == null ? -1 :
      battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
    boolean lowRam = false;
    if (memory != null) {
      ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
      memory.getMemoryInfo(info);
      lowRam = info.lowMemory;
    }
    int stride=SoundWorldPowerPolicy.analysisStride(
      batteryMode, thermal, batteryPercent, lowRam);
    if (!"maxPerformance".equals(batteryMode) && power!=null && power.isPowerSaveMode())
      stride=Math.max(stride,2);
    return stride;
  }

  private void schedulePowerRefresh(long epoch) {
    ExecutorService worker = powerWorker;
    AtomicBoolean busy = powerRefreshBusy;
    if (worker == null || !busy.compareAndSet(false,true)) return;
    try {
      worker.execute(() -> {
        long revision=powerModeRevision.get();
        try {
          int next = calculateAnalysisStride();
          if (SoundWorldPowerEpochGuard.mayApply(
              epoch, activeCaptureEpoch, capturing.get())&&revision==powerModeRevision.get())
            analysisStride = next;
        } catch (RuntimeException ex) {
          // Keep previous safe policy until the next refresh.
        } finally {
          busy.set(false);
          // A setting change while the worker was busy must not disappear.
          if(revision!=powerModeRevision.get()&&
              SoundWorldPowerEpochGuard.mayApply(epoch,activeCaptureEpoch,capturing.get()))
            schedulePowerRefresh(epoch);
        }
      });
    } catch (java.util.concurrent.RejectedExecutionException ex) {
      busy.set(false);
    }
  }

  @PluginMethod
  public void setBatteryMode(PluginCall call) {
    String requested = call.getString("mode", "auto");
    if (!"auto".equals(requested) && !"maxPerformance".equals(requested)) {
      call.reject("Неизвестный режим нагрузки"); return;
    }
    batteryMode = requested;
    powerModeRevision.incrementAndGet();
    // Apply the newly chosen mode to an ALREADY RUNNING YAMNet session,
    // not only after the next six analysis windows.
    if (capturing.get() && analysisActive) schedulePowerRefresh(activeCaptureEpoch);
    JSObject out = new JSObject();
    out.put("mode", requested);
    out.put("configured", true);
    call.resolve(out);
  }

  @Override public void load() {
    super.load();
    // A lazily created plugin must not assume that its host is already
    // resumed; a normal creation will be admitted by handleOnResume.
    boolean resumed=!stepsDestroyed&&getActivity()!=null&&!getActivity().isFinishing()&&
      !getActivity().isDestroyed()&&getActivity().getLifecycle().getCurrentState()
        .isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED);
    initializeStepWorker();
    stepsLifecycleAllowed=resumed;captureLifecycleAllowed=resumed;
    updateSensorForeground(resumed,false);
    registerResourcePressure();
    routingManager = (AudioManager)getContext().getSystemService(Context.AUDIO_SERVICE);
    if (routingManager != null) {
      audioDeviceObserver = new AudioDeviceCallback() {
        private void changed(AudioDeviceInfo[] devices) {
          if(stepsDestroyed)return;
          JSObject event = new JSObject();
          event.put("changed", true);
          // An input hotplug invalidates pending results immediately, before
          // the capture loop observes the actual replacement device.
          boolean inputChanged=false;
          for(AudioDeviceInfo device:devices)if(device.isSource()){inputChanged=true;break;}
          if(inputChanged){
            event.put("routeGeneration",micRouteGeneration.incrementAndGet());
            SoundWorldAmbientTexture.clear();
          }
          notifyListeners("audioRouteChanged", event);
          updateActiveInputRoute();
        }
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] devices) { changed(devices); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] devices) { changed(devices); }
      };
      routingManager.registerAudioDeviceCallback(audioDeviceObserver,
        new Handler(Looper.getMainLooper()));
    }
  }

  private boolean hasYamnetAsset() {
    Boolean cached = yamnetAssetPresent;
    if (cached != null) return cached;
    synchronized (this) {
      cached = yamnetAssetPresent;
      if (cached != null) return cached;
      boolean found;
      try (java.io.InputStream in = getContext().getAssets().open("yamnet.tflite")) {
        found = in.read() != -1;
      } catch (IOException e) {
        found = false;
      }
      yamnetAssetPresent = found;
      return found;
    }
  }

  private boolean granted(String permission) {
    return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
  }

  @PluginMethod
  public void status(PluginCall call) {
    JSObject o = new JSObject();
    o.put("yamnetIncluded", hasYamnetAsset()); // verified local asset presence, not successful inference
    o.put("microphoneGranted", granted(Manifest.permission.RECORD_AUDIO));
    o.put("activityGranted", granted(Manifest.permission.ACTIVITY_RECOGNITION));
    SensorManager sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
    o.put("stepsSupported", sm != null && (sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) != null ||
        sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null));
    o.put("recording", capturing.get());
    o.put("stepsActive", listeningSteps&&currentStepCommand(activeStepCommandRevision));
    o.put("actualInput", actualInput);
    o.put("preferredInput", inputPreference);
    o.put("actualInputCategory", actualInputType == AudioDeviceInfo.TYPE_BUILTIN_MIC ? "phone" :
      (actualInputType == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
       actualInputType == AudioDeviceInfo.TYPE_USB_HEADSET ||
       actualInputType == AudioDeviceInfo.TYPE_USB_DEVICE ||
       actualInputType == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
       actualInputType == AudioDeviceInfo.TYPE_BLE_HEADSET) ? "headset" : "unknown");
    o.put("captureRateHz", captureRateHz);
    o.put("skippedInferenceWindows", skippedInferenceWindows);
    o.put("inferenceThrottled", batteryThrottledWindows);
    o.put("analysisStride", analysisStride);
    call.resolve(o);
  }

  @PluginMethod
  public void requestMicrophone(PluginCall call) {
    if (granted(Manifest.permission.RECORD_AUDIO)) {
      JSObject result = new JSObject(); result.put("granted", true); call.resolve(result);
    } else requestPermissionForAlias("mic", call, "onMicPermission");
  }

  @PermissionCallback
  private void onMicPermission(PluginCall call) {
    JSObject result = new JSObject();
    result.put("granted", getPermissionState("mic") == PermissionState.GRANTED);
    call.resolve(result);
  }

  @PluginMethod
  public void setInputPreference(PluginCall call) {
    String requested = call.getString("preference", "auto");
    if (!"auto".equals(requested) && !"headset".equals(requested) && !"phone".equals(requested)) {
      call.reject("Неизвестный режим микрофона"); return;
    }
    inputPreference = requested;
    // A preference selected DURING an existing diagnostic is effective
    // immediately. Previously it was used only on the next Start.
    updateActiveInputRoute();
    JSObject result = new JSObject(); result.put("selected", requested);
    call.resolve(result);
  }

  @PluginMethod
  public void requestActivity(PluginCall call) {
    if (granted(Manifest.permission.ACTIVITY_RECOGNITION)) {
      JSObject result = new JSObject(); result.put("granted", true); call.resolve(result);
    } else requestPermissionForAlias("activity", call, "onActivityPermission");
  }

  @PermissionCallback
  private void onActivityPermission(PluginCall call) {
    JSObject result = new JSObject();
    result.put("granted", getPermissionState("activity") == PermissionState.GRANTED);
    call.resolve(result);
  }

  @PluginMethod
  public void startAnalysis(PluginCall call) {
    if (!captureLifecycleAllowed || stepsDestroyed) {call.reject("Activity не активна");return;}
    if (!hasYamnetAsset()) { call.reject("Модель YAMNet отсутствует в APK"); return; }
    queueCaptureStart(call, true);
  }

  /** Consent is enabled only after JS has received the exact live capture
   * receipt. A late callback cannot enable a revoked or diagnostic owner. */
  @PluginMethod
  public void enableAmbientTexture(PluginCall call){
    Long epoch=call.getLong("captureEpoch");
    synchronized(captureStopQueueLock){
      if(epoch==null||epoch<=0||!analysisActive||epoch!=activeCaptureEpoch||
          !currentCapture(recorder,epoch)||!granted(Manifest.permission.RECORD_AUDIO)){
        call.reject("Сеанс анализа отозван");return;
      }
      SoundWorldAmbientTexture.clear();
      processedAmbientExtendedEpoch=Boolean.TRUE.equals(call.getBoolean("extended"))?epoch:-1;
      processedAmbientTransportEpoch=Boolean.TRUE.equals(call.getBoolean("transport"))?epoch:-1;
      processedAmbientEpoch=epoch;
    }
    JSObject result=new JSObject();result.put("enabled",true);call.resolve(result);
  }

  @PluginMethod
  public void startMicrophoneProbe(PluginCall call) {
    if (!captureLifecycleAllowed || stepsDestroyed) {call.reject("Activity не активна");return;}
    queueCaptureStart(call, false);
  }

  private void queueCaptureStart(PluginCall call, boolean classify) {
    final long epoch;
    // Allocate an epoch only for an accepted START. A duplicate must not
    // revoke the earlier owner; STOP and START share one short ordering lock.
    synchronized (captureStopQueueLock) {
      if (!captureLifecycleAllowed || stepsDestroyed) {call.reject("Activity не активна");return;}
      if (!captureStartQueued.compareAndSet(false, true)) {
        call.reject("Предыдущий запуск микрофона ещё выполняется");
        return;
      }
      epoch=captureEpoch.incrementAndGet();
    }
    try {
      captureCommands.execute(() -> {
        try { openCapture(call, classify, epoch); }
        finally { captureStartQueued.set(false); }
      });
    } catch (RejectedExecutionException e) {
      captureStartQueued.set(false);
      call.reject("Очередь микрофона занята, повторите запуск позже");
    }
  }

  /** Never continue a vendor startup/fallback after its exact reservation
   * has been revoked. Permission is sampled again at each hardware boundary. */
  private void requireCaptureStartup(long epoch) {
    if (epoch != captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed ||
        !granted(Manifest.permission.RECORD_AUDIO)) throw new IllegalStateException("Запуск отменён");
  }

  /** All I/O and model initialization happens off the Android UI thread. */
  private void openCapture(PluginCall call, boolean classify, long epoch) {
    if (!captureLifecycleAllowed || stepsDestroyed) {call.reject("Activity не активна");return;}
    if (!granted(Manifest.permission.RECORD_AUDIO)) {
      call.reject("Требуется разрешение микрофона");
      return;
    }
    synchronized (captureLock) {
      if(epoch!=captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed) {call.reject("Запуск микрофона отменён");return;}
      if(inferenceCleanupPending.get()) {call.reject("YAMNet ещё освобождает ресурсы предыдущей проверки");return;}
      if (capturing.get()) {
        // A rapid Stop -> Start must not reuse the OLD recorder and then
        // report success just before the queued stop closes it.
        if (activeCaptureEpoch < lastStopEpoch) {
          stopProbeInternal(); // captureLock is reentrant; not Android UI thread
        } else {
          if (analysisActive != classify) {
            call.reject("Сначала остановите предыдущую проверку микрофона"); return;
          }
          // An idempotent request may reuse only a still-current recorder.
          // STOP can revoke it while the new request is entering this lock.
          if (!currentCapture(recorder,activeCaptureEpoch) || epoch!=captureEpoch.get() ||
              !granted(Manifest.permission.RECORD_AUDIO)) {call.reject("Запуск микрофона отменён");return;}
          JSObject r = new JSObject(); r.put("started", true); r.put("captureEpoch",activeCaptureEpoch); call.resolve(r); return;
        }
      }
      // Prefer native YAMNet 16kHz microphone input. If a handset rejects
      // that format, capture genuine mono 48kHz PCM and anti-alias it to 16k.
      int captureRate = 16000;
      int min = AudioRecord.getMinBufferSize(captureRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
      if (min <= 0) {
        captureRate = 48000;
        min = AudioRecord.getMinBufferSize(captureRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
      }
      if (min <= 0) { call.reject("Микрофон не поддерживает 16 или 48 кГц PCM"); return; }
      AudioRecord rec = null;
      AudioClassifier preparedClassifier = null;
      try {
        requireCaptureStartup(epoch);
        if (classify) {
          AudioClassifierOptions options = AudioClassifierOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("yamnet.tflite").build())
            .setMaxResults(5)
            .build();
          preparedClassifier = AudioClassifier.createFromOptions(getContext(), options);
        }
        if (epoch != captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed ||
            !granted(Manifest.permission.RECORD_AUDIO)) throw new IllegalStateException("Запуск отменён");
        try {
          rec = new AudioRecord(MediaRecorder.AudioSource.MIC, captureRate,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            Math.max(min * 2, captureRate / 5));
        } catch (IllegalArgumentException unsupported16k) {
          if (captureRate != 16000) throw unsupported16k;
          requireCaptureStartup(epoch);
          // Some HALs throw instead of returning STATE_UNINITIALIZED.
          captureRate = 48000;
          min = AudioRecord.getMinBufferSize(captureRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
          if (min <= 0) throw new IllegalStateException("Микрофон не поддерживает 16 или 48 кГц", unsupported16k);
          requireCaptureStartup(epoch);
          rec = new AudioRecord(MediaRecorder.AudioSource.MIC, captureRate,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            Math.max(min * 2, captureRate / 5));
        }
        if (rec.getState() != AudioRecord.STATE_INITIALIZED && captureRate == 16000) {
          // A few Android audio HALs report a valid minimum 16k buffer but
          // reject the actual AudioRecord initialization. Retry once at 48k.
          rec.release();
          rec = null;
          requireCaptureStartup(epoch);
          captureRate = 48000;
          min = AudioRecord.getMinBufferSize(captureRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
          if (min <= 0) throw new IllegalStateException("Микрофон не поддерживает 16 или 48 кГц");
          requireCaptureStartup(epoch);
          rec = new AudioRecord(MediaRecorder.AudioSource.MIC, captureRate,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            Math.max(min * 2, captureRate / 5));
        }
        if (rec.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("Микрофон не инициализирован");
        // Use the identical selection policy at Start and for hot-plug
        // changes. No fallback from a genuine recorder to an invented device.
        requireCaptureStartup(epoch);
        AudioDeviceInfo best = preferredInputDevice();
        requireCaptureStartup(epoch);
        if (best != null) rec.setPreferredDevice(best);
        if (epoch != captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed ||
            !granted(Manifest.permission.RECORD_AUDIO)) throw new IllegalStateException("Запуск отменён");
        try {
          rec.startRecording();
          if (rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
            throw new IllegalStateException("Захват микрофона не начался");
        } catch (RuntimeException initialError) {
          if (captureRate != 16000 || initialError instanceof SecurityException)
            throw initialError;
          // Some HALs report valid 16kHz but fail only at startRecording().
          // Retry genuine 48kHz PCM with the existing local FIR resampler.
          try { rec.release(); } catch (RuntimeException ignored) {}
          rec = null;
          requireCaptureStartup(epoch);
          captureRate = 48000;
          min = AudioRecord.getMinBufferSize(captureRate,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
          if (min <= 0)
            throw new IllegalStateException("Резервные 48 кГц не поддерживаются", initialError);
          requireCaptureStartup(epoch);
          rec = new AudioRecord(MediaRecorder.AudioSource.MIC, captureRate,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            Math.max(min * 2, captureRate / 5));
          if (rec.getState() != AudioRecord.STATE_INITIALIZED)
            throw new IllegalStateException("Резервный микрофон 48 кГц не инициализирован", initialError);
          requireCaptureStartup(epoch);
          AudioDeviceInfo fallback = preferredInputDevice();
          requireCaptureStartup(epoch);
          if (fallback != null) rec.setPreferredDevice(fallback);
          if (epoch != captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed ||
            !granted(Manifest.permission.RECORD_AUDIO)) throw new IllegalStateException("Запуск отменён");
          rec.startRecording();
          if (rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
            throw new IllegalStateException("Резервный микрофон 48 кГц не начал запись", initialError);
        }
        // A vendor start can settle after Stop or permission revocation.
        // Release the local recorder through the catch path before publishing it.
        requireCaptureStartup(epoch);
        recorder = rec;
        captureRateHz = captureRate;
        analyzer = preparedClassifier;
        analysisActive = classify;
        if (preparedClassifier != null) inferenceWorker = Executors.newSingleThreadExecutor(r -> {
          Thread t = new Thread(r, "SoundWorld-Yamnet-Worker");t.setDaemon(true);return t;
        });
        AudioDeviceInfo routed = rec.getRoutedDevice();
        actualInput = routed != null ? String.valueOf(routed.getProductName()) : "Маршрут ещё не определён";
        actualKind = routed != null ? String.valueOf(routed.getType()) : "unknown";
        actualInputType = routed != null ? routed.getType() : -1;
        micRouteGeneration.incrementAndGet();
        skippedInferenceWindows = 0;
        inferenceHealthy = new AtomicBoolean(true);
        inferenceBusy = new AtomicBoolean(false);
        scheduledWindows = 0;
        batteryThrottledWindows = 0;
        analysisStride = 1;
        // Publish ownership atomically with STOP's cutoff; do not hold this
        // short ordering lock across any recorder or model I/O.
        requireCaptureStartup(epoch);
        synchronized (captureStopQueueLock) {
          if (epoch!=captureEpoch.get() || !captureLifecycleAllowed || stepsDestroyed)
            throw new IllegalStateException("Запуск отменён");
          activeCaptureEpoch = epoch;
          processedAmbientEpoch=-1;processedAmbientExtendedEpoch=-1;processedAmbientTransportEpoch=-1;
          SoundWorldAmbientTexture.clear();
          capturing.set(true);
        }
        powerRefreshBusy = new AtomicBoolean(false);
        if (classify) {
          // A plain microphone routing probe does no YAMNet inference and
          // should not run periodic battery/thermal Binder queries.
          powerWorker = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r,"SoundWorld-Power-Policy");
            t.setDaemon(true);
            return t;
          });
          schedulePowerRefresh(epoch);
        }
        final AudioRecord active = rec;
        final int activeSampleRate = captureRate;
        final AtomicBoolean sessionBusy = inferenceBusy;
        final AtomicBoolean sessionHealthy = inferenceHealthy;
        captureThread = new Thread(() -> readMic(active, epoch, activeSampleRate, sessionBusy, sessionHealthy), "SoundWorld-Microphone-Probe");
        captureThread.setDaemon(true);
        requireCaptureStartup(epoch);
        captureThread.start();
        // Once the read thread exists, use its normal ordered cleanup;
        // never close a classifier directly while inference may be active.
        if (!currentCapture(active,epoch) || !granted(Manifest.permission.RECORD_AUDIO)) {
          stopProbeInternal();call.reject("Запуск микрофона отменён");return;
        }
        JSObject r = new JSObject(); r.put("started", true); r.put("captureEpoch",epoch); call.resolve(r);
      } catch (Exception ex) {
        // A failed capture start must release EVERY resource opened so far,
        // including both policy and inference workers, and never leave a
        // running AudioRecord holding the phone microphone.
        capturing.set(false);
        ExecutorService failedInference = inferenceWorker; inferenceWorker = null;
        if (failedInference != null) failedInference.shutdownNow();
        if (rec != null) {
          try {
            if (rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) rec.stop();
          } catch (Exception ignored) {}
          try { rec.release(); } catch (Exception ignored) {}
        }
        if (preparedClassifier != null) try { preparedClassifier.close(); } catch (Exception ignored) {}
        if (powerWorker != null) powerWorker.shutdownNow();
        powerWorker = null;
        recorder = null; analyzer = null; analysisActive = false;
        activeCaptureEpoch = -1;
        actualInput = ""; actualKind = ""; actualInputType = -1; captureRateHz = 0;
        call.reject("Не удалось открыть микрофон: " + ex.getMessage());
      }
    }
  }

  private boolean currentCapture(AudioRecord rec, long epoch) {
    return captureLifecycleAllowed && !stepsDestroyed && epoch>=lastStopEpoch &&
        SoundWorldCapturePolicy.canEmit(rec, recorder, epoch, activeCaptureEpoch, capturing.get());
  }

  private void readMic(AudioRecord rec, long epoch, int sampleRate, AtomicBoolean busy, AtomicBoolean healthy) {
    short[] samples = new short[sampleRate / 10];
    final SoundWorldMicResampler resampler = sampleRate == 48000 ? new SoundWorldMicResampler() : null;
    long lastReport = 0;
    // 15600 samples = 975 ms, the input window required by YAMNet.
    final float[] soundWindow = new float[15600];
    int soundFilled = 0;
    int priorInputType = -1;
    int priorInputDeviceId = -1;
    long windowGeneration=-1;
    long zeroReadSince=-1;
    try {
      while (currentCapture(rec, epoch) && healthy.get()) {
        if(!granted(Manifest.permission.RECORD_AUDIO))break;
        long generationBefore=micRouteGeneration.get();
        AudioDeviceInfo inputBefore=rec.getRoutedDevice();
        int n = rec.read(samples, 0, samples.length);
        if (!currentCapture(rec, epoch)||!granted(Manifest.permission.RECORD_AUDIO)||!healthy.get()) break;
        if (n <= 0) {
          if (n < 0) sendError("Ошибка чтения микрофона: " + n);
          if (n < 0) break;
          // Allow a short route transition, but stop a stalled zero-read
          // stream rather than recording nothing and consuming battery.
          long zeroNow=SystemClock.elapsedRealtime();
          if(zeroReadSince<0)zeroReadSince=zeroNow;
          if(zeroNow-zeroReadSince>=5000){
            sendError("Микрофон перестал передавать звуковые данные");break;
          }
          SystemClock.sleep(10);
          continue;
        }
        zeroReadSince=-1;
        // Do not combine samples from two distinct microphones into one
        // YAMNet window. A headset hotplug can happen during AudioRecord.read.
        AudioDeviceInfo inputNow = rec.getRoutedDevice();
        int newInputType = inputNow != null ? inputNow.getType() : -1;
        int newInputDeviceId = inputNow != null ? inputNow.getId() : -1;
        boolean routeChanged = newInputDeviceId != priorInputDeviceId ||
            newInputType != priorInputType ||
            (inputBefore==null?inputNow!=null:inputNow==null||
              inputBefore.getId()!=newInputDeviceId||inputBefore.getType()!=newInputType);
        if (routeChanged) {
          long changedGeneration=micRouteGeneration.incrementAndGet();
          SoundWorldAmbientTexture.clear();
          if(currentCapture(rec,epoch)){
            JSObject changed=new JSObject();
            changed.put("changed",true);
            changed.put("routeGeneration",changedGeneration);
            notifyListeners("audioRouteChanged",changed);
          }
        }
        // A hotplug callback can increment the generation even when Android
        // reports the same device ID again. Never relabel an old partial
        // classifier window as new evidence.
        final long readGeneration=micRouteGeneration.get();
        if(routeChanged||windowGeneration!=readGeneration||generationBefore!=readGeneration){
          soundFilled=0;
          java.util.Arrays.fill(soundWindow,0f);
          if(resampler!=null)resampler.reset();
          windowGeneration=readGeneration;
          routeChanged=true;
        }
        priorInputType = newInputType;
        priorInputDeviceId = newInputDeviceId;
        long now = SystemClock.elapsedRealtime();
        AudioClassifier cls = analyzer;
        if (cls != null && healthy.get() && !routeChanged && newInputDeviceId >= 0) {
          for (int i = 0; i < n; i++) {
            float mapped = resampler == null ? samples[i] / 32768f : resampler.push(samples[i]);
            if (Float.isNaN(mapped)) continue; // 48kHz FIR emits one genuine 16kHz sample per 3 inputs
            soundWindow[soundFilled++] = mapped;
            if (soundFilled == soundWindow.length) {
              soundFilled = 0;
              // Refresh thermal/battery conditions roughly every six windows.
              int windowNumber = ++scheduledWindows;
              if (windowNumber % 6 == 0) schedulePowerRefresh(epoch);
              // Real capture continues; only duplicate heavy inference is
              // throttled. Even under severe heat process every third window.
              if (windowNumber % analysisStride != 0) {
                batteryThrottledWindows++;
                continue;
              }
              // Never block the recorder thread on neural-network inference.
              ExecutorService worker = inferenceWorker;
              if (worker != null && busy.compareAndSet(false, true)) {
                float[] windowCopy = soundWindow.clone();
                final long scheduledGeneration = readGeneration;
                final int scheduledInputType = priorInputType;
                final int scheduledInputDeviceId = priorInputDeviceId;
                final long capturedAt = System.currentTimeMillis();
                try { worker.execute(() -> {
                  try {
                    if (currentCapture(rec, epoch) &&
                        scheduledGeneration == micRouteGeneration.get())
                      classifyWindow(cls, windowCopy, rec, epoch, healthy,
                        scheduledGeneration, scheduledInputType, scheduledInputDeviceId, capturedAt);
                  } finally {
                    java.util.Arrays.fill(windowCopy, 0f);
                    busy.set(false);
                  }
                }); }
                catch (java.util.concurrent.RejectedExecutionException ex) {
                  java.util.Arrays.fill(windowCopy, 0f);
                  busy.set(false);
                }
              } else skippedInferenceWindows++;
            }
          }
        }
        if(routeChanged||newInputDeviceId<0)continue;
        if (now - lastReport < 250) continue;
        if (!currentCapture(rec, epoch)) break;
        final long levelGeneration=readGeneration;
        if(!currentInferenceRoute(rec,epoch,levelGeneration,newInputType,newInputDeviceId))continue;
        double squares = 0;
        for (int i = 0; i < n; i++) squares += (double)samples[i] * samples[i];
        float rms = (float)(Math.sqrt(squares / n) / 32768.0);
        AudioDeviceInfo routed = rec.getRoutedDevice();
        if(routed==null||routed.getId()!=newInputDeviceId||routed.getType()!=newInputType||
           !currentInferenceRoute(rec,epoch,levelGeneration,newInputType,newInputDeviceId))continue;
        if (routed != null) {
          actualInput = String.valueOf(routed.getProductName());
          actualKind = String.valueOf(routed.getType());
          actualInputType = routed.getType();
        } else {
          actualInput = "Маршрут ещё не определён";
          actualKind = "unknown";
          actualInputType = -1;
        }
        JSObject data = new JSObject();
        data.put("rms", rms); data.put("timestamp", System.currentTimeMillis());
        data.put("input", actualInput);
        data.put("routeGeneration",levelGeneration);
        data.put("captureEpoch",epoch);
        if(!currentInferenceRoute(rec,epoch,levelGeneration,newInputType,newInputDeviceId))continue;
        lastReport = now;
        notifyListeners("micLevel", data);
      }
    } catch (Exception ex) {
      if (currentCapture(rec,epoch)) sendError("Сбой микрофона: " + ex.getMessage());
    } finally {
      java.util.Arrays.fill(samples, (short)0);
      java.util.Arrays.fill(soundWindow, 0f);
      // A read failure must not leave a recorder/microphone owned indefinitely.
      synchronized (captureLock) {
        if (recorder == rec) stopProbeInternal();
      }
    }
  }

  private boolean currentInferenceRoute(AudioRecord rec,long epoch,long generation,int inputType,int inputId) {
    if(!currentCapture(rec,epoch)||generation!=micRouteGeneration.get()||
        !granted(Manifest.permission.RECORD_AUDIO))return false;
    try {
      AudioDeviceInfo actual=rec.getRoutedDevice();
      return actual!=null&&actual.getId()==inputId&&actual.getType()==inputType&&
        currentCapture(rec,epoch)&&generation==micRouteGeneration.get()&&
        granted(Manifest.permission.RECORD_AUDIO);
    }catch(RuntimeException ignored){return false;}
  }

  private void classifyWindow(AudioClassifier cls, float[] samples,
                              AudioRecord rec, long epoch, AtomicBoolean healthy,
                              long scheduledGeneration, int scheduledInputType, int scheduledInputDeviceId, long capturedAt) {
    try {
      if (!currentInferenceRoute(rec,epoch,scheduledGeneration,scheduledInputType,scheduledInputDeviceId)) return;
      AudioDataFormat format = AudioDataFormat.builder().setSampleRate(16000f).build();
      AudioData audioData = AudioData.create(format, samples.length);
      audioData.load(samples);
      AudioClassifierResult result = cls.classify(audioData);
      if (!currentInferenceRoute(rec,epoch,scheduledGeneration,scheduledInputType,scheduledInputDeviceId)) return;
      if(System.currentTimeMillis()<capturedAt||System.currentTimeMillis()-capturedAt>12000)return;
      // MediaPipe may expose multiple windows/heads. Select the strongest
      // actual distinct labels globally, not the first three encountered.
      java.util.Map<String,Float> strongest=new java.util.TreeMap<>();
      for (ClassificationResult window : result.classificationResults()) {
        for (Classifications head : window.classifications()) {
          for (Category category : head.categories()) {
            float score=category.score();
            String label=category.categoryName();
            if(!Float.isFinite(score)||score<0.18f||score>1f||label==null||label.trim().isEmpty())continue;
            Float previous=strongest.get(label);
            if(previous==null||score>previous)strongest.put(label,score);
          }
        }
      }
      java.util.List<java.util.Map.Entry<String,Float>> ranked=new java.util.ArrayList<>(strongest.entrySet());
      ranked.sort((a,b)->Float.compare(b.getValue(),a.getValue()));
      if(processedAmbientEpoch==epoch&&System.currentTimeMillis()-capturedAt<=2500){
        SoundWorldPlaybackService output=SoundWorldPlaybackService.current();
        if(output!=null&&output.isAudible()){
          int session=output.sessionId(),start=output.startRequestId();
          final boolean extended=processedAmbientExtendedEpoch==epoch;
          final boolean transport=processedAmbientTransportEpoch==epoch;
          SoundWorldAmbientTexture.observe(strongest,samples,android.os.SystemClock.elapsedRealtime(),
            session,start,epoch,scheduledGeneration,extended,transport,()->processedAmbientEpoch==epoch&&
              extended==(processedAmbientExtendedEpoch==epoch)&&transport==(processedAmbientTransportEpoch==epoch)&&
              currentInferenceRoute(rec,epoch,scheduledGeneration,scheduledInputType,scheduledInputDeviceId)&&
              SoundWorldPlaybackService.current()==output&&output.sessionId()==session&&output.startRequestId()==start);
        }
      }
      String source = (scheduledInputType == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
        scheduledInputType == AudioDeviceInfo.TYPE_BLE_HEADSET)
        ? "bluetoothMic" : (scheduledInputType == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
        scheduledInputType == AudioDeviceInfo.TYPE_USB_HEADSET ||
        scheduledInputType == AudioDeviceInfo.TYPE_USB_DEVICE)
        ? "headsetMic" : scheduledInputType == AudioDeviceInfo.TYPE_BUILTIN_MIC
        ? "phoneMic" : "unknown";
      if("unknown".equals(source))return;
      for(int i=0;i<Math.min(3,ranked.size());i++){
        if(!currentInferenceRoute(rec,epoch,scheduledGeneration,scheduledInputType,scheduledInputDeviceId))return;
        if(System.currentTimeMillis()<capturedAt||System.currentTimeMillis()-capturedAt>12000)return;
        java.util.Map.Entry<String,Float> prediction=ranked.get(i);
        JSObject data=new JSObject();
        data.put("label",prediction.getKey());
        data.put("confidence",prediction.getValue());
        data.put("timestamp",capturedAt);
        data.put("source",source);
        data.put("routeGeneration",scheduledGeneration);
        data.put("captureEpoch",epoch);
        if(!currentInferenceRoute(rec,epoch,scheduledGeneration,scheduledInputType,scheduledInputDeviceId))return;
        notifyListeners("yamnet",data);
      }
    } catch (Exception ex) {
      if (currentCapture(rec, epoch) && healthy.getAndSet(false))
        sendError("Ошибка YAMNet: " + ex.getMessage());
      // The capture loop observes healthy=false and releases this recorder.
      // A failed classifier must not retain an unused microphone.
    }
  }

  private void sendError(String message) {
    JSObject error = new JSObject(); error.put("message", message);
    notifyListeners("analysisError", error);
  }

  private void stopProbeInternal() {
    synchronized (captureLock) {
      capturing.set(false);
      processedAmbientEpoch=-1;processedAmbientExtendedEpoch=-1;processedAmbientTransportEpoch=-1;
      SoundWorldAmbientTexture.clear();
      long stoppedCaptureEpoch=activeCaptureEpoch;
      activeCaptureEpoch = -1;
      long stoppedGeneration=micRouteGeneration.incrementAndGet();
      AudioRecord rec = recorder; recorder = null;
      if(rec!=null){
        JSObject event=new JSObject();
        event.put("changed",true);
        event.put("routeGeneration",stoppedGeneration);
        event.put("captureStopped",true);
        event.put("captureEpoch",stoppedCaptureEpoch);
        notifyListeners("audioRouteChanged",event);
      }
      AudioClassifier cls = analyzer; analyzer = null;
      analysisActive = false;
      ExecutorService worker = inferenceWorker; inferenceWorker = null;
      ExecutorService policy = powerWorker; powerWorker = null;
      if (policy != null) policy.shutdownNow();
      if (worker != null) worker.shutdownNow();
      if (rec != null) {
        try { if (rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) rec.stop(); } catch (Exception ignored) {}
        try { rec.release(); } catch (Exception ignored) {}
      }
      // Close the model exactly once after its final inference has terminated.
      // A six-second warning is not a license to abandon native resources.
      // While cleanup is pending, new capture starts are rejected instead
      // of allocating additional models on a malfunctioning audio driver.
      if (cls != null) {
        if (worker == null || worker.isTerminated()) {
          try { cls.close(); } catch (Exception ignored) {}
        } else {
          inferenceCleanupPending.set(true);
          final ExecutorService closingWorker = worker;
          Thread closing = new Thread(() -> {
            boolean warned=false;
            boolean interrupted=false;
            long deadline=SystemClock.elapsedRealtime()+6000;
            try {
              while (true) {
                try {
                  if (closingWorker.awaitTermination(1, TimeUnit.SECONDS)) break;
                } catch (InterruptedException e) { interrupted=true; }
                if (!warned && SystemClock.elapsedRealtime()>=deadline) {
                  warned=true;
                  sendError("YAMNet освобождает ресурсы дольше 6 секунд");
                }
              }
              try { cls.close(); } catch (Exception ignored) {}
            } finally {
              inferenceCleanupPending.set(false);
              if (interrupted) Thread.currentThread().interrupt();
            }
          }, "SoundWorld-Yamnet-Close");
          closing.setDaemon(true);
          closing.start();
        }
      }
      actualInput = ""; actualKind = ""; actualInputType = -1; captureRateHz = 0;
    }
  }

  // Stopping an AudioRecord may wait for an in-flight microphone read or inference.
  // Never run the blocking release on the Android/Capacitor UI thread.
  private void enqueueCaptureStop(PluginCall call) {
    synchronized (captureStopQueueLock) {
      // The STOP cutoff was already revoked by stopAsync. Bound only
      // waiting bridge receipts, never the actual hardware release.
      if (call != null) {
        if(pendingStopCalls.size()>=8){
          call.reject("Остановка микрофона уже выполняется");return;
        }
        pendingStopCalls.add(call);
      }
      if (captureStopScheduled) return;
      captureStopScheduled=true;
    }
    try {
      captureCommands.execute(() -> {
        for (;;) {
          final long processedEpoch=lastStopEpoch;
          Exception problem=null;
          try {
            synchronized (captureLock) {
              if (activeCaptureEpoch < processedEpoch) stopProbeInternal();
            }
          } catch (Exception ex) { problem=ex; }
          final ArrayList<PluginCall> callbacks;
          synchronized (captureStopQueueLock) {
            // A newer STOP may have arrived after the worker checked the
            // old epoch. Do not acknowledge it until its own cutoff is met.
            if (problem==null && lastStopEpoch>processedEpoch) continue;
            callbacks=new ArrayList<>(pendingStopCalls);
            pendingStopCalls.clear();
            captureStopScheduled=false;
          }
          for (PluginCall request : callbacks) {
            if (problem != null) request.reject("Ошибка остановки микрофона");
            else { JSObject result=new JSObject();result.put("stopped", true);request.resolve(result); }
          }
          return;
        }
      });
    } catch (RejectedExecutionException e) {
      final ArrayList<PluginCall> callbacks;
      synchronized (captureStopQueueLock) {
        callbacks=new ArrayList<>(pendingStopCalls);
        pendingStopCalls.clear();
        captureStopScheduled=false;
      }
      for (PluginCall request : callbacks) request.reject("Очередь микрофона перегружена");
    }
  }

  private void revokeCaptureEpoch() {
    // Publish the new cutoff atomically with reservation. Two concurrent
    // STOP calls cannot overwrite a newer cutoff with an older epoch.
    synchronized (captureStopQueueLock) {
      lastStopEpoch=captureEpoch.incrementAndGet();
      processedAmbientEpoch=-1;processedAmbientExtendedEpoch=-1;processedAmbientTransportEpoch=-1;
      SoundWorldAmbientTexture.clear();
    }
  }

  private void stopAsync(PluginCall call) {
    revokeCaptureEpoch();
    enqueueCaptureStop(call);
  }

  @PluginMethod
  public void stopMicrophoneProbe(PluginCall call) { stopAsync(call); }

  @PluginMethod
  public void stopAnalysis(PluginCall call) { stopAsync(call); }

  @PluginMethod
  public void performanceSnapshot(PluginCall call) {
    // A slow Android Binder call must never block navigation/WebView work.
    // Reject overlapping requests rather than building up an executor backlog.
    if (!snapshotInFlight.compareAndSet(false, true)) {
      call.reject("Предыдущее измерение устройства ещё выполняется");
      return;
    }
    try {
      snapshotWorker.execute(() -> {
        try {
          JSObject result = new JSObject();
          ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
          if (am != null) {
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(memory);
            result.put("ramMb", memory.availMem / (1024L * 1024L));
            result.put("lowMemory", memory.lowMemory);
          }
          BatteryManager battery = (BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
          if (battery != null) {
            int capacity = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            if (capacity >= 0 && capacity <= 100) result.put("battery", capacity);
          }
          PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
          if (power != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            result.put("thermalStatus", power.getCurrentThermalStatus());
            result.put("powerSaveMode", power.isPowerSaveMode());
          }
          result.put("elapsedSec", (SystemClock.elapsedRealtime() - appStartedAt) / 1000L);
          result.put("inferenceSkipped", skippedInferenceWindows);
          result.put("inferenceThrottled", batteryThrottledWindows);
          result.put("analysisStride", analysisStride);
          result.put("analysisActive", analysisActive);
          result.put("captureRateHz", captureRateHz);
          result.put("batteryMode", batteryMode);
          result.put("recording", capturing.get());
          // Never invent CPU temperature or audio glitches.
          call.resolve(result);
        } catch (Exception ex) {
          call.reject("Не удалось измерить состояние устройства: " + ex.getMessage());
        } finally {
          snapshotInFlight.set(false);
        }
      });
    } catch (java.util.concurrent.RejectedExecutionException ex) {
      snapshotInFlight.set(false);
      call.reject("Служба измерения устройства остановлена");
    }
  }

  @PluginMethod
  public void actualMicrophone(PluginCall call) {
    // Never wait for a vendor AudioRecord or captureLock on the bridge
    // thread. At most one read is queued behind a coalesced route update.
    if(stepsDestroyed||!routeReadPending.compareAndSet(false,true)){
      call.reject("Предыдущее чтение маршрута ещё выполняется");return;
    }
    final long requestedEpoch=activeCaptureEpoch;
    try{
      routeWorker.execute(()->{
        try{
          JSObject r = new JSObject();
          synchronized(captureLock) {
            AudioRecord active=recorder;
            final long epoch=activeCaptureEpoch;
            boolean recording=active!=null&&epoch==requestedEpoch&&currentCapture(active,epoch)&&
              granted(Manifest.permission.RECORD_AUDIO);
            final long generation=micRouteGeneration.get();
            AudioDeviceInfo routed=null;
            if(recording) {
              try {routed=active.getRoutedDevice();} catch(RuntimeException ignored) {}
              // STOP, permission loss or route change may have won while
              // Android was inside getRoutedDevice. Never confirm old data.
              recording=currentCapture(active,epoch)&&granted(Manifest.permission.RECORD_AUDIO);
              if(!recording||generation!=micRouteGeneration.get())routed=null;
            }
            int type=routed==null?-1:routed.getType();
            String category=type==AudioDeviceInfo.TYPE_BUILTIN_MIC?"phone":
              (type==AudioDeviceInfo.TYPE_WIRED_HEADSET||type==AudioDeviceInfo.TYPE_USB_HEADSET||
               type==AudioDeviceInfo.TYPE_USB_DEVICE||type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO||
               type==AudioDeviceInfo.TYPE_BLE_HEADSET)?"headset":"unknown";
            r.put("active",recording);
            r.put("name",routed==null?"":String.valueOf(routed.getProductName()));
            r.put("kind",routed==null?"unknown":String.valueOf(type));
            r.put("output","Не проверен");
            r.put("inputType",type);
            r.put("inputCategory",category);
            r.put("routeConfirmed",recording&&routed!=null&&!"unknown".equals(category));
          }
          call.resolve(r);
        }catch(RuntimeException error){call.reject("Не удалось прочитать маршрут микрофона");}
        finally{routeReadPending.set(false);}
      });
    }catch(RejectedExecutionException error){
      routeReadPending.set(false);
      call.reject("Служба маршрутизации остановлена");
    }
  }

  @PluginMethod
  public void startSteps(PluginCall call) {
    synchronized(stepCommandLock){
      if(!stepsLifecycleAllowed||stepsDestroyed||stepHandler==null){
        call.reject("Activity не активна");return;
      }
      if(stepStartQueued){call.reject("Запуск шагомера ещё выполняется");return;}
      final long revision=stepCommandRevision.get();
      stepStartQueued=true;
      if(!stepHandler.post(()->{
        try{startStepsOnWorker(call,revision);}
        finally{synchronized(stepCommandLock){stepStartQueued=false;}}
      })){
        stepStartQueued=false;call.reject("Служба шагомера остановлена");
      }
    }
  }

  private void startStepsOnWorker(PluginCall call,long revision) {
    if (!currentStepCommand(revision)) {stopStepsInternal();call.reject("Activity не активна");return;}
    if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {stopStepsInternal();call.reject("Разрешите физическую активность");return;}
    if (sensorManager == null) sensorManager = (SensorManager)getContext().getSystemService(Context.SENSOR_SERVICE);
    if (sensorManager == null) {call.reject("Датчики недоступны");return;}
    if(listeningSteps&&activeStepCommandRevision!=revision&&!stopStepsInternal()){
      call.reject("Предыдущий шагомер ещё занят");return;
    }
    if(!listeningSteps){
      if(stepsReleasePending&&!stopStepsInternal()){
        call.reject("Предыдущий шагомер ещё занят");return;
      }
      try{
        stepDetector = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        if(stepDetector==null)stepDetector=sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if(stepDetector==null){call.reject("Датчик шагов отсутствует");return;}
        if (!currentStepCommand(revision)) {stopStepsInternal();call.reject("Activity не активна");return;}
        if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {stopStepsInternal();call.reject("Разрешите физическую активность");return;}
        lastCounterValue=-1;
        stepSessionStartNanos=SystemClock.elapsedRealtimeNanos();
        lastStepEventNanos=0;
        // A vendor exception may occur after installing a listener.
        stepsReleasePending=true;
        listeningSteps=sensorManager.registerListener(this,stepDetector,SensorManager.SENSOR_DELAY_NORMAL,stepHandler);
        if(!listeningSteps&&stepDetector.getType()==Sensor.TYPE_STEP_DETECTOR){
          if(!stopStepsInternal()){call.reject("Предыдущий шагомер ещё занят");return;}
          if (!currentStepCommand(revision)) {call.reject("Activity не активна");return;}
          if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {call.reject("Разрешите физическую активность");return;}
          stepDetector=sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
          if(stepDetector!=null){
            if (!currentStepCommand(revision)) {stopStepsInternal();call.reject("Activity не активна");return;}
            if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {stopStepsInternal();call.reject("Разрешите физическую активность");return;}
            stepSessionStartNanos=SystemClock.elapsedRealtimeNanos();
            stepsReleasePending=true;
            listeningSteps=sensorManager.registerListener(this,stepDetector,SensorManager.SENSOR_DELAY_NORMAL,stepHandler);
          }
        }
      }catch(RuntimeException error){
        stopStepsInternal();call.reject("Не удалось включить шагомер");return;
      }
    }
    if (!currentStepCommand(revision)) {
      stopStepsInternal();call.reject("Activity не активна");return;
    }
    if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {
      stopStepsInternal();call.reject("Разрешите физическую активность");return;
    }
    if (!listeningSteps) {stopStepsInternal();call.reject("Не удалось включить шагомер");return;}
    // Commit against the same short lock as STOP reservation, never hold
    // it across registerListener/unregisterListener or other vendor I/O.
    long confirmedEpoch=0;
    synchronized(stepCommandLock){
      if(currentStepCommand(revision)){
        if(activeStepCaptureEpoch==0)activeStepCaptureEpoch=nextStepCaptureEpoch.incrementAndGet();
        activeStepCommandRevision=revision;
        confirmedEpoch=activeStepCaptureEpoch;
      }
    }
    if(confirmedEpoch==0||!watchStepPermission(revision,confirmedEpoch)){
      stopStepsInternal();call.reject("Запуск шагомера отменён");return;
    }
    JSObject r = new JSObject();r.put("started", true);
    r.put("stepCaptureEpoch",confirmedEpoch);call.resolve(r);
  }

  /** Optional step effect accepts only a live admitted, still-current physical
   * event, never a diagnostic reading or a fabricated JS timestamp. */
  @PluginMethod
  public void updateStepAccent(PluginCall call){
    Long epoch=call.getLong("stepCaptureEpoch"),serial=call.getLong("serial"),wall=call.getLong("timestamp");
    Integer bpm=call.getInt("bpm"),strength=call.getInt("strength");
    boolean percussion=Boolean.TRUE.equals(call.getBoolean("percussion"));
    boolean halfTime=Boolean.TRUE.equals(call.getBoolean("halfTime"));
    if(epoch==null||serial==null||wall==null||bpm==null||strength==null||
        stepHandler==null){call.reject("Некорректный акцент шагов");return;}
    final long revision=stepCommandRevision.get();
    if(!stepHandler.post(()->{
      synchronized(stepCommandLock){
        if(!currentStepCommand(revision)||!listeningSteps||epoch!=activeStepCaptureEpoch||
            serial<=stepAccentRevision||!granted(Manifest.permission.ACTIVITY_RECOGNITION)){
          call.reject("Сеанс шагомера отозван");return;
        }
        stepAccentRevision=serial;
        if(strength==0){
          SoundWorldAmbientTexture.StepAccent.clear(epoch);
        }else{
          long now=SystemClock.elapsedRealtimeNanos();
          SoundWorldPlaybackService output=SoundWorldPlaybackService.current();
          if(wall!=lastObservedStepWall||lastObservedStepNanos<=0||
              now<lastObservedStepNanos||now-lastObservedStepNanos>1_200_000_000L||
              bpm<55||bpm>180||(strength!=6&&strength!=12&&strength!=18)||
              output==null||!output.readyForPcm()){
            call.reject("Нет актуального шага и аудиосеанса");return;
          }
          SoundWorldAmbientTexture.StepAccent.update(epoch,output.sessionId(),output.startRequestId(),
              lastObservedStepNanos,bpm,strength,percussion,halfTime);
        }
      }
      JSObject result=new JSObject();result.put("configured",true);call.resolve(result);
    }))call.reject("Служба шагомера остановлена");
  }

  @PluginMethod
  public void stopSteps(PluginCall call) {queueStepsStop(call);}

  private void queueStepsStop(PluginCall call){
    synchronized(stepCommandLock){
      // Revoke even before the vendor worker can run. A quick Pause/Resume
      // must not revalidate an old START or queued step event.
      stepCommandRevision.incrementAndGet();
      SoundWorldAmbientTexture.StepAccent.clear(activeStepCaptureEpoch);
      if(call!=null){
        if(stepStopCalls.size()>=8){call.reject("Очередь остановки шагомера занята");return;}
        stepStopCalls.add(call);
      }
      if(stepStopQueued)return;
      stepStopQueued=true;
      if(stepHandler!=null&&stepHandler.post(this::completeStepsStop))return;
      stepStopQueued=false;
      for(PluginCall pending:stepStopCalls)pending.reject("Служба шагомера остановлена");
      stepStopCalls.clear();
    }
  }

  private void completeStepsStop(){
    boolean released=false;
    try{released=stopStepsInternal();}
    finally{
      ArrayList<PluginCall> callbacks;
      synchronized(stepCommandLock){
        callbacks=new ArrayList<>(stepStopCalls);
        stepStopCalls.clear();stepStopQueued=false;
      }
      for(PluginCall pending:callbacks){
        try{
          if(!released)pending.reject("Android не подтвердил освобождение шагомера");
          else {JSObject result=new JSObject();result.put("stopped",true);pending.resolve(result);}
        }catch(RuntimeException ignored){/* release remaining callers */}
      }
    }
  }

  private void closeStepWorker(){
    queueStepsStop(null);
    synchronized(stepCommandLock){
      // Drain the already posted release. New START is rejected by destroy.
      if(stepThread!=null)stepThread.quitSafely();
    }
  }

  private boolean stopStepsInternal() {
    // Revoke evidence BEFORE a possibly failing vendor call. Keep an
    // unresolved hardware owner for the next explicit release attempt.
    long endedStepCaptureEpoch=activeStepCaptureEpoch;
    SoundWorldAmbientTexture.StepAccent.clear(endedStepCaptureEpoch);
    lastObservedStepNanos=lastObservedStepWall=stepAccentRevision=0;
    activeStepCaptureEpoch=0;
    activeStepCommandRevision=-1;
    listeningSteps = false;
    cancelStepPermissionWatch();
    stepDetector=null;
    lastCounterValue=-1;
    stepSessionStartNanos=0;
    lastStepEventNanos=0;
    if(endedStepCaptureEpoch>0){
      // Evidence revocation, not a successful unregister receipt.
      try{
        JSObject ended=new JSObject();
        ended.put("stepCaptureEpoch",endedStepCaptureEpoch);
        notifyListeners("stepCaptureEnded",ended);
      }catch(RuntimeException ignored){}
    }
    if(stepsReleasePending){
      try{
        if(sensorManager==null)return false;
        sensorManager.unregisterListener(this);
        stepsReleasePending=false;
      }catch(RuntimeException error){return false;}
    }
    return true;
  }

  @Override
  public void onSensorChanged(SensorEvent event) {
    final long revision=activeStepCommandRevision;
    if (!currentStepCommand(revision) || !listeningSteps || stepDetector==null || event.sensor!=stepDetector) return;
    if (!granted(Manifest.permission.ACTIVITY_RECOGNITION)) {
      stopStepsInternal();return;
    }
    int type=event.sensor.getType();
    long when=SoundWorldStepTime.currentEventEpochMillis(event.timestamp,
      stepSessionStartNanos,lastStepEventNanos,SystemClock.elapsedRealtimeNanos(),System.currentTimeMillis());
    // Validate BEFORE changing the cumulative sensor baseline.
    if(when<0)return;
    boolean discontinuity=false;
    if(type==Sensor.TYPE_STEP_COUNTER){
      if(event.values.length<1||!Float.isFinite(event.values[0])||event.values[0]<0||
          event.values[0]!=(long)event.values[0])return;
      long value=(long)event.values[0];
      long previous=lastCounterValue;
      lastCounterValue=value;
      lastStepEventNanos=event.timestamp;
      if(previous<0||value==previous)return;
      discontinuity=value-previous!=1;
    }else if(type==Sensor.TYPE_STEP_DETECTOR){
      lastStepEventNanos=event.timestamp;
    }else return;
    JSObject r = new JSObject();
    r.put("timestamp", when);
    r.put("stepCaptureEpoch",activeStepCaptureEpoch);
    r.put("sensor",type==Sensor.TYPE_STEP_COUNTER?"TYPE_STEP_COUNTER":"TYPE_STEP_DETECTOR");
    // A cumulative jump/reset is evidence of a gap, not an individual step.
    // Emit the invalidation immediately without inventing missing step times.
    r.put("discontinuity",discontinuity);
    r.put("stepObserved",!discontinuity);
    // Final fence after native reads. JS also matches the capture epoch.
    if(currentStepCommand(revision)){
      if(discontinuity){
        lastObservedStepNanos=lastObservedStepWall=0;
        SoundWorldAmbientTexture.StepAccent.clear(activeStepCaptureEpoch);
      }else{
        lastObservedStepNanos=event.timestamp;lastObservedStepWall=when;
      }
    }
    if(currentStepCommand(revision))notifyListeners("step", r);
  }

  @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}

  private void stopForLifecycle(String threadName) {
    revokeCaptureEpoch();
    enqueueCaptureStop(null);
  }

  @Override protected void handleOnResume() {
    super.handleOnResume();
    if(!stepsDestroyed){stepsLifecycleAllowed=true;captureLifecycleAllowed=true;updateSensorForeground(true,true);}
  }

  @Override protected void handleOnPause() {
    stepsLifecycleAllowed=false;
    captureLifecycleAllowed=false;
    updateSensorForeground(false,true);
    routeUpdateRevision.incrementAndGet();
    // Offload blocking recorder release to a worker. Background media service is separate.
    stopForLifecycle("SoundWorld-Lifecycle-Stop");
    queueStepsStop(null);
    super.handleOnPause();
  }

  @Override protected void handleOnDestroy() {
    stepsDestroyed=true;stepsLifecycleAllowed=false;captureLifecycleAllowed=false;
    updateSensorForeground(false,true);
    routeUpdateRevision.incrementAndGet();
    if (routingManager != null && audioDeviceObserver != null) {
      routingManager.unregisterAudioDeviceCallback(audioDeviceObserver);
      audioDeviceObserver = null;
    }
    routeWorker.shutdownNow();
    unregisterResourcePressure();
    snapshotWorker.shutdownNow();
    stopForLifecycle("SoundWorld-Destroy-Stop");
    captureCommands.shutdown();
    closeStepWorker();
    super.handleOnDestroy();
  }
}
