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
    long copied=40_000_000L,missing=120_000_000L;
    check(SoundWorldModelCache.hasRemainingInstallSpace(missing-copied+reserve,missing,copied));
    check(!SoundWorldModelCache.hasRemainingInstallSpace(missing-copied+reserve-1,missing,copied));
    check(SoundWorldModelCache.hasRemainingInstallSpace(reserve,missing,missing));
    check(!SoundWorldModelCache.hasRemainingInstallSpace(reserve-1,missing,missing));
    check(!SoundWorldModelCache.hasRemainingInstallSpace(Long.MAX_VALUE,missing,missing+1));
    check(!SoundWorldModelCache.hasRemainingInstallSpace(Long.MAX_VALUE,missing,-1));
    long frames=120L*48000,midiBytes=1_000_000,renderBytes=frames*4L+midiBytes+8L*1024*1024;
    check(SoundWorldModelCache.hasRenderSpace(renderBytes,frames,midiBytes));
    check(!SoundWorldModelCache.hasRenderSpace(renderBytes-1,frames,midiBytes));
    check(!SoundWorldModelCache.hasRenderSpace(Long.MAX_VALUE,Long.MAX_VALUE,midiBytes));
    check(!SoundWorldModelCache.hasRenderSpace(Long.MAX_VALUE,frames,1_000_001));
    check(!SoundWorldModelCache.hasRenderSpace(-1,frames,midiBytes));
    check(SoundWorldModelCache.hasRenderSpace(60L*48000*4+22+8L*1024*1024,60L*48000,22));
    long pcmBytes=frames*4L+8L*1024*1024;
    check(SoundWorldModelCache.hasPcmRenderSpace(pcmBytes,frames));
    check(!SoundWorldModelCache.hasPcmRenderSpace(pcmBytes-1,frames));
    check(!SoundWorldModelCache.hasPcmRenderSpace(Long.MAX_VALUE,Long.MAX_VALUE));
    check(!SoundWorldModelCache.hasPcmRenderSpace(-1,frames));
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
    Files.delete(unexpected);Files.delete(keep);Files.delete(dir);
    Path audio=root.resolve("fermata-audio");
    SoundWorldModelCache.pruneAbandonedAudio(audio.toFile());
    Files.createDirectory(audio);
    Path mid=Files.writeString(audio.resolve("score-orphan.mid"),"temporary");
    Path pcm=Files.writeString(audio.resolve("render-orphan.pcm"),"temporary");
    Path export=Files.writeString(audio.resolve("saved.wav"),"keep");
    Path audioLink=Files.createSymbolicLink(audio.resolve("render-link.pcm"),outside);
    SoundWorldModelCache.pruneAbandonedAudio(audio.toFile());
    check(!Files.exists(mid)&&!Files.exists(pcm)&&!Files.isSymbolicLink(audioLink));
    check(Files.readString(export).equals("keep")&&Files.readString(outside).equals("private"));
    Path nested=Files.createDirectory(audio.resolve("render-dir.pcm"));
    try{SoundWorldModelCache.pruneAbandonedAudio(audio.toFile());throw new AssertionError("audio directory accepted");}
    catch(IOException expected){check(Files.isDirectory(nested));}
    Files.delete(nested);Files.delete(export);Files.delete(audio);
    Files.createSymbolicLink(audio,root);
    try{SoundWorldModelCache.pruneAbandonedAudio(audio.toFile());throw new AssertionError("audio root link accepted");}
    catch(IOException expected){check(Files.exists(outside));}
    Files.delete(audio);Files.delete(outside);Files.delete(root);
    System.out.println("Model cache recovery: PASS");
  }
}
