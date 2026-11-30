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
  private static void reject(byte[] midi,int frames){
    try{SoundWorldSynthMidiPolicy.validate(midi,frames);}
    catch(IllegalArgumentException expected){return;}
    throw new AssertionError("Unsupported MIDI was accepted");
  }
  public static void main(String[] args){
    int frames=60*48000;
    SoundWorldSynthMidiPolicy.validate(make(0,60000,0,true,false),frames);
    SoundWorldSynthMidiPolicy.validate(make(0,60000,0,true,false),frames+24);
    for(int p=52;p<=55;p++)reject(make(p,60000,0,true,false),frames);
    reject(make(0,60000,0,true,false),frames+25);
    reject(make(0,60000,1,true,false),frames);
    reject(make(0,60000,0,false,false),frames);
    reject(make(0,60000,0,true,true),frames);
    byte[] bad=make(0,60000,0,true,false);bad[13]=1;reject(bad,frames);
    System.out.println("SoundWorld instrumental MIDI admission: OK");
  }
}
