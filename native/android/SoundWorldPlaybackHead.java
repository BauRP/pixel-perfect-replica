package kz.soundworld.ar;

/** Writer-local accounting for AudioTrack's unsigned, wrapping hardware head. */
final class SoundWorldPlaybackHead {
  private long previous=0,played=0,lastAdvance=-1,pendingSince=-1;
  void observe(long written,int rawHead,long now){
    long head=Integer.toUnsignedLong(rawHead);
    long delta=(head-previous)&0xffffffffL;
    if(written<played||delta>written-played)
      throw new IllegalStateException("Invalid AudioTrack playback head");
    previous=head;
    played+=delta;
    if(delta>0)lastAdvance=now;
    if(written==played){pendingSince=-1;lastAdvance=-1;}
    else if(pendingSince<0||delta>0)pendingSince=now;
  }
  long playedFrames(){return played;}
  boolean playing(long written,long now){
    return written>played&&lastAdvance>=0&&now>=lastAdvance&&now-lastAdvance<500;
  }
  boolean stalled(long now){
    return pendingSince>=0&&now>=pendingSince&&now-pendingSince>=5000;
  }
}
