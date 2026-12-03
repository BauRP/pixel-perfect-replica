package kz.soundworld.ar;

import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

/** Bounded SHA-256 verification of installed native library bytes. */
final class SoundWorldNativeLibraryIntegrity {
  private SoundWorldNativeLibraryIntegrity() {}
  static final class DeadlineExpired extends IOException {
    DeadlineExpired(){super("MNN generation deadline expired");}
  }
  static void check(AtomicBoolean cancelled,BooleanSupplier expired) throws IOException {
    if(cancelled.get()||Thread.currentThread().isInterrupted())
      throw new IOException("Cancelled native verification");
    if(expired.getAsBoolean())throw new DeadlineExpired();
  }
  static void verify(InputStream in,long size,String expected,AtomicBoolean cancelled,
      BooleanSupplier expired) throws Exception {
    check(cancelled,expired);
    if(size<1||size>900000000L||expected==null||!expected.matches("[a-f0-9]{64}"))
      throw new IOException("Invalid native inventory");
    MessageDigest digest=MessageDigest.getInstance("SHA-256");
    byte[] buffer=new byte[65536];
    long total=0;
    for(;;){
      check(cancelled,expired);
      int n=in.read(buffer);
      check(cancelled,expired);
      if(n<0)break;
      if(n==0)throw new IOException("Native library stream made no progress");
      total+=n;
      if(total>size)throw new IOException("Unexpected native library size");
      digest.update(buffer,0,n);
    }
    StringBuilder hex=new StringBuilder(64);
    for(byte b:digest.digest())hex.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
    check(cancelled,expired);
    if(total!=size||!expected.equals(hex.toString()))
      throw new IOException("Native library integrity mismatch");
  }
}
