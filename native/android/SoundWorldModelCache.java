package kz.soundworld.ar;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Set;

/** Only for the dedicated, private Fermata cache, under MODEL_OWNER. */
final class SoundWorldModelCache {
  private SoundWorldModelCache() {}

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
