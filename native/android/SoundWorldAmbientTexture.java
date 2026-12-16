package kz.soundworld.ar;

import java.util.Map;
import java.util.function.BooleanSupplier;

/** Irreversible local environmental texture, NEVER a microphone monitor.
 * Only a class and two coarse statistics are retained; no captured samples,
 * temporal envelope, pitch, speech or recorded audio enter the output.
 * The independent noise texture is mixed only into real musical PCM. */
public final class SoundWorldAmbientTexture {
  private static final long FRESH_MS=4500;
  private static long candidateAt=-1,activeAt=-1;
  private static int candidateSession,candidateStart,candidateKind;
  private static long candidateEpoch,candidateRoute;
  private static int activeLevel,activeBrightness;
  private SoundWorldAmbientTexture(){}
  public static synchronized void clear(){
    candidateAt=activeAt=-1;candidateSession=candidateStart=candidateKind=0;
    candidateEpoch=candidateRoute=-1;activeLevel=activeBrightness=0;
  }
  private static int kind(String label){
    if(label==null)return 0;
    switch(label.trim().toLowerCase(java.util.Locale.ROOT)){
      case "rain":case "raindrop":case "rain on surface":return 1;
      case "wind":return 2;
      // Explicit water and mechanical airflow classes only. Generic noise,
      // voices, music and other ambiguous classes still veto the window.
      case "stream":case "waterfall":case "waves, surf":case "ocean":return 3;
      case "mechanical fan":case "electric fan":case "air conditioning":case "ventilation":return 4;
      case "motor vehicle (road)":case "car":case "car passing by":case "traffic noise, roadway noise":return 5;
      case "rail transport":case "train":case "railroad car, train wagon":case "subway, metro, underground":return 6;
      default:return 0;
    }
  }
  /** Require two fresh matching, high-confidence windows. Other reported
   * labels (including speech/music) veto a window; no attempt to separate
   * voices or preserve microphone waveform, even if classification errs. */
  public static synchronized void observe(Map<String,Float> labels,float[] samples,
      long now,int session,int start,long epoch,long route,BooleanSupplier stillAllowed){
    observe(labels,samples,now,session,start,epoch,route,false,stillAllowed);
  }
  public static synchronized void observe(Map<String,Float> labels,float[] samples,
      long now,int session,int start,long epoch,long route,boolean extendedAllowed,BooleanSupplier stillAllowed){
    observe(labels,samples,now,session,start,epoch,route,extendedAllowed,false,stillAllowed);
  }
  public static synchronized void observe(Map<String,Float> labels,float[] samples,
      long now,int session,int start,long epoch,long route,boolean extendedAllowed,boolean transportAllowed,BooleanSupplier stillAllowed){
    if(!stillAllowed.getAsBoolean())return;
    if(session<=0||start<=0||now<0||samples==null||samples.length!=15600){clear();return;}
    int selected=0;float strongest=0;
    for(Map.Entry<String,Float> item:labels.entrySet()){
      Float value=item.getValue();
      if(value==null||!Float.isFinite(value)||value<0.18f||value>1f)continue;
      int k=kind(item.getKey());
      if(k==0||((k==3||k==4)&&!extendedAllowed)||(k>=5&&!transportAllowed)||(selected!=0&&selected!=k)){clear();return;}
      if(value>strongest){strongest=value;selected=k;}
    }
    if(selected==0||strongest<0.80f){clear();return;}
    // Only aggregate, quantized spectral energy of one analysis window.
    // No waveform, FFT phases or per-frame envelope is retained.
    double energy=0,difference=0;float previous=samples[0];
    for(float sample:samples){
      if(!Float.isFinite(sample)||Math.abs(sample)>1.001f){clear();return;}
      energy+=(double)sample*sample;
      double delta=sample-previous;difference+=delta*delta;previous=sample;
    }
    double rms=Math.sqrt(energy/samples.length);
    if(rms<0.004||rms>0.8){clear();return;}
    int level=rms<0.025?1:rms<0.10?2:3;
    int brightness=difference/Math.max(energy,1e-12)<0.45?1:2;
    if(!stillAllowed.getAsBoolean())return;
    if(candidateAt>=0&&now>=candidateAt&&now-candidateAt>=650&&now-candidateAt<=FRESH_MS&&
        candidateSession==session&&candidateStart==start&&candidateEpoch==epoch&&candidateRoute==route&&candidateKind==selected){
      activeAt=now;activeLevel=level;activeBrightness=brightness;
    }else{
      activeAt=-1;activeLevel=activeBrightness=0;
    }
    candidateAt=now;candidateSession=session;candidateStart=start;
    candidateEpoch=epoch;candidateRoute=route;candidateKind=selected;
  }
  /** Packed coarse parameters, not an audio buffer. No texture after
   * expiry, route/consent revocation or a different playback owner. */
  public static synchronized int parameters(long now,int session,int start){
    if(activeAt<0||now<activeAt||now-activeAt>FRESH_MS||
       candidateSession!=session||candidateStart!=start)return 0;
    return candidateKind*100+activeLevel*10+activeBrightness;
  }
  /** Independent rhythm envelope on real musical samples. Only a confirmed
   * motion event and an exact output owner may supply timing. Optional original
   * electronic percussion is output-only, not an edit to the Fermata score,
   * a microphone sample, or a replacement for the exported PCM. */
  public static final class StepAccent {
    private static volatile StepAccent active;
    private final long epoch,stepNanos,phaseAnchor,period;
    private final int session,start,strength;
    private final boolean percussion,halfTime,alternate;
    private StepAccent(long epoch,int session,int start,long stepNanos,long phaseAnchor,int bpm,int strength,
        boolean percussion,boolean halfTime,boolean alternate){
      this.epoch=epoch;this.session=session;this.start=start;this.stepNanos=stepNanos;this.phaseAnchor=phaseAnchor;
      this.period=60_000_000_000L/bpm;this.strength=strength;
      this.percussion=percussion;this.halfTime=halfTime;this.alternate=alternate;
    }
    public static void update(long epoch,int session,int start,long event,int bpm,int strength){
      update(epoch,session,start,event,bpm,strength,false,false);
    }
    public static synchronized void update(long epoch,int session,int start,long event,int bpm,int strength,
        boolean percussion,boolean halfTime){
      if(epoch<=0||session<=0||start<=0||event<=0||bpm<55||bpm>180||
          (strength!=6&&strength!=12&&strength!=18))return;
      if(active!=null&&active.epoch==epoch&&active.session==session&&active.start==start&&
          event<=active.stepNanos)return;
      // In half-time, a second measured step refreshes freshness but does
      // not restart the beat on the off-step. Large gaps reset the phase.
      long anchor=event;boolean alternate=false;
      StepAccent prior=active;
      if(halfTime&&prior!=null&&prior.halfTime&&prior.epoch==epoch&&
          prior.session==session&&prior.start==start){
        long gap=event-prior.stepNanos,period=60_000_000_000L/bpm;
        if(gap>=period/4&&gap<=period*3/4&&!prior.alternate){
          anchor=prior.phaseAnchor;alternate=true;
        }
      }
      active=new StepAccent(epoch,session,start,event,anchor,bpm,strength,percussion,halfTime,alternate);
    }
    public static synchronized void clear(long epoch){
      if(active!=null&&active.epoch==epoch)active=null;
    }
    public static StepAccent current(long now,int session,int start){
      StepAccent value=active;
      return value!=null&&value.session==session&&value.start==start&&now>=value.stepNanos&&
          now-value.stepNanos<=Math.min(2_200_000_000L,value.period*2)?value:null;
    }
    /** AudioTrack timestamps use the monotonic clock. Translate that to
     * sensor elapsed-realtime and project ONLY a short, credible hardware
     * queue. An unavailable/stale timestamp must not invent alignment. */
    public static long project(long hardwareFrame,long hardwareNanos,long written,
        long monotonicNow,long elapsedNow){
      if(hardwareFrame<0||hardwareFrame>written||written-hardwareFrame>24000||
          hardwareNanos<=0||hardwareNanos>monotonicNow||
          monotonicNow-hardwareNanos>500_000_000L)return -1;
      long offset=(written-hardwareFrame)*1_000_000_000L/48000L;
      long predicted=elapsedNow-(monotonicNow-hardwareNanos)+offset;
      return predicted>=elapsedNow-20_000_000L&&predicted<=elapsedNow+500_000_000L?predicted:-1;
    }
    public int mix(byte[] source,int at,int length,byte[] scratch,long firstNanos){
      if(firstNanos<stepNanos||at<0||length<4||length%4!=0||
          length>scratch.length||at>source.length-length)return 0;
      long maxAge=Math.min(2_200_000_000L,period*2);
      for(int i=0;i<length;i+=4){
        long age=firstNanos-stepNanos+(i/4L)*1_000_000_000L/48000L;
        long phase=(firstNanos-phaseAnchor+(i/4L)*1_000_000_000L/48000L)%period;
        long distance=Math.min(phase,period-phase);
        double accent=Math.max(0.0,1.0-distance/100_000_000.0);
        // Fade the effect as measured cadence expires. At the beat the
        // original sample is unchanged; attenuation never clips or adds sound.
        double freshness=Math.max(0.0,Math.min(1.0,(maxAge-age)/150_000_000.0));
        double gain=1.0-strength/100.0*(1.0-accent)*freshness;
        for(int channel=0;channel<4;channel+=2){
          int p=at+i+channel;
          int original=(short)((source[p]&255)|(source[p+1]<<8));
          int value=(int)Math.round(original*gain);
          if(percussion&&original!=0&&freshness>0){
            // Original locally synthesized electronic kick, no third-party
            // sample. Short decaying pitch sweep, on independent step grid.
            int frame=(int)(phase*48000L/1_000_000_000L);
            if(frame<Kick.WAVE.length){
              int headroom=Math.min(32767-Math.min(32767,Math.abs(value)),Math.abs(original)*strength/100);
              value+=(int)(Kick.WAVE[frame]*headroom*freshness/32767.0);
            }
          }
          value=Math.max(-32768,Math.min(32767,value));
          scratch[i+channel]=(byte)value;scratch[i+channel+1]=(byte)(value>>8);
        }
      }
      return length;
    }
  }
  // Lazy, immutable 100ms electronic kick table (~9.6KB). No recording,
  // sample pack, extra MIDI events, or per-frame oscillator allocation.
  private static final class Kick {
    private static final short[] WAVE=build();
    private static short[] build(){
      short[] samples=new short[4800];
      double phase=0;
      for(int i=0;i<samples.length;i++){
        double t=i/48000.0;
        phase+=2*Math.PI*(48+105*Math.exp(-t*55))/48000.0;
        double envelope=Math.min(1,t/.004)*Math.exp(-t*42)*Math.min(1,(.1-t)/.012);
        samples[i]=(short)Math.round(Math.sin(phase)*envelope*32767);
      }
      return samples;
    }
  }
  public static final class Mixer {
    private int noise=0x1c93e8a7;
    private int low,slow,previousRaw,lastKind;
    private int waterPhase;
    private int nextNoise(){
      noise^=noise<<13;noise^=noise>>>17;noise^=noise<<5;
      return (short)(noise>>>16);
    }
    private static int sample(byte[] data,int i){
      return (short)((data[i]&255)|(data[i+1]<<8));
    }
    /** Separate output scratch; original musical PCM and stored WAV are
     * untouched. No output from silence; bounded contribution and clipping
     * protection. Caller may discard scratch after any partial driver write. */
    public int mix(byte[] source,int at,int length,byte[] scratch,int params){
      if(params==0||at<0||length<4||length%4!=0||length>scratch.length||
          at>source.length-length)return 0;
      int kind=params/100,level=(params/10)%10,brightness=params%10;
      if(kind<1||kind>6||level<1||level>3||brightness<1||brightness>2)return 0;
      if(lastKind!=kind){low=slow=previousRaw=waterPhase=0;lastKind=kind;}
      for(int i=0;i<length;i+=4){
        int raw=nextNoise();
        // Six independent noise filters. Water has a slowly changing
        // ripple envelope created locally; mechanical airflow is steady
        // broadband filtered noise. No microphone-derived temporal envelope.
        low+=(raw-low)/(kind==1?8:kind==2?64:kind==3?20:kind==4?12:kind==5?96:48);
        int texture;
        switch(kind){
          case 1:texture=brightness==1?(raw+low)/2:raw;break;
          case 2:texture=brightness==1?low:(raw+low*7)/8;break;
          case 3:
            waterPhase=(waterPhase+1)%24000;
            int ripple=12000+Math.min(waterPhase,24000-waterPhase);
            texture=(int)((long)(brightness==1?(raw+low*3)/4:(raw+low)/2)*ripple/24000);
            break;
          case 4:
            slow+=(low-slow)/96;
            int grain=(raw+previousRaw)/2;
            texture=brightness==1?(low+slow*3)/4:(grain+low*3)/4;
            break;
          case 5: // Low, smooth road rumble; never replay traffic or sirens.
            slow+=(low-slow)/256;
            texture=brightness==1?(low+slow*3)/4:(raw+low*15)/16;
            break;
          default: // Independent periodic rail-like filtered noise, no captured rhythm.
            slow+=(low-slow)/128;
            waterPhase=(waterPhase+1)%12000;
            int pulse=8000+Math.min(waterPhase,12000-waterPhase);
            texture=(int)((long)(brightness==1?(low+slow)/2:(raw+low*7)/8)*pulse/14000);
            break;
        }
        previousRaw=raw;
        for(int channel=0;channel<4;channel+=2){
          int original=sample(source,at+i+channel);
          // <= 3.75% of each real musical sample, never creates sound in silence.
          int max=Math.min(Math.abs(original)*level/80,32767-Math.min(32767,Math.abs(original)));
          int value=original+(int)((long)texture*max/32768);
          value=Math.max(-32768,Math.min(32767,value));
          scratch[i+channel]=(byte)value;scratch[i+channel+1]=(byte)(value>>8);
        }
      }
      return length;
    }
  }
}
