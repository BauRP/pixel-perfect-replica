package kz.soundworld.ar;

/**
 * Strict consumer of SoundWorld's format-0 score serializer.
 * Supports the legacy 500 TPQN / 120 BPM grid and original Fermata 24 TPQN
 * with its exact integer BPM, bounded original key and bar-aligned meter metadata.
 * No running status, SysEx, arbitrary controls, or instrument substitution.
 */
final class SoundWorldSynthMidiPolicy {
  private static final int[] HEADER={77,84,104,100,0,0,0,6,0,0,0,1};
  private static final int[] TRACK={77,84,114,107};
  private final byte[] data;
  private final int division;
  private int pos=22,bpm=120;
  private SoundWorldSynthMidiPolicy(byte[] data,int division){this.data=data;this.division=division;}
  private static void require(boolean valid){
    if(!valid)throw new IllegalArgumentException("Unsupported or incomplete instrumental MIDI");
  }
  private int next(){require(pos<data.length);return data[pos++]&255;}
  private int datum(){int v=next();require(v<128);return v;}
  private int delta(){
    int result=0;
    for(int i=0;i<4;i++){
      int b=next();
      result=(result<<7)|(b&127);
      if((b&128)==0)return result;
    }
    throw new IllegalArgumentException("Invalid MIDI delta");
  }
  static void validate(byte[] data,int frames){
    require(data!=null&&data.length>=22&&data.length<=1_000_000);
    require(frames>=60*48000&&frames<=120*48000);
    for(int i=0;i<HEADER.length;i++)require((data[i]&255)==HEADER[i]);
    int division=((data[12]&255)<<8)|(data[13]&255);
    require(division==24||division==500);
    for(int i=0;i<TRACK.length;i++)require((data[14+i]&255)==TRACK[i]);
    long length=0;
    for(int i=18;i<22;i++)length=(length<<8)|(data[i]&255);
    require(length==data.length-22L);
    new SoundWorldSynthMidiPolicy(data,division).readTrack(frames);
  }
  // Match the TypeScript score's integer microseconds, not the rounded
  // MIDI tempo field accumulated over thousands of ticks.
  private long atUs(int tick){
    return Math.round(tick*60_000_000.0/(division*bpm));
  }
  private void readTempo(int tick,int status){
    require(tick==0&&status==255&&next()==81&&next()==3);
    int quarter=(next()<<16)|(next()<<8)|next();
    if(division==500){require(quarter==500000);return;}
    require(quarter>0);
    int inferred=(int)Math.round(60_000_000.0/quarter);
    require(inferred>=5&&inferred<=999&&quarter==Math.round(60_000_000.0/inferred));
    bpm=inferred;
  }
  // Only the exact two metadata encodings emitted by the TypeScript
  // serializer, once at tick zero immediately after tempo. No arbitrary text.
  private void readOriginalKey(int type){
    require(division==24);
    int size=delta();
    if(type==89){
      require(size==2);
      int fifths=(byte)next(),mode=next();
      require(fifths>=-7&&fifths<=7&&(mode==0||mode==1));
      return;
    }
    require(size>=12&&size<=19&&size<=data.length-pos);
    StringBuilder label=new StringBuilder(size);
    for(int i=0;i<size;i++)label.append((char)datum());
    require(label.toString().matches("<KEY_(?:0|-?[1-7]):(?:dorian|phrygian|lydian|mixolydian|none)>"));
  }
  private void readTrack(int frames){
    int[] programs=new int[16];
    java.util.Arrays.fill(programs,-1);
    int[][] started=new int[16][128];
    for(int[] row:started)java.util.Arrays.fill(row,-1);
    int tick=0,notes=0,active=0,lastRelease=0,meterTick=-1,barTicks=0;
    boolean tempo=false,keyWindow=true;
    while(pos<data.length){
      int dt=delta();
      require(dt<=120_000-tick);
      tick+=dt;
      int status=next();
      if(!tempo){readTempo(tick,status);tempo=true;continue;}
      require(atUs(tick)<=120_000_000L);
      if(status==255){
        int type=next();
        if(type==89||type==1){
          require(keyWindow&&tick==0);
          readOriginalKey(type);
          keyWindow=false;
          continue;
        }
        keyWindow=false;
        if(type==88){
          // Initial meter and any subsequent actual BAR-boundary change.
          require(division==24&&next()==4);
          int numerator=next(),power=next(),clock=next(),subdivision=next();
          require(((numerator==2||numerator==3||numerator==4)&&power==2&&clock==24)||
                  (numerator==6&&power==3&&clock==36));
          require(subdivision==8);
          require(meterTick<0 ? tick==0&&notes==0 :
                  tick>meterTick&&(tick-meterTick)%barTicks==0);
          meterTick=tick;barTicks=numerator*96/(1<<power);
          continue;
        }
        require(type==47&&next()==0&&pos==data.length&&notes>0&&active==0);
        require(atUs(tick)-atUs(lastRelease)<=2_000_000L);
        if(division==500){
          require(Math.abs(tick*48L-frames)<=24);
        }else{
          require(meterTick>=0&&meterTick<tick&&atUs(tick)>=60_000_000L);
          // Exact original-grid duration matches the JS PCM frame count.
          require(Math.round(atUs(tick)*48000.0/1_000_000)==frames);
        }
        return;
      }
      keyWindow=false;
      int channel=status&15,kind=status&240;
      if(kind==192){
        int program=datum();
        require(tick==0&&notes==0&&channel!=9&&programs[channel]<0);
        require(program<52||program>55);
        programs[channel]=program;
        continue;
      }
      require(kind==144||kind==128);
      require(division==500||meterTick>=0);
      int pitch=datum(),velocity=datum();
      require(channel==9||programs[channel]>=0);
      if(kind==144){
        require(velocity>0&&started[channel][pitch]<0&&notes<50_000);
        if(active==0)require(atUs(tick)-atUs(lastRelease)<=(notes==0?2_000_000L:8_000_000L));
        started[channel][pitch]=tick;
        notes++;active++;
      }else{
        require(velocity==0&&started[channel][pitch]>=0&&tick>started[channel][pitch]);
        started[channel][pitch]=-1;
        active--;
        if(active==0)lastRelease=tick;
      }
    }
    throw new IllegalArgumentException("Missing MIDI end of track");
  }
}
