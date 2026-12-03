package kz.soundworld.ar;
public final class SoundWorldPlaybackHeadTest {
  private static void check(boolean ok){if(!ok)throw new AssertionError();}
  public static void main(String[] args){
    SoundWorldPlaybackHead h=new SoundWorldPlaybackHead();
    h.observe(100,0,1000);check(!h.playing(100,1000));check(!h.stalled(5999));check(h.stalled(6000));
    h.observe(100,50,6001);check(h.playing(100,6001));check(!h.stalled(6001));check(!h.playing(100,6501));
    h.observe(100,100,6502);check(!h.playing(100,6502));check(!h.stalled(20000));
    h.observe(110,100,6503);check(!h.playing(110,6503));h.observe(110,110,6504);
    h.observe(200,110,20000);check(!h.playing(200,20000));check(!h.stalled(24999));check(h.stalled(25000));
    try{h.observe(200,201,25001);throw new AssertionError("Accepted impossible head");}catch(IllegalStateException expected){}
    SoundWorldPlaybackHead wrap=new SoundWorldPlaybackHead();
    wrap.observe(0xffffffffL,-1,10);wrap.observe(0x100000010L,8,20);
    check(wrap.playing(0x100000010L,20));check(!wrap.stalled(20));
    check(wrap.playedFrames()==0x100000008L);
    check(h.playedFrames()==110);
    h.observePauseRevision(1,30000);
    check(h.playedFrames()==110);check(!h.playing(200,30000));check(!h.stalled(34999));
    h.observePauseRevision(1,34999);check(h.stalled(35000));
    h.observe(200,120,35000);check(h.playedFrames()==120);check(h.playing(200,35000));
    System.out.println("PASS: real playback head, drain, stall and wrap");
  }
}
