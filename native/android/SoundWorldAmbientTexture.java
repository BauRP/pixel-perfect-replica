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
      default:return 0;
    }
  }
  /** Require two fresh matching, high-confidence windows. Other reported
   * labels (including speech/music) veto a window; no attempt to separate
   * voices or preserve microphone waveform, even if classification errs. */
  public static synchronized void observe(Map<String,Float> labels,float[] samples,
      long now,int session,int start,long epoch,long route,BooleanSupplier stillAllowed){
    if(!stillAllowed.getAsBoolean())return;
    if(session<=0||start<=0||now<0||samples==null||samples.length!=15600){clear();return;}
    int selected=0;float strongest=0;
    for(Map.Entry<String,Float> item:labels.entrySet()){
      Float value=item.getValue();
      if(value==null||!Float.isFinite(value)||value<0.18f||value>1f)continue;
      int k=kind(item.getKey());
      if(k==0||(selected!=0&&selected!=k)){clear();return;}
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
  public static final class Mixer {
    private int noise=0x1c93e8a7;
    private int low;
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
      if((kind!=1&&kind!=2)||level<1||level>3||brightness<1||brightness>2)return 0;
      for(int i=0;i<length;i+=4){
        int raw=nextNoise();
        // Rain has a finer, brighter grain; wind has a slower low-frequency
        // texture. Both are independent noise, never a replay of microphone PCM.
        low+=(raw-low)/(kind==1?8:64);
        int texture=kind==1?(brightness==1?(raw+low)/2:raw):
            (brightness==1?low:(raw+low*7)/8);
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
