package kz.soundworld.ar;
import java.util.Map;
import java.util.Arrays;
public class SoundWorldAmbientTextureTest {
  static void check(boolean ok,String msg){if(!ok)throw new AssertionError(msg);}
  public static void main(String[] args){
    float[] samples=new float[15600];
    for(int i=0;i<samples.length;i++)samples[i]=(i%2==0?.05f:-.05f);
    Map<String,Float> rain=Map.of("Rain",.91f);
    SoundWorldAmbientTexture.clear();
    SoundWorldAmbientTexture.observe(rain,samples,1000,7,9,1,2,()->true);
    check(SoundWorldAmbientTexture.parameters(1000,7,9)==0,"one window");
    SoundWorldAmbientTexture.observe(rain,samples,2000,7,9,1,2,()->true);
    int params=SoundWorldAmbientTexture.parameters(2000,7,9);
    check(params==122,"coarse rain parameters");
    check(SoundWorldAmbientTexture.parameters(2000,8,9)==0,"foreign owner");
    check(SoundWorldAmbientTexture.parameters(2000,7,10)==0,"foreign start");
    check(SoundWorldAmbientTexture.parameters(6501,7,9)==0,"expired");
    byte[] original=new byte[4096],scratch=new byte[4096];
    Arrays.fill(original,(byte)32);
    byte[] copy=original.clone();
    SoundWorldAmbientTexture.Mixer mixer=new SoundWorldAmbientTexture.Mixer();
    check(mixer.mix(original,0,original.length,scratch,params)==original.length,"mixed length");
    check(Arrays.equals(original,copy),"original mutated");
    check(!Arrays.equals(original,scratch),"no actual texture");
    byte[] rainPcm=scratch.clone(),windPcm=new byte[original.length];
    SoundWorldAmbientTexture.clear();
    Map<String,Float> wind=Map.of("Wind",.92f);
    SoundWorldAmbientTexture.observe(wind,samples,1000,7,9,1,2,()->true);
    SoundWorldAmbientTexture.observe(wind,samples,2000,7,9,1,2,()->true);
    int windParams=SoundWorldAmbientTexture.parameters(2000,7,9);
    check(windParams==222,"coarse wind parameters");
    check(new SoundWorldAmbientTexture.Mixer().mix(original,0,original.length,windPcm,windParams)==original.length,"wind texture");
    check(!Arrays.equals(rainPcm,windPcm),"rain and wind must produce different PCM");
    SoundWorldAmbientTexture.observe(Map.of("Rain",.91f,"Wind",.3f),samples,2500,7,9,1,2,()->true);
    check(SoundWorldAmbientTexture.parameters(2500,7,9)==0,"ambiguous class veto");
    Arrays.fill(original,(byte)0);
    mixer.mix(original,0,original.length,scratch,params);
    check(Arrays.equals(original,scratch),"silence created audio");
    SoundWorldAmbientTexture.observe(Map.of("Rain",.91f,"Speech",.2f),samples,3000,7,9,1,2,()->true);
    check(SoundWorldAmbientTexture.parameters(3000,7,9)==0,"speech veto");
    SoundWorldAmbientTexture.observe(rain,samples,4000,7,9,1,2,()->true);
    SoundWorldAmbientTexture.observe(rain,samples,5000,7,9,1,3,()->true);
    check(SoundWorldAmbientTexture.parameters(5000,7,9)==0,"route fence");
    SoundWorldAmbientTexture.clear();
    SoundWorldAmbientTexture.observe(rain,samples,6000,7,9,1,3,()->false);
    SoundWorldAmbientTexture.observe(rain,samples,7000,7,9,1,3,()->false);
    check(SoundWorldAmbientTexture.parameters(7000,7,9)==0,"revoked capture");
    System.out.println("Ambient texture privacy and PCM tests passed");
  }
}
