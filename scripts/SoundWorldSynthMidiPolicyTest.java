package kz.soundworld.ar;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/** Tiny in-memory protocol fixtures only, never stored or played as music. */
public final class SoundWorldSynthMidiPolicyTest {
  private static byte[] make(int program,int duration,int offVelocity,boolean end,boolean unsupported){
    ByteArrayOutputStream b=new ByteArrayOutputStream();
    b.writeBytes(new byte[]{0,(byte)255,81,3,7,(byte)161,32,0,(byte)192,(byte)program});
    if(unsupported)b.writeBytes(new byte[]{0,(byte)176,0,1});
    b.writeBytes(new byte[]{0,(byte)144,60,90});
    int value=duration;
    int packed=value&127;
    while((value>>>=7)>0)packed=(packed<<8)|((value&127)|128);
    for(;;){b.write(packed&255);if((packed&128)==0)break;packed>>>=8;}
    b.writeBytes(new byte[]{(byte)128,60,(byte)offVelocity});
    if(end)b.writeBytes(new byte[]{0,(byte)255,47,0});
    byte[] body=b.toByteArray();
    return ByteBuffer.allocate(22+body.length).put(new byte[]{77,84,104,100,0,0,0,6,0,0,0,1,1,(byte)244,77,84,114,107}).putInt(body.length).put(body).array();
  }
  private static void delta(ByteArrayOutputStream b,int value){
    int packed=value&127;
    while((value>>>=7)>0)packed=(packed<<8)|((value&127)|128);
    for(;;){b.write(packed&255);if((packed&128)==0)break;packed>>>=8;}
  }
  private static byte[] original(int bpm,int ticks,int meterAt,int numerator,int power,int program,boolean firstMeter){
    ByteArrayOutputStream b=new ByteArrayOutputStream();
    int q=(int)Math.round(60_000_000.0/bpm);
    b.writeBytes(new byte[]{0,(byte)255,81,3,(byte)(q>>16),(byte)(q>>8),(byte)q,0,(byte)192,(byte)program});
    if(firstMeter)b.writeBytes(new byte[]{0,(byte)255,88,4,3,2,24,8});
    b.writeBytes(new byte[]{0,(byte)144,60,90});
    if(meterAt>=0){
      delta(b,meterAt);
      b.writeBytes(new byte[]{(byte)255,88,4,(byte)numerator,(byte)power,(byte)(power==3?36:24),8});
    }
    delta(b,ticks-Math.max(0,meterAt));
    b.writeBytes(new byte[]{(byte)128,60,0,0,(byte)255,47,0});
    byte[] body=b.toByteArray();
    return ByteBuffer.allocate(22+body.length).put(new byte[]{77,84,104,100,0,0,0,6,0,0,0,1,0,24,77,84,114,107}).putInt(body.length).put(body).array();
  }
  // Insert an isolated metadata event into the existing protocol fixture.
  private static byte[] insert(byte[] midi,int offset,byte[] event){
    byte[] result=new byte[midi.length+event.length];
    System.arraycopy(midi,0,result,0,offset);
    System.arraycopy(event,0,result,offset,event.length);
    System.arraycopy(midi,offset,result,offset+event.length,midi.length-offset);
    ByteBuffer.wrap(result).putInt(18,result.length-22);
    return result;
  }
  private static byte[] key(int fifths,int mode){
    return new byte[]{0,(byte)255,89,2,(byte)fifths,(byte)mode};
  }
  private static byte[] textKey(String text){
    byte[] bytes=text.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
    return ByteBuffer.allocate(4+bytes.length)
      .put(new byte[]{0,(byte)255,1,(byte)bytes.length}).put(bytes).array();
  }
  private static void reject(byte[] midi,int frames){
    try{SoundWorldSynthMidiPolicy.validate(midi,frames);}
    catch(IllegalArgumentException expected){return;}
    throw new AssertionError("Unsupported MIDI was accepted");
  }
  public static void main(String[] args)throws Exception{
    if(args.length==2){
      SoundWorldSynthMidiPolicy.validate(java.nio.file.Files.readAllBytes(java.nio.file.Path.of(args[0])),Integer.parseInt(args[1]));
      System.out.println("Actual serialized Fermata MIDI accepted by Android policy: "+args[0]);
      return;
    }
    if(args.length!=0)throw new IllegalArgumentException("Expected MIDI and frame count");
    int frames=60*48000;
    SoundWorldSynthMidiPolicy.validate(make(0,60000,0,true,false),frames);
    SoundWorldSynthMidiPolicy.validate(make(0,60000,0,true,false),frames+24);
    for(int p=52;p<=55;p++)reject(make(p,60000,0,true,false),frames);
    reject(make(0,60000,0,true,false),frames+25);
    reject(make(0,60000,1,true,false),frames);
    reject(make(0,60000,0,false,false),frames);
    reject(make(0,60000,0,true,true),frames);
    byte[] bad=make(0,60000,0,true,false);bad[13]=1;reject(bad,frames);
    SoundWorldSynthMidiPolicy.validate(original(60,1440,-1,3,2,0,true),frames);
    SoundWorldSynthMidiPolicy.validate(original(45,2160,720,4,2,0,true),120*48000);
    SoundWorldSynthMidiPolicy.validate(original(60,1440,720,6,3,0,true),frames);
    SoundWorldSynthMidiPolicy.validate(original(60,1440,720,2,2,0,true),frames);
    reject(original(60,1440,721,2,2,0,true),frames);
    reject(original(60,1440,720,2,3,0,true),frames);
    SoundWorldSynthMidiPolicy.validate(original(97,2328,720,4,2,0,true),frames);
    reject(original(60,1440,721,4,2,0,true),frames);
    reject(original(60,1440,720,5,2,0,true),frames);
    reject(original(60,1440,720,3,3,0,true),frames);
    reject(original(60,1440,1440,4,2,0,true),frames);
    reject(original(60,1440,-1,3,2,0,false),frames);
    reject(original(60,1440,-1,3,2,52,true),frames);
    reject(original(60,1440,-1,3,2,0,true),frames+1);
    byte[] keyed=original(60,1440,-1,3,2,0,true);
    for(int fifths=-7;fifths<=7;fifths++){
      for(int mode=0;mode<=1;mode++)
        SoundWorldSynthMidiPolicy.validate(insert(keyed,29,key(fifths,mode)),frames);
      for(String mode:new String[]{"dorian","phrygian","lydian","mixolydian","none"})
        SoundWorldSynthMidiPolicy.validate(insert(keyed,29,textKey("<KEY_"+fifths+":"+mode+">")),frames);
    }
    reject(insert(keyed,29,key(-8,0)),frames);
    reject(insert(keyed,29,key(8,0)),frames);
    reject(insert(keyed,29,key(0,2)),frames);
    reject(insert(keyed,29,new byte[]{0,(byte)255,89,1,0}),frames);
    reject(insert(keyed,29,textKey("<KEY_-0:dorian>")),frames);
    reject(insert(keyed,29,textKey("<KEY_8:none>")),frames);
    reject(insert(keyed,29,textKey("<KEY_0:major>")),frames);
    reject(insert(keyed,29,textKey("arbitrary text")),frames);
    reject(insert(insert(keyed,29,key(-3,0)),35,key(2,1)),frames);
    reject(insert(keyed,32,key(0,0)),frames);
    byte[] late=key(0,0);late[0]=1;
    reject(insert(keyed,29,late),frames);
    reject(insert(make(0,60000,0,true,false),29,key(0,0)),frames);
    byte[] wrongTempo=original(60,1440,-1,3,2,0,true);wrongTempo[28]++;
    reject(wrongTempo,frames);
    System.out.println("SoundWorld instrumental MIDI admission: OK");
  }
}
