package kz.soundworld.ar;

/**
 * Strict consumer for SoundWorld's existing decoded-score MIDI serializer.
 * NOT a Fermata/REMI+ decoder. Accept only its format-0, 500 TPQN / 120 BPM
 * subset. Reject unsupported commands instead of letting the synth silently
 * choose instruments or interpret arbitrary MIDI/SysEx.
 */
final class SoundWorldSynthMidiPolicy {
  private static final int[] HEADER={77,84,104,100,0,0,0,6,0,0,0,1,1,244,77,84,114,107};
  private final byte[] data;
  private int pos=22;
  private SoundWorldSynthMidiPolicy(byte[] data){this.data=data;}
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
    long length=0;
    for(int i=18;i<22;i++)length=(length<<8)|(data[i]&255);
    require(length==data.length-22L);
    new SoundWorldSynthMidiPolicy(data).readTrack(frames);
  }
  private void readTrack(int frames){
    int[] programs=new int[16];
    java.util.Arrays.fill(programs,-1);
    int[][] started=new int[16][128];
    for(int[] row:started)java.util.Arrays.fill(row,-1);
    int tick=0,notes=0,active=0,lastRelease=0;
    boolean tempo=false;
    while(pos<data.length){
      int dt=delta();
      require(dt<=120_000-tick);
      tick+=dt;
      int status=next();
      if(!tempo){
        // The serializer always emits exactly this initial tempo event.
        require(tick==0&&status==255&&next()==81&&next()==3&&next()==7&&next()==161&&next()==32);
        tempo=true;
        continue;
      }
      if(status==255){
        // Only End Of Track is allowed after the initial tempo.
        require(next()==47&&next()==0&&pos==data.length&&notes>0&&active==0);
        require(tick-lastRelease<=2000&&Math.abs(tick*48L-frames)<=24);
        return;
      }
      int channel=status&15,kind=status&240;
      if(kind==192){
        int program=datum();
        require(tick==0&&notes==0&&channel!=9&&programs[channel]<0);
        require(program<52||program>55); // existing instrumental-only GM policy
        programs[channel]=program;
        continue;
      }
      require(kind==144||kind==128);
      int pitch=datum(),velocity=datum();
      require(channel==9||programs[channel]>=0);
      if(kind==144){
        require(velocity>0&&started[channel][pitch]<0&&notes<50_000);
        if(active==0)require(tick-lastRelease<=(notes==0?2000:8000));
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
