package kz.soundworld.ar;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

public final class SoundWorldModelCacheTest {
  private static void check(boolean ok){if(!ok)throw new AssertionError("Model cache recovery failed");}
  public static void main(String[] args) throws Exception {
    long reserve=16L*1024*1024;
    check(SoundWorldModelCache.hasInstallSpace(0,0));
    check(SoundWorldModelCache.hasInstallSpace(800_000_000L+reserve,800_000_000L));
    check(!SoundWorldModelCache.hasInstallSpace(800_000_000L+reserve-1,800_000_000L));
    check(!SoundWorldModelCache.hasInstallSpace(100_000_000L,120_000_000L));
    check(!SoundWorldModelCache.hasInstallSpace(Long.MAX_VALUE,900000001L));
    check(!SoundWorldModelCache.hasInstallSpace(-1,0));
    check(!SoundWorldModelCache.hasInstallSpace(100,-1));
    Path root=Files.createTempDirectory("soundworld-cache-test");
    Path dir=Files.createDirectory(root.resolve("fermata-mnn-v1"));
    Path keep=Files.writeString(dir.resolve("llm.mnn"),"approved");
    Path orphan=Files.writeString(dir.resolve("asset-123.tmp"),"partial");
    Path old=Files.writeString(dir.resolve("llm.mnn.tmp"),"old partial");
    Path outside=Files.writeString(root.resolve("outside.txt"),"private");
    Path link=Files.createSymbolicLink(dir.resolve("abandoned-link"),outside);
    Set<String> inventory=Set.of("llm.mnn","llm.mnn.weight");
    SoundWorldModelCache.pruneUnlisted(dir.toFile(),inventory);
    check(Files.readString(keep).equals("approved"));
    check(!Files.exists(orphan)&&!Files.exists(old)&&!Files.isSymbolicLink(link));
    check(Files.readString(outside).equals("private"));
    SoundWorldModelCache.pruneUnlisted(dir.toFile(),inventory);
    Path unexpected=Files.createDirectory(dir.resolve("unexpected"));
    try{SoundWorldModelCache.pruneUnlisted(dir.toFile(),inventory);throw new AssertionError("directory accepted");}
    catch(IOException expected){check(Files.isDirectory(unexpected));}
    try{SoundWorldModelCache.pruneUnlisted(root.toFile(),inventory);throw new AssertionError("wrong root accepted");}
    catch(IOException expected){check(Files.exists(outside));}
    Files.delete(unexpected);Files.delete(keep);Files.delete(dir);Files.delete(outside);Files.delete(root);
    System.out.println("Model cache recovery: PASS");
  }
}
