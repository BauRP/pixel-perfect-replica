package kz.soundworld.ar;

import android.content.Intent;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * PCM sink only. No WebView UI is allowed to claim LIVE from an accepted buffer:
 * status().audible is true only after AudioTrack actually writes valid PCM.
 */
@CapacitorPlugin(name = "SoundWorldPlayback")
public class SoundWorldPlaybackPlugin extends Plugin {
  private final android.os.Handler lifecycleHandler=new android.os.Handler(android.os.Looper.getMainLooper());

  private volatile boolean observingStops=false;
  private volatile boolean destroyed=false;
  private final SoundWorldPlaybackService.SessionStopObserver stopObserver=(sessionId,startRequestId,reason)->{
    if(destroyed||!observingStops)return;
    JSObject event=new JSObject();
    event.put("sessionId",sessionId);
    event.put("startRequestId",startRequestId);
    event.put("reason",reason);
    notifyListeners("sessionStopped",event);
  };
  @Override public void load(){
    observingStops=true;
    SoundWorldPlaybackService.addStopObserver(stopObserver);
  }
  @Override protected void handleOnDestroy(){
    destroyed=true;
    observingStops=false;
    SoundWorldPlaybackService.revokePendingStartupRequest(startupRequest);
    startupToken=null;startupRequest=0;
    SoundWorldPlaybackService.removeStopObserver(stopObserver);
    super.handleOnDestroy();
  }

