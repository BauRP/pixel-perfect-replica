package kz.soundworld.ar;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SoundWorldNativeLibraryIntegrityTest {
  private static final byte[] DATA={97,98,99};
  private static final String SHA="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  interface Checked {void run() throws Exception;}
  private static void rejects(Class<? extends Exception> type,Checked work) throws Exception {
    try{work.run();}catch(Exception e){if(type.isInstance(e))return;throw e;}
    throw new AssertionError("Expected "+type.getName());
  }
  public static void main(String[] args) throws Exception {
    AtomicBoolean cancelled=new AtomicBoolean(false),expired=new AtomicBoolean(false);
    SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(DATA),3,SHA,cancelled,expired::get);
    rejects(IOException.class,()->SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(DATA),2,SHA,cancelled,expired::get));
    rejects(IOException.class,()->SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(DATA),4,SHA,cancelled,expired::get));
    rejects(IOException.class,()->SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(new byte[]{1,2,3}),3,SHA,cancelled,expired::get));
    expired.set(true);
    rejects(SoundWorldNativeLibraryIntegrity.DeadlineExpired.class,()->SoundWorldNativeLibraryIntegrity.verify(new InputStream(){public int read(){throw new AssertionError("Expired stream was read");}},3,SHA,cancelled,expired::get));
    expired.set(false);
    rejects(SoundWorldNativeLibraryIntegrity.DeadlineExpired.class,()->SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(DATA){@Override public synchronized int read(byte[] b,int off,int len){int n=super.read(b,off,len);expired.set(true);return n;}},3,SHA,cancelled,expired::get));
    expired.set(false);
    rejects(IOException.class,()->SoundWorldNativeLibraryIntegrity.verify(new ByteArrayInputStream(DATA){@Override public synchronized int read(byte[] b,int off,int len){int n=super.read(b,off,len);cancelled.set(true);return n;}},3,SHA,cancelled,expired::get));
    cancelled.set(false);
    rejects(IOException.class,()->SoundWorldNativeLibraryIntegrity.verify(new InputStream(){public int read(){return 0;}@Override public int read(byte[] b,int off,int len){return 0;}},3,SHA,cancelled,expired::get));
    System.out.println("8 native library integrity scenarios passed");
  }
}
