package kz.soundworld.ar;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Set;

/** Only for the dedicated, private Fermata cache, under MODEL_OWNER. */
final class SoundWorldModelCache {
  private SoundWorldModelCache() {}
  private static final long INSTALL_RESERVE_BYTES=16L*1024*1024;

  static boolean hasInstallSpace(long usable,long missing){
    if(usable<0||missing<0||missing>900000000L)return false;
    return missing==0||usable>=missing+INSTALL_RESERVE_BYTES;
  }

  /** While copying large weights, preserve room for the remaining complete
   * inventory plus reserve. A different process can consume storage mid-copy. */
  static boolean hasRemainingInstallSpace(long usable,long missingAtStart,long copied){
    if(missingAtStart<1||missingAtStart>900000000L||copied<0||copied>missingAtStart||usable<0)
      return false;
    return usable>=missingAtStart-copied+INSTALL_RESERVE_BYTES;
  }

  /** MIDI and PCM coexist until rendering completes. Check exact bytes and
   * reserve before creating either temporary file on the private volume. */
  static boolean hasRenderSpace(long usable,long frames,long midiBytes){
    if(usable<0||frames<60L*48000||frames>120L*48000||midiBytes<22||midiBytes>1_000_000)return false;
    return usable>=frames*4L+midiBytes+8L*1024*1024;
  }

  /** After MIDI is written, the real PCM output still needs its full space
   * and reserve. Library verification can take time on a low-storage phone. */
  static boolean hasPcmRenderSpace(long usable,long frames){
    if(usable<0||frames<60L*48000||frames>120L*48000)return false;
    return usable>=frames*4L+8L*1024*1024;
  }

  /** Never follow a link or remove user exports. Caller holds SYNTH_OWNER. */
  static void pruneAbandonedAudio(File dir) throws IOException {
    if(!"fermata-audio".equals(dir.getName())||Files.isSymbolicLink(dir.toPath()))
      throw new IOException("Invalid private audio directory");
    if(!dir.exists())return;
    if(!dir.isDirectory())throw new IOException("Invalid private audio directory");
    File[] entries=dir.listFiles();
    if(entries==null)throw new IOException("Cannot inspect temporary audio directory");
    for(File file:entries){
      String name=file.getName();
      if(!name.matches("score-.*\\.mid")&&!name.matches("render-.*\\.pcm"))continue;
      if(!Files.isSymbolicLink(file.toPath())&&!file.isFile())
        throw new IOException("Unexpected temporary audio directory");
      Files.deleteIfExists(file.toPath());
    }
  }

  static void pruneUnlisted(File dir, Set<String> approved) throws IOException {
    if(!"fermata-mnn-v1".equals(dir.getName())||!dir.isDirectory()||
       Files.isSymbolicLink(dir.toPath())||approved==null||approved.isEmpty())
      throw new IOException("Invalid private model cache");
    File[] entries=dir.listFiles();
    if(entries==null)throw new IOException("Cannot list model directory");
    for(File file:entries){
      if(approved.contains(file.getName()))continue;
      // Never recurse or follow a link outside the dedicated model cache.
      if(!Files.isSymbolicLink(file.toPath())&&!file.isFile())
        throw new IOException("Unexpected model cache directory");
      Files.deleteIfExists(file.toPath());
    }
  }
}