  // Main-looper-only reservation belonging to this exact WebView command.
  private String startupToken=null;
  private int startupRequest=0;
  @PluginMethod public void start(PluginCall call) {
    if(destroyed){call.reject("Activity уничтожена");return;}
    final String token=call.getString("clientRequestId");
    if(token==null||!token.matches("[a-f0-9]{32}")){call.reject("Нет идентификатора запуска");return;}
    lifecycleHandler.post(()->{
      if(destroyed){call.reject("Activity уничтожена");return;}
      int request=0;
      try {
        // Existing playback is not a fresh startup, even when its PCM queue is empty.
        if(getActivity()==null||getActivity().isFinishing()||getActivity().isDestroyed()||
           !getActivity().getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)){
          call.reject("Откройте приложение, чтобы начать музыку");return;
        }
        request=SoundWorldPlaybackService.reserveStartRequest();
        if(request<=0){call.reject("Предыдущая аудиослужба ещё занята");return;}
        startupToken=token;startupRequest=request;
        Intent intent = new Intent(getContext(), SoundWorldPlaybackService.class)
          .setAction(SoundWorldPlaybackService.ACTION_START)
          .putExtra(SoundWorldPlaybackService.EXTRA_START_REQUEST,request);
        ContextCompat.startForegroundService(getContext(), intent);
        JSObject r = new JSObject();r.put("preparing", true);r.put("startRequestId",request);
        r.put("clientRequestId",token);call.resolve(r);
      } catch (Exception ex) {
        if(request>0)SoundWorldPlaybackService.revokeStartupRequest(request);
        call.reject("Не удалось открыть музыкальную службу: " + ex.getMessage());
      } catch (OutOfMemoryError exhausted) {
        if(request>0)SoundWorldPlaybackService.revokeStartupRequest(request);
        call.reject("Недостаточно оперативной памяти для открытия музыкальной службы");
      }
    });
  }
  @PluginMethod public void cancelStart(PluginCall call){
    if(destroyed){call.reject("Activity уничтожена");return;}
    final String token=call.getString("clientRequestId");
    lifecycleHandler.post(()->{
      if(destroyed){call.reject("Activity уничтожена");return;}
      boolean requested=false;
      if(token!=null&&token.equals(startupToken)&&startupRequest>0){
        int request=startupRequest;
        try{
          requested=SoundWorldPlaybackService.revokeStartupRequest(request);
          SoundWorldPlaybackService service=SoundWorldPlaybackService.current();
          // A previous attempt can have revoked the reservation before an
          // exception during release. Retry only its still-matching service.
          if(service!=null&&service.startRequestId()==request)
            requested=service.retryAbandonedRelease(service.sessionId(),request)||requested;
          startupToken=null;startupRequest=0;
        }catch(RuntimeException ex){
          call.reject("Не удалось отменить запуск: "+ex.getMessage());return;
        }catch(OutOfMemoryError exhausted){
          call.reject("Недостаточно памяти для отмены запуска");return;
        }
      }
      JSObject result=new JSObject();result.put("requested",requested);call.resolve(result);
    });
  }

  @PluginMethod public void appendPcm(PluginCall call) {
    if(destroyed){call.reject("Activity уничтожена");return;}
    String data = call.getString("base64");
    Integer requestedSessionId = call.getInt("sessionId");
    Integer requestedStart=call.getInt("startRequestId");
    if (requestedSessionId == null || requestedSessionId <= 0 || requestedStart==null||requestedStart<=0) {
      call.reject("Аудиосессия не подтверждена");
      return;
    }
    if (data == null || data.length() > 275000) {call.reject("Недопустимый PCM фрагмент");return;}
    SoundWorldPlaybackService service = SoundWorldPlaybackService.current();
    if (service == null) {call.reject("Музыкальная служба не запущена");return;}
    byte[] pcm=null;
    boolean transferred=false;
    try {
      pcm = Base64.decode(data, Base64.DEFAULT);
      // Decoding may outlive this WebView. Never deliver its decoded buffer
      // to a recreated Activity's service; finally wipes untransferred bytes.
      if(destroyed||SoundWorldPlaybackService.current()!=service){
        call.reject("Аудиосессия сменилась");return;
      }
      SoundWorldPlaybackService.EnqueueResult result =
        service.offerPcm(pcm, requestedSessionId,requestedStart);
      transferred=result==SoundWorldPlaybackService.EnqueueResult.ACCEPTED;
      if (result == SoundWorldPlaybackService.EnqueueResult.UNAVAILABLE) {
        call.reject("Аудиослужба остановлена или PCM недопустим");
        return;
      }
      JSObject r=new JSObject();
      r.put("queued", result == SoundWorldPlaybackService.EnqueueResult.ACCEPTED);
      r.put("backpressure", result == SoundWorldPlaybackService.EnqueueResult.BACKPRESSURE);
      call.resolve(r);
    } catch(Exception ex) {call.reject("Ошибка PCM: "+ex.getMessage());}
    catch(OutOfMemoryError exhausted){call.reject("Недостаточно памяти для передачи PCM");}
    finally{if(!transferred&&pcm!=null)java.util.Arrays.fill(pcm,(byte)0);}
  }

  @PluginMethod public void pause(PluginCall call) {
    if(destroyed){call.reject("Activity уничтожена");return;}
    lifecycleHandler.post(()->{
    if(destroyed){call.reject("Activity уничтожена");return;}
    SoundWorldPlaybackService.revokeStartRequests();
    SoundWorldPlaybackService s=SoundWorldPlaybackService.current();
    if(s!=null)s.pauseAudio();
    try {
      // Pause is terminal for this foreground service. Explicit Play starts
      // a fresh session, rather than leaving a silent persistent notification.
      getContext().stopService(new Intent(getContext(), SoundWorldPlaybackService.class));
      JSObject r=new JSObject();r.put("audible",false);call.resolve(r);
    } catch (Exception ex) {
      call.reject("Не удалось остановить фоновую музыку: " + ex.getMessage());
    }
    });
  }

  @PluginMethod public void stop(PluginCall call) {
    if(destroyed){call.reject("Activity уничтожена");return;}
    lifecycleHandler.post(()->{
    if(destroyed){call.reject("Activity уничтожена");return;}
    SoundWorldPlaybackService.revokeStartRequests();
    // Stopping a service must not attempt to START it (Android background-start limits).
    Intent intent = new Intent(getContext(), SoundWorldPlaybackService.class);
    SoundWorldPlaybackService service = SoundWorldPlaybackService.current();
    try {
      // Android may already be destroying a revoked service after focus loss
      // or an earlier STOP. A second STOP must not fail merely because its
      // Java instance is still visible; never acknowledge an active failure.
      boolean alreadyRevoked=service==null||(service.sessionId()==0&&!service.readyForPcm());
      if (service != null) service.pauseAudio(); // clear the queue immediately
      boolean stopped = getContext().stopService(intent);
      if (!alreadyRevoked && !stopped) {
        call.reject("Android не подтвердил остановку музыкальной службы");
        return;
      }
      JSObject r = new JSObject();
      r.put("requested", true); // the service's onDestroy is asynchronous
      r.put("alreadyStopped", !stopped && alreadyRevoked);
      call.resolve(r);
    } catch (Exception ex) {
      call.reject("Не удалось остановить музыкальную службу: " + ex.getMessage());
    }
    });
  }

  @PluginMethod public void retryRelease(PluginCall call){
    if(destroyed){call.reject("Activity уничтожена");return;}
    Integer expected=call.getInt("sessionId");
    Integer expectedStart=call.getInt("startRequestId");
    if(expected==null||expected<=0||expectedStart==null||expectedStart<=0){call.reject("Аудиосессия не подтверждена");return;}
    lifecycleHandler.post(()->{
      if(destroyed){call.reject("Activity уничтожена");return;}
      SoundWorldPlaybackService service=SoundWorldPlaybackService.current();
      JSObject result=new JSObject();
      result.put("sessionId",expected);
      result.put("startRequestId",expectedStart);
      result.put("requested",service!=null&&service.retryAbandonedRelease(expected,expectedStart));
      call.resolve(result);
    });
  }

  @PluginMethod public void retainPause(PluginCall call){retainedCommand(call,true);}
  @PluginMethod public void resumeRetained(PluginCall call){retainedCommand(call,false);}
  private void retainedCommand(PluginCall call,boolean hold){
    if(destroyed){call.reject("Activity уничтожена");return;}
    Integer requested=call.getInt("sessionId");
    Integer requestedStart=call.getInt("startRequestId");
    if(requested==null||requested<=0||requestedStart==null||requestedStart<=0){call.reject("Аудиосессия не подтверждена");return;}
    lifecycleHandler.post(()->{
      if(destroyed){call.reject("Activity уничтожена");return;}
      SoundWorldPlaybackService service=SoundWorldPlaybackService.current();
      if(service==null||service.sessionId()!=requested||service.startRequestId()!=requestedStart){call.reject("Аудиосессия сменилась");return;}
      if(!hold&&(getActivity()==null||getActivity().isFinishing()||getActivity().isDestroyed()||
          !getActivity().getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED))){
        call.reject("Откройте приложение, чтобы продолжить музыку");return;
      }
      boolean accepted=hold?service.retainAudioPause(requested,requestedStart):service.resumeRetainedAudio(requested,requestedStart);
      if(!accepted){call.reject("Android не подтвердил сохранённый сеанс");return;}
      JSObject result=new JSObject();result.put("sessionId",requested);result.put("startRequestId",requestedStart);result.put("held",hold);
      call.resolve(result);
    });
  }

  @PluginMethod public void status(PluginCall call) {
    if(destroyed){call.reject("Activity уничтожена");return;}
    SoundWorldPlaybackService s=SoundWorldPlaybackService.current();
    if(s!=null){JSObject r=s.statusSnapshot();SoundWorldPlaybackService.appendStartupFailure(r);call.resolve(r);return;}
    JSObject r=new JSObject();
    r.put("audible",false);r.put("queuedChunks",0);r.put("serviceActive",false);
    r.put("readyForPcm",false);r.put("sessionId",0);r.put("startRequestId",0);
    r.put("underruns",-1);r.put("acceptedFrames",0);r.put("writtenFrames",0);
    r.put("drained",false);r.put("lastAudioError","");
    r.put("playedFrames",0);r.put("writerActive",SoundWorldPlaybackService.hasOutputOwner());r.put("retainedPause",false);r.put("systemPauseRequested",false);
    SoundWorldPlaybackService.appendStartupFailure(r);
    call.resolve(r);
  }
}
