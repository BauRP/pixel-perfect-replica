package kz.soundworld.ar;

import android.content.Context;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.util.Iterator;
import java.security.MessageDigest;
import java.io.InputStream;
import java.util.zip.ZipFile;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * First native integration step for the genuine Fermata/MNN pipeline.
 * Inspects only packaged, previously hash-verified local artifacts.
 * It NEVER loads unverified weights, invokes a placeholder generator,
 * starts a network request, or marks music generation as available.
 *
 * Music synthesis remains disabled until the original tokenizer, an actual
 * Fermata->MNN inference path and licensed MIDI->PCM rendering are connected.
 */
@CapacitorPlugin(name = "SoundWorldFermata")
public final class SoundWorldFermataPlugin extends Plugin {
  // A recreated Activity has a new plugin instance, but both instances
  // use the same private model directory and native runtime.
  private static final java.util.concurrent.locks.ReentrantLock MODEL_OWNER =
    new java.util.concurrent.locks.ReentrantLock();
  private static final java.util.concurrent.atomic.AtomicReference<SoundWorldFermataPlugin> SYNTH_OWNER =
    new java.util.concurrent.atomic.AtomicReference<>();
  private File preparedModelDirectory;
  // Bounded, inspector-only evidence for a lost Capacitor callback.
  private String lastFinishedPreparationId,lastFinishedGenerationId;
  // Cache only the metadata of files whose full SHA-256 was checked by
  // this inspector. Missing/changed files force real re-verification.
  private final java.util.Map<String,long[]> preparedFileStamps=new java.util.HashMap<>();
  private boolean preparedFilesUnchanged(){
    if(preparedModelDirectory==null||preparedFileStamps.isEmpty()||
       java.nio.file.Files.isSymbolicLink(preparedModelDirectory.toPath()))return false;
    File[] entries=preparedModelDirectory.listFiles();
    if(entries==null||entries.length!=preparedFileStamps.size())return false;
    try{
      for(File file:entries){
        long[] stamp=preparedFileStamps.get(file.getName());
        if(stamp==null||!file.isFile()||java.nio.file.Files.isSymbolicLink(file.toPath())||
           file.length()!=stamp[0]||file.lastModified()!=stamp[1])return false;
        android.system.StructStat identity=android.system.Os.lstat(file.getAbsolutePath());
        if(identity.st_dev!=stamp[2]||identity.st_ino!=stamp[3]||identity.st_ctime!=stamp[4])return false;
      }
      return true;
    }catch(android.system.ErrnoException|SecurityException error){return false;}
  }
  // Each flag belongs to its own serial native worker. A newly installed
  // package starts a new process, and must be verified again.
  private boolean mnnLibraryVerified=false,synthLibraryVerified=false;
  private final java.util.concurrent.atomic.AtomicReference<RenderRequest> preparationCancellation = new java.util.concurrent.atomic.AtomicReference<>();
  private static final class InsufficientModelStorage extends java.io.IOException {
    InsufficientModelStorage(long remaining){
      super("Для установки музыкальной модели нужно свободное место: "+((remaining+16L*1024*1024+1048575L)/1048576L)+" МБ");
    }
  }
  private void checkPreparation(java.util.concurrent.atomic.AtomicBoolean cancelled) throws java.io.IOException {
    if(destroyed||cancelled.get()||Thread.currentThread().isInterrupted())
      throw new java.io.IOException("Cancelled model preparation");
  }
  private JSONObject cachedVocabulary;
  private String[] cachedTokensById;
  private volatile boolean destroyed=false;
  private final ThreadPoolExecutor synthWorker = new ThreadPoolExecutor(
    1,1,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(2), r -> {
      Thread t=new Thread(r,"SoundWorld-Sonivox-PCM");
      t.setDaemon(true);
      return t;
    },new ThreadPoolExecutor.AbortPolicy()){
      @Override protected void terminated(){
        try{if(SYNTH_OWNER.get()==SoundWorldFermataPlugin.this)clearRenderedFile();}
        finally{SYNTH_OWNER.compareAndSet(SoundWorldFermataPlugin.this,null);}
      }
    };
  private final ThreadPoolExecutor packageWorker = new ThreadPoolExecutor(
    1,1,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(1), r -> {
      Thread t=new Thread(r,"SoundWorld-Package-Status");t.setDaemon(true);return t;
    },new ThreadPoolExecutor.AbortPolicy());
  private File renderedPcm;
  private long renderedFrames;
  // A queued read must name the exact completed score, not just a frame range.
  private String renderedId;
  // A completed score remains owned by its Android audio session, even
  // after the in-flight render request has left renderCancellation.
  private volatile RenderRequest renderedRequest;
  // The caller identifies an operation before rendering starts. A late
  // cancel/release must not affect a subsequent score in this same plugin.
  private static final class RenderRequest {
    final String id;
    volatile int audioSessionId;
    final java.util.concurrent.atomic.AtomicBoolean cancelled=new java.util.concurrent.atomic.AtomicBoolean(false);
    RenderRequest(String id,int audioSessionId){this.id=id;this.audioSessionId=audioSessionId;}
    boolean audioSessionAvailable(){
      // First score is prepared before any foreground PCM service exists.
      if(audioSessionId==0)return true;
      SoundWorldPlaybackService service=SoundWorldPlaybackService.current();
      return service!=null&&service.sessionId()==audioSessionId&&service.readyForPcm();
    }
    void checkAudioSession(){
      if(!audioSessionAvailable())cancelled.set(true);
    }
  }
  private final java.util.concurrent.atomic.AtomicReference<RenderRequest> renderCancellation = new java.util.concurrent.atomic.AtomicReference<>();
  // Accessed only on the serial synth worker, including its termination.
  private String renderOwnerId;
  // Only the serial synth worker writes/reads this bounded completion evidence.
  private String lastFinishedRenderOperationId;
  private static native long renderSonivoxFile(String midiPath,String pcmPath,long targetFrames,java.util.concurrent.atomic.AtomicBoolean cancelled);
  private boolean clearRenderedFile() {
    renderedFrames=0;
    renderedId=null;
    if(renderedPcm!=null&&renderedPcm.exists()&&!renderedPcm.delete())return false;
    renderedPcm=null;
    renderedRequest=null;
    return true;
  }
  // Called only by the serial synth worker. A delayed stop of an old
  // session cannot delete a new score; unsuccessful deletion keeps ownership.
  private void discardStoppedRenderedScore(){
    RenderRequest request=renderedRequest;
    if(request==null||SYNTH_OWNER.get()!=this)return;
    request.checkAudioSession();
    if(request.cancelled.get()&&clearRenderedFile()){
      renderOwnerId=null;
      SYNTH_OWNER.compareAndSet(this,null);
    }
  }
  private final java.util.concurrent.atomic.AtomicReference<RenderRequest> generationCancellation = new java.util.concurrent.atomic.AtomicReference<>();
  private static native int[] generateMnnIdsGuarded(String configPath, int[] inputIds, int maxTokens, int threads, int diversity, int requiredFirstId, int timeoutMs, java.util.concurrent.atomic.AtomicBoolean cancelled, SoundWorldFermataPromptPolicy.GeneratedOutputGuard outputGuard);
  private final ThreadPoolExecutor inspector = new ThreadPoolExecutor(
    1, 1, 0L, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(2), r -> {
      Thread t = new Thread(r, "SoundWorld-Fermata-Package");
      t.setDaemon(true);
      return t;
    }, new ThreadPoolExecutor.AbortPolicy());

  private static boolean assetPresent(Context context, String path) {
    if (path.isEmpty() || path.startsWith("/") || path.contains("..") ||
        path.contains("\\") || path.contains(":")) return false;
    try (InputStream stream=context.getAssets().open("offline-music/"+path)) {
      return stream.read()!=-1;
    } catch (Exception ignored) { return false; }
  }

  /** Modern Android may map native libraries directly from APK instead of
   * extracting them to nativeLibraryDir. Both layouts are genuine packaged
   * native code; a random external file must never count as installed. */
  private static boolean nativeLibraryPresent(Context context, String fileName) {
    if(!fileName.matches("lib[A-Za-z0-9_]+\\.so"))return false;
    String libraryDir=context.getApplicationInfo().nativeLibraryDir;
    if(libraryDir!=null&&!libraryDir.isEmpty()&&new File(libraryDir,fileName).isFile())
      return true;
    try(ZipFile apk=new ZipFile(context.getApplicationInfo().sourceDir)) {
      if(apk.getEntry("lib/arm64-v8a/"+fileName)!=null)return true;
    }catch(Exception ignored) { /* check package-owned splits below */ }
    String[] splits=context.getApplicationInfo().splitSourceDirs;
    if(splits!=null)for(String split:splits){
      try(ZipFile apk=new ZipFile(split)){
        if(apk.getEntry("lib/arm64-v8a/"+fileName)!=null)return true;
      }catch(Exception ignored){}
    }
    return false;
  }

  /** Verify real installed bytes, not just a .so name or manifest claim.
   * Check extracted and APK/split candidates; reject contradictory copies.
   * Runs only on the native worker, never on the UI/inspection path. */
  private static void verifyNativeLibrary(Context context,String name,String role,
      java.util.concurrent.atomic.AtomicBoolean cancelled,java.util.function.BooleanSupplier expired) throws Exception{
    SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
    if(!isArm64()||cancelled.get())throw new java.io.IOException("Native runtime unavailable");
    JSONObject manifest=new JSONObject(new String(readBounded(context,"manifest.json",256*1024),StandardCharsets.UTF_8));
    JSONArray files=manifest.getJSONArray("files");
    JSONObject selected=null;
    for(int i=0;i<files.length();i++){
      JSONObject item=files.getJSONObject(i);
      if(name.equals(item.optString("path"))){
        if(selected!=null||!role.equals(item.optString("role")))throw new java.io.IOException("Ambiguous native library");
        selected=item;
      }
    }
    if(selected==null||!allowedMusicLicense(selected.optString("license")))
      throw new java.io.IOException("Reviewed native library missing");
    long size=selected.getLong("sizeBytes");
    String expected=selected.getString("sha256");
    if(size<1||size>900000000L||!expected.matches("[a-f0-9]{64}"))
      throw new java.io.IOException("Invalid native inventory");
    android.content.pm.ApplicationInfo app=context.getApplicationInfo();
    boolean found=false;
    if(app.nativeLibraryDir!=null){
      File extracted=new File(app.nativeLibraryDir,name);
      if(extracted.exists()){
        if(!extracted.isFile()||extracted.length()!=size)throw new java.io.IOException("Extracted library size mismatch");
        try(InputStream in=new FileInputStream(extracted)){SoundWorldNativeLibraryIntegrity.verify(in,size,expected,cancelled,expired);}
        found=true;
      }
    }
    java.util.List<String> archives=new java.util.ArrayList<>();
    archives.add(app.sourceDir);
    if(app.splitSourceDirs!=null)java.util.Collections.addAll(archives,app.splitSourceDirs);
    for(String archive:archives){
      SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
      try(ZipFile apk=new ZipFile(archive)){
        java.util.zip.ZipEntry entry=apk.getEntry("lib/arm64-v8a/"+name);
        if(entry==null)continue;
        if(entry.getSize()!=size)throw new java.io.IOException("Packaged library size mismatch");
        try(InputStream in=apk.getInputStream(entry)){SoundWorldNativeLibraryIntegrity.verify(in,size,expected,cancelled,expired);}
        found=true;
      }
    }
    SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
    if(!found||cancelled.get())throw new java.io.IOException("Native library missing or cancelled");
  }

  private static boolean isArm64() {
    if(!android.os.Process.is64Bit())return false;
    String architecture=System.getProperty("os.arch","");
    if(!"aarch64".equalsIgnoreCase(architecture)&&!"arm64".equalsIgnoreCase(architecture))
      return false;
    for (String abi : Build.SUPPORTED_ABIS) {
      if ("arm64-v8a".equals(abi)) return true;
    }
    return false;
  }

  /** Verify the exact reviewed arithmetic report, not an arbitrary runtime
   * table. The independent reviewer, not this method, establishes provenance.
   * Does not authorize playback or relax package/license admission. */
  private static JSONArray reviewedVelocityCalibration(JSONObject manifest) throws Exception {
    JSONObject review=manifest.optJSONObject("velocityCalibration");
    if(review==null||!Integer.valueOf(1).equals(review.opt("schemaVersion"))||
       !(review.opt("reviewedBy") instanceof String)||review.optString("reviewedBy").trim().isEmpty()||
       !(review.opt("reviewedAt") instanceof String)||!review.optString("reviewedAt").matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")||
       !(review.opt("reviewedReportSha256") instanceof String)||!review.optString("reviewedReportSha256").matches("[a-f0-9]{64}")||
       !(review.opt("reportJson") instanceof String))return null;
    byte[] raw=review.getString("reportJson").getBytes(StandardCharsets.UTF_8);
    if(raw.length<1||raw.length>65536||
       !review.getString("reviewedReportSha256").equals(hexDigest(MessageDigest.getInstance("SHA-256").digest(raw))))return null;
    JSONObject report=new JSONObject(new String(raw,StandardCharsets.UTF_8));
    if(!"haster/Fermata-0.2B-v1".equals(report.optString("model"))||
       !"18b647098f579ee41db67c0ad4c7f7f39ce0eac1".equals(report.optString("revision"))||
       !"40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224".equals(report.optString("originalVocabularySha256"))||
       (!"paired-midi-arithmetic-candidate".equals(report.optString("scope"))&&
        !"project-compatible-velocity-v1".equals(report.optString("scope")))||
       !Boolean.FALSE.equals(report.opt("provenanceVerified"))||!Boolean.FALSE.equals(report.opt("productionApproved")))return null;
    JSONArray values=report.optJSONArray("values"),receipts=report.optJSONArray("receipts");
    if(values==null||values.length()!=16)return null;
    int previous=0;
    for(int i=0;i<values.length();i++){
      Object value=values.opt(i);
      if(!(value instanceof Integer)||(Integer)value<=previous||(Integer)value>127)return null;
      previous=(Integer)value;
    }
    if("project-compatible-velocity-v1".equals(report.optString("scope"))){
      if(!"soundworld-linear-midpoints-v1".equals(report.optString("profile"))||
         !"2026-12-11".equals(report.optString("userAuthorizationDate"))||
         !Boolean.FALSE.equals(report.opt("originalCalibration"))||report.has("receipts"))return null;
      for(int i=0;i<16;i++)if(values.getInt(i)!=4+8*i)return null;
      return values;
    }
    if(receipts==null||receipts.length()<1||receipts.length()>64)return null;
    Set<String> seen=new HashSet<>(),seenMidi=new HashSet<>();
    for(int i=0;i<receipts.length();i++){
      JSONObject item=receipts.optJSONObject(i);
      if(item==null||!(item.opt("sourceUrl") instanceof String)||!item.optString("sourceUrl").startsWith("https://")||
         !(item.opt("receiptSha256") instanceof String)||!item.optString("receiptSha256").matches("[a-f0-9]{64}")||
         !(item.opt("midiSha256") instanceof String)||!item.optString("midiSha256").matches("[a-f0-9]{64}")||
         !seen.add(item.optString("receiptSha256"))||!seenMidi.add(item.optString("midiSha256"))||!(item.opt("noteCount") instanceof Integer)||
         item.getInt("noteCount")<1||item.getInt("noteCount")>50000)return null;
    }
    return values;
  }

  /** Bind the actual hash-checked codec to the independent exact decoder review.
   * A valid calibration report and a compatible marker alone are insufficient. */
  private static boolean reviewedCodecBinding(JSONObject manifest,byte[] codecBytes) throws Exception {
    JSONObject review=manifest.optJSONObject("decoderReview");
    JSONObject velocity=manifest.optJSONObject("velocityCalibration");
    if(review==null||velocity==null||!Integer.valueOf(1).equals(review.opt("schemaVersion"))||
       !(review.opt("reviewedBy") instanceof String)||review.optString("reviewedBy").trim().isEmpty()||
       !(review.opt("reviewedAt") instanceof String)||!review.optString("reviewedAt").matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))return false;
    for(String key:new String[]{"originalCodecSha256","reviewedCodecSha256","reviewedVelocityReportSha256","reviewedBuildEvidenceSha256"})
      if(!(review.opt(key) instanceof String)||!review.optString(key).matches("[a-f0-9]{64}"))return false;
    String actual=hexDigest(MessageDigest.getInstance("SHA-256").digest(codecBytes));
    return actual.equals(review.optString("reviewedCodecSha256"))&&
      !actual.equals(review.optString("originalCodecSha256"))&&
      review.optString("reviewedVelocityReportSha256").equals(velocity.optString("reviewedReportSha256"))&&
      review.optString("reviewedBuildEvidenceSha256").equals(manifest.optString("reviewedBuildEvidenceSha256"));
  }

  private static JSObject inspectPackage(Context context) {
    return inspectPackage(context,null);
  }
  private static JSObject inspectPackage(Context context,java.util.concurrent.atomic.AtomicBoolean cancelled) {
    JSObject out = new JSObject();
    out.put("model", "haster/Fermata-0.2B-v1");
    out.put("runtime", "Alibaba/MNN");
    out.put("manifestPresent", false);
    out.put("modelPackaged", false);
    out.put("tokenizerPackaged", false);
    out.put("mnnPackaged", false);
    out.put("synthPackaged", false);
    out.put("soundbankPackaged", false);
    out.put("licenseEvidencePackaged", false);
    out.put("packageComplete", false);
    out.put("arm64Supported", isArm64());
    // This field must change ONLY when real native inference and 60s+ audio
    // generation work end-to-end; mere presence of assets cannot enable Play.
    out.put("generationReady", false);
    try (InputStream stream=context.getAssets().open("offline-music/manifest.json")) {
      // The build-time gate already SHA256-checks every staged artifact.
      // Do not hash ~900MB of assets on a Capacitor or Android UI thread.
      byte[] data = new byte[256 * 1024 + 1];
      int length=0;
      while(length<data.length) {
        if(cancelled!=null&&cancelled.get())return out;
        int n=stream.read(data,length,data.length-length);
        if(n<0)break;
        length+=n;
      }
      if(length>256 * 1024)return out;
      JSONObject manifest=new JSONObject(new String(data,0,length,StandardCharsets.UTF_8));
      if(manifest.optInt("schemaVersion")!=1 ||
         !"haster/Fermata-0.2B-v1".equals(manifest.optString("model")) ||
         !"Alibaba/MNN".equals(manifest.optString("runtime")))return out;
      out.put("manifestPresent",true);
      final boolean privateTest="owner-authorized-private-test".equals(manifest.optString("reviewScope"))&&
          Boolean.FALSE.equals(manifest.opt("independentReviewVerified"))&&
          Boolean.FALSE.equals(manifest.opt("publicDistributionApproved"))&&
          Boolean.FALSE.equals(manifest.opt("productionApproved"))&&
          "9ad04bd5b62e10b905b2d58933be0d9995628414e24bc70533e626ea950bdc80".equals(manifest.optString("reviewedBuildEvidenceSha256"));
      if(manifest.has("reviewScope")&&!privateTest)return out;
      JSONArray files=manifest.optJSONArray("files");
      if(files==null || files.length()<12 || files.length()>128||
         !(manifest.opt("reviewedBy") instanceof String)||manifest.optString("reviewedBy").trim().isEmpty()||
         !manifest.optString("reviewedAt").matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))return out;
      Set<String> noticePaths=new HashSet<>();
      Set<String> referencedNotices=new HashSet<>();
      java.util.Map<String,String> noticeLicenses=new java.util.HashMap<>();
      long totalBytes=0;
      Set<String> roles=new HashSet<>();
      Set<String> paths=new HashSet<>();
      Set<String> rolePaths=new HashSet<>();
      boolean filesPresent=true;
      JSONObject bankEvidence=null,synthEntry=null;
      int soundbankCount=0;
      for(int i=0;i<files.length();i++) {
        if(cancelled!=null&&cancelled.get())return out;
        JSONObject item=files.optJSONObject(i);
        if(item==null){filesPresent=false;break;}
        String role=item.optString("role");
        String path=item.optString("path");
        if(!safeInventoryPath(path)||!paths.add(path)||!exactMusicRolePath(role,path)){filesPresent=false;break;}
        if(!allowedMusicLicense(item.optString("license")) ||
           !(item.opt("owner") instanceof String)||item.optString("owner").trim().isEmpty()||
           !(item.opt("sourceUrl") instanceof String)||!item.optString("sourceUrl").startsWith("https://")||
           !item.optString("sha256").matches("[a-f0-9]{64}") ||
           item.optLong("sizeBytes",0)<=0 || item.optLong("sizeBytes",0)>900000000L) {
          filesPresent=false;
          break;
        }
        totalBytes+=item.optLong("sizeBytes");
        if(totalBytes>900000000L){filesPresent=false;break;}
        if("notice".equals(role)){
          int noticeLimit=("licenses/NDK_NOTICE".equals(path)||"licenses/NDK_TOOLCHAIN_NOTICE".equals(path))?2000000:500000;
          if(item.optLong("sizeBytes")>noticeLimit){filesPresent=false;break;}
          byte[] evidence=readBounded(context,path,noticeLimit);
          String licenseText=new String(evidence,StandardCharsets.UTF_8);
          if(evidence.length!=item.optLong("sizeBytes")||
             !hexDigest(MessageDigest.getInstance("SHA-256").digest(evidence)).equals(item.optString("sha256"))||
             !(hasLicenseText(item.optString("license"),licenseText)||
               (privateTest&&"Apache-2.0".equals(item.optString("license"))&&
                (("licenses/FERMATA_UPSTREAM_README.md".equals(path)&&"4903fa6a6796a8a5a11423712ef906184e3592d945e6b14d83be76c2767ec7ff".equals(item.optString("sha256")))||
                 ("licenses/MNN_TEXT_ONLY_MODIFICATIONS.txt".equals(path)&&"e029f062c858246a4b06ea27f736712a598738fbb2fb56e6cfd080389106595a".equals(item.optString("sha256"))))))){
            filesPresent=false;break;
          }
          noticePaths.add(path);
          noticeLicenses.put(path,item.optString("license"));
        }else{
          if(!("model".equals(role)||"tokenizer".equals(role)||"mnn-arm64".equals(role)||
               "synth-arm64".equals(role)||"soundbank".equals(role))||
             !safeInventoryPath(item.optString("noticePath"))){filesPresent=false;break;}
          referencedNotices.add(item.optString("noticePath"));
        }
        final boolean exists;
        if("mnn-arm64".equals(role) || "synth-arm64".equals(role)) {
          if(!path.matches("lib[A-Za-z0-9_]+\\.so")) {filesPresent=false;break;}
          exists=nativeLibraryPresent(context,path);
        } else {
          exists=assetPresent(context,path);
        }
        if(!exists){filesPresent=false;break;}
        if("soundbank".equals(role)){
          soundbankCount++;
          if("instruments/sonivox-embedded-bank.json".equals(path))bankEvidence=item;
        }
        if("synth-arm64".equals(role)&&"libsoundworld_sonivox.so".equals(path))synthEntry=item;
        roles.add(role);
        rolePaths.add(role+":"+path);
      }
      out.put("modelPackaged", roles.contains("model"));
      out.put("tokenizerPackaged", roles.contains("tokenizer"));
      out.put("mnnPackaged", roles.contains("mnn-arm64"));
      out.put("synthPackaged", roles.contains("synth-arm64"));
      boolean embeddedBank=false;
      if(filesPresent&&soundbankCount==1&&bankEvidence!=null&&synthEntry!=null&&bankEvidence.optLong("sizeBytes")<=4096){
        byte[] proof=readBounded(context,"instruments/sonivox-embedded-bank.json",4096);
        JSONObject bank=new JSONObject(new String(proof,StandardCharsets.UTF_8));
        embeddedBank=proof.length==bankEvidence.optLong("sizeBytes")&&
          hexDigest(MessageDigest.getInstance("SHA-256").digest(proof)).equals(bankEvidence.optString("sha256"))&&
          bank.optInt("schemaVersion")==1&&Boolean.TRUE.equals(bank.opt("embedded"))&&
          "d07f6b355fbdfe79d60f0cb9192cbd8a317737e7".equals(bank.optString("revision"))&&
          "arm-wt-22k/lib_src/wt_22khz.c".equals(bank.optString("sourcePath"))&&
          "785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f".equals(bank.optString("sourceSha256"))&&
          synthEntry.optString("sha256").equals(bank.optString("librarySha256"))&&
          "Apache-2.0".equals(bank.optString("license"));
      }
      out.put("soundbankPackaged", embeddedBank);
      boolean reviewedEvidence=filesPresent&&!noticePaths.isEmpty()&&noticePaths.containsAll(referencedNotices);
      if(reviewedEvidence)for(int i=0;i<files.length();i++){
        JSONObject item=files.getJSONObject(i);
        if(!"notice".equals(item.optString("role"))&&
           !noticeCovers(item.optString("license"),noticeLicenses.get(item.optString("noticePath")))){
          reviewedEvidence=false;break;
        }
      }
      out.put("licenseEvidencePackaged", reviewedEvidence);
      out.put("packageComplete", (cancelled==null||!cancelled.get()) && reviewedEvidence && filesPresent &&
        rolePaths.contains("model:model/config.json") && rolePaths.contains("model:model/llm_config.json") &&
        rolePaths.contains("model:model/llm.mnn") && rolePaths.contains("model:model/llm.mnn.weight") &&
        rolePaths.contains("model:model/tokenizer.txt") && rolePaths.contains("tokenizer:tokenizer/vocab.json") &&
        rolePaths.contains("tokenizer:tokenizer/bpe.json") && rolePaths.contains("tokenizer:tokenizer/codec.json") &&
        rolePaths.contains("mnn-arm64:libsoundworld_fermata_mnn.so") && rolePaths.contains("synth-arm64:libsoundworld_sonivox.so") &&
        roles.contains("model") &&
        roles.contains("tokenizer") && roles.contains("mnn-arm64") &&
        roles.contains("synth-arm64") && embeddedBank &&
        roles.contains("notice"));
      // The file-inventory receipt is separate from calibration admission.
      // Never expose a calibration from an incomplete package.
      if(out.optBoolean("packageComplete")){
        JSONArray calibration=reviewedVelocityCalibration(manifest);
        if(calibration!=null){
          out.put("velocityCalibration",calibration);
          // A calibration does not prove approval of the original decoder.
          // Read the exact hash-bound descriptor from the reviewed inventory.
          if(cancelled!=null&&cancelled.get())return out;
          byte[] codecBytes=readVerifiedTokenizer(context,files,"tokenizer/codec.json",4*1024*1024);
          if(!reviewedCodecBinding(manifest,codecBytes))return out;
          JSONObject codec=new JSONObject(new String(codecBytes,StandardCharsets.UTF_8));
          JSONObject velocityReport=new JSONObject(manifest.getJSONObject("velocityCalibration").getString("reportJson"));
          boolean compatible="project-compatible-velocity-v1".equals(velocityReport.optString("scope"));
          if((cancelled==null||!cancelled.get())&&
             (compatible?"verified-compatible-v1".equals(codec.optString("decoderStatus")):
             "verified-original".equals(codec.optString("decoderStatus")))&&
             "haster/Fermata-0.2B-v1".equals(codec.optString("model"))&&
             "18b647098f579ee41db67c0ad4c7f7f39ce0eac1".equals(codec.optString("revision"))&&
             codec.optInt("schemaVersion")==1&&codec.optInt("vocabularySize")==9507&&
             codec.optInt("ticksPerQuarter")==24&&
             "40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224".equals(codec.optString("originalVocabularySha256"))&&
             "edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09".equals(codec.optString("originalBpeSha256"))&&
             "atomic".equals(codec.optString("tokenizationForCheckpoint"))&&
             Boolean.FALSE.equals(codec.opt("bpeMergesAppliedDuringTraining"))){
            if(compatible)out.put("decoderStatus","verified-compatible-v1");
            else out.put("decoderStatus","verified-original");
          }
        }
      }
    }catch(Exception ignored) {
      // Missing or corrupt package: fail closed; never claim that Fermata ran.
    }
    return out;
  }

  private static boolean allowedMusicLicense(String license){
    return "Apache-2.0".equals(license)||
        "MIT".equals(license)||
        "Apache-2.0 AND MIT".equals(license)||
        "Apache-2.0 WITH LLVM-exception".equals(license)||
        "Apache-2.0 AND Apache-2.0 WITH LLVM-exception".equals(license)||
        "MIT AND Apache-2.0 WITH LLVM-exception".equals(license)||
        "Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception".equals(license)||
        "BSD-3-Clause".equals(license)||
        "Apache-2.0 AND BSD-3-Clause".equals(license)||
        "MIT AND BSD-3-Clause".equals(license)||
        "Apache-2.0 AND MIT AND BSD-3-Clause".equals(license)||
        "Apache-2.0 WITH LLVM-exception AND BSD-3-Clause".equals(license)||
        "Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause".equals(license)||
        "MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause".equals(license)||
        "Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause".equals(license);
  }
  private static boolean noticeCovers(String artifact,String notice){
    if(!allowedMusicLicense(artifact)||!allowedMusicLicense(notice))return false;
    return java.util.Arrays.asList(notice.split(" AND ")).containsAll(java.util.Arrays.asList(artifact.split(" AND ")));
  }
  private static boolean hasLicenseText(String license,String text){
    if(!allowedMusicLicense(license))return false;
    String normalized=text.toLowerCase(java.util.Locale.ROOT).replaceAll("\\s+"," ");
    if(license.contains("Apache-2.0")&&
       !java.util.regex.Pattern.compile("Apache License,?\\s*Version 2\\.0|SPDX-License-Identifier:\\s*Apache-2\\.0",
          java.util.regex.Pattern.CASE_INSENSITIVE).matcher(text).find())return false;
    if(license.contains("MIT")&&
       (!normalized.contains("permission is hereby granted")||!normalized.contains("free of charge")||
        !normalized.contains("the software is provided")||!normalized.contains("as is")||!normalized.contains("copyright")))return false;
    if(license.contains("Apache-2.0 WITH LLVM-exception")&&
       (!normalized.contains("llvm exceptions to the apache 2.0 license")||
        !normalized.contains("embedded into an object form")||
        !normalized.contains("with respect to the combined software")))return false;
    if(license.contains("BSD-3-Clause")){
      String bsd=text.replaceAll("(?m)^\\s*(?://|\\*)\\s?","").toLowerCase(java.util.Locale.ROOT).replaceAll("\\s+"," ");
      for(String marker:new String[]{"copyright","redistribution and use in source and binary forms","redistributions of source code must retain","redistributions in binary form must reproduce","may be used to endorse or promote","disclaimer","as is"})
        if(!bsd.contains(marker))return false;
    }
    return true;
  }

  private static boolean exactMusicRolePath(String role,String path){
    switch(role){
      case "model": return path.matches("model/[A-Za-z0-9_.-]+");
      case "tokenizer": return path.equals("tokenizer/vocab.json")||path.equals("tokenizer/bpe.json")||path.equals("tokenizer/codec.json");
      case "mnn-arm64": return path.equals("libsoundworld_fermata_mnn.so");
      case "synth-arm64": return path.equals("libsoundworld_sonivox.so");
      case "soundbank": return path.equals("instruments/sonivox-embedded-bank.json");
      case "notice": return !path.startsWith("model/")&&!path.startsWith("tokenizer/")&&!path.startsWith("instruments/")&&!path.endsWith(".so");
      default: return false;
    }
  }

  private static boolean safeInventoryPath(String path){
    if(path.isEmpty()||path.length()>240||path.startsWith("/")||path.contains("\\")||path.contains(":"))return false;
    for(String part:path.split("/",-1))if(part.isEmpty()||part.equals(".")||part.equals(".."))return false;
    return !path.equals("manifest.json");
  }

  private static byte[] readBounded(Context context,String path,int maximum) throws Exception {
    try(InputStream in=context.getAssets().open("offline-music/"+path);
        ByteArrayOutputStream out=new ByteArrayOutputStream()) {
      byte[] buffer=new byte[8192];
      int n;
      while((n=in.read(buffer))!=-1) {
        if(out.size()+n>maximum)throw new IllegalArgumentException("Fermata asset too large");
        out.write(buffer,0,n);
      }
      return out.toByteArray();
    }
  }

  // This checkpoint was trained on atomic tokens (the author's known BPE
  // training issue). Use the actual upstream dictionary, not generic Llama
  // text tokenization. Do not guess a mapping if the format differs.
  private void checkCodecActive(java.util.concurrent.atomic.AtomicBoolean cancelled) throws java.io.IOException {
    if(destroyed||Thread.currentThread().isInterrupted()||(cancelled!=null&&cancelled.get()))
      throw new java.io.IOException("Original codec operation cancelled");
  }
  private JSONObject loadAtomicVocabulary(Context context) throws Exception {
    return loadAtomicVocabulary(context,null);
  }
  private JSONObject loadAtomicVocabulary(Context context,java.util.concurrent.atomic.AtomicBoolean cancelled) throws Exception {
    checkCodecActive(cancelled);
    if(cachedVocabulary!=null)return cachedVocabulary;
    JSONObject manifest=new JSONObject(new String(
        readBounded(context,"manifest.json",256*1024),StandardCharsets.UTF_8));
    if(manifest.optInt("schemaVersion")!=1 ||
       !"haster/Fermata-0.2B-v1".equals(manifest.optString("model")) ||
       !"Alibaba/MNN".equals(manifest.optString("runtime")))
      throw new IllegalArgumentException("Wrong Fermata manifest");
    JSONArray files=manifest.getJSONArray("files");
    byte[] bytes=readVerifiedTokenizer(context,files,"tokenizer/vocab.json",2*1024*1024);
    if(!"40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224".equals(
        hexDigest(MessageDigest.getInstance("SHA-256").digest(bytes))))
      throw new IllegalArgumentException("Wrong original vocabulary revision");
    checkCodecActive(cancelled);
    byte[] bpe=readVerifiedTokenizer(context,files,"tokenizer/bpe.json",2*1024*1024);
    if(!"edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09".equals(
        hexDigest(MessageDigest.getInstance("SHA-256").digest(bpe))))
      throw new IllegalArgumentException("Wrong original BPE revision");
    checkCodecActive(cancelled);
    JSONObject codec=new JSONObject(new String(
        readVerifiedTokenizer(context,files,"tokenizer/codec.json",4*1024*1024),StandardCharsets.UTF_8));
    checkCodecActive(cancelled);
    if(codec.optInt("schemaVersion")!=1||codec.optInt("vocabularySize")!=9507||
       codec.optInt("ticksPerQuarter")!=24||
       !"haster/Fermata-0.2B-v1".equals(codec.optString("model"))||
       !"18b647098f579ee41db67c0ad4c7f7f39ce0eac1".equals(codec.optString("revision"))||
       !"40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224".equals(codec.optString("originalVocabularySha256"))||
       !"edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09".equals(codec.optString("originalBpeSha256"))||
       !"atomic".equals(codec.optString("tokenizationForCheckpoint"))||
       !Boolean.FALSE.equals(codec.opt("bpeMergesAppliedDuringTraining")))
      throw new IllegalArgumentException("Wrong original Fermata codec");
    JSONObject document=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
    JSONObject map=document;
    if(document.optJSONObject("model")!=null)map=document.getJSONObject("model").getJSONObject("vocab");
    else if(document.optJSONObject("vocab")!=null)map=document.getJSONObject("vocab");
    JSONArray table=codec.getJSONArray("tokensById");
    if(map.length()!=9507||table.length()!=9507)
      throw new IllegalArgumentException("Unsupported Fermata vocabulary format");
    String[] byId=new String[9507];
    Iterator<String> keys=map.keys();
    while(keys.hasNext()) {
      checkCodecActive(cancelled);
      String token=keys.next();
      Object value=map.get(token);
      if(!(value instanceof Integer))throw new IllegalArgumentException("Invalid vocabulary ID");
      int id=(Integer)value;
      if(id<0||id>=9507||byId[id]!=null||!token.equals(table.getString(id)))
        throw new IllegalArgumentException("Original codec and vocabulary disagree");
      byId[id]=token;
    }
    checkCodecActive(cancelled);
    cachedTokensById=byId;
    cachedVocabulary=map;
    return map;
  }

  private static byte[] readVerifiedTokenizer(Context context,JSONArray files,String path,int maximum) throws Exception {
    JSONObject found=null;
    for(int i=0;i<files.length();i++){
      JSONObject item=files.getJSONObject(i);
      if(path.equals(item.optString("path"))){
        if(found!=null||!"tokenizer".equals(item.optString("role"))||
           !allowedMusicLicense(item.optString("license")))
          throw new IllegalArgumentException("Ambiguous original codec asset");
        found=item;
      }
    }
    if(found==null)throw new IllegalArgumentException("Original codec asset missing");
    byte[] bytes=readBounded(context,path,maximum);
    if(bytes.length!=found.getLong("sizeBytes")||
       !hexDigest(MessageDigest.getInstance("SHA-256").digest(bytes)).equals(found.getString("sha256")))
      throw new IllegalArgumentException("Original codec asset checksum mismatch");
    return bytes;
  }

  /** Convert existing conditioning strings into the original model's IDs.
   * This is only the input tokenizer stage; generationReady stays false. */
  @PluginMethod public void encodeHeader(PluginCall call) {
    final JSONArray tokens=call.getArray("tokens");
    final JSONArray prefix=call.getArray("prefixTokens");
    if(tokens==null||tokens.length()<8||tokens.length()>32||
       (prefix!=null&&prefix.length()+tokens.length()>=4096)) {
      call.reject("Некорректный музыкальный заголовок Fermata");return;
    }
    final Context context=getContext().getApplicationContext();
    try {
      inspector.execute(()->{
        try {
          JSONObject vocab=loadAtomicVocabulary(context);
          java.util.List<String> headerTokens=new java.util.ArrayList<>();
          for(int i=0;i<tokens.length();i++){
            checkCodecActive(null);
            Object token=tokens.get(i);
            if(!(token instanceof String))throw new IllegalArgumentException("Invalid Fermata header token");
            headerTokens.add((String)token);
          }
          SoundWorldFermataPromptPolicy.validateHeader(headerTokens);
          java.util.List<String> prefixTokens=new java.util.ArrayList<>();
          if(prefix!=null)for(int i=0;i<prefix.length();i++){
            checkCodecActive(null);
            Object token=prefix.get(i);
            if(!(token instanceof String))throw new IllegalArgumentException("Invalid atomic prefix token");
            prefixTokens.add((String)token);
          }
          SoundWorldFermataPromptPolicy.validatePrefix(headerTokens,prefixTokens);
          JSONArray ids=new JSONArray();
          for(int i=0;i<tokens.length();i++) {
            checkCodecActive(null);
            String token=tokens.getString(i);
            if(!vocab.has(token))throw new IllegalArgumentException("Unknown original musical token");
            ids.put(vocab.getInt(token));
          }
          for(String token:prefixTokens){
            checkCodecActive(null);
            if(!vocab.has(token))throw new IllegalArgumentException("Invalid atomic prefix token");
            ids.put(vocab.getInt(token));
          }
          checkCodecActive(null);
          JSObject result=new JSObject();
          result.put("tokenIds",ids);
          call.resolve(result);
        }catch(OutOfMemoryError exhausted){call.reject("Недостаточно оперативной памяти для словаря Fermata");}
        catch(Exception e){call.reject("Оригинальный словарь Fermata недоступен или несовместим");}
      });
    }catch(RejectedExecutionException e){call.reject("Музыкальный токенизатор занят");}
  }

  /** Reverse the actual model output IDs. Musical parsing is a separate
   * stage; never reinterpret numeric IDs using a guessed token grammar. */
  @PluginMethod public void decodeTokens(PluginCall call) {
    final JSONArray ids=call.getArray("tokenIds");
    if(ids==null||ids.length()<1||ids.length()>4096) {
      call.reject("Некорректная длина результата Fermata");return;
    }
    final Context context=getContext().getApplicationContext();
    try {
      inspector.execute(()->{
        try {
          loadAtomicVocabulary(context);
          String[] byId=cachedTokensById;
          if(byId==null)throw new IllegalStateException("Original codec not loaded");
          JSONArray tokens=new JSONArray();
          for(int i=0;i<ids.length();i++) {
            checkCodecActive(null);
            Object value=ids.get(i);
            if(!(value instanceof Integer))throw new IllegalArgumentException("Invalid token ID");
            int id=(Integer)value;
            if(id<0||id>=byId.length||byId[id]==null)
              throw new IllegalArgumentException("Unknown token ID");
            tokens.put(byId[id]);
          }
          checkCodecActive(null);
          JSObject result=new JSObject();
          result.put("tokens",tokens);
          call.resolve(result);
        }catch(OutOfMemoryError exhausted){call.reject("Недостаточно оперативной памяти для музыкальных токенов");}
        catch(Exception e){call.reject("Не удалось прочитать оригинальные музыкальные токены");}
      });
    }catch(RejectedExecutionException e){call.reject("Музыкальный токенизатор занят");}
  }

  /** Materialize actual verified model files to app-private storage for MNN.
   * Assets compressed inside an APK are not ordinary mmap-able files.
   * Never run on startup/UI thread; no network or shared storage. */
  @PluginMethod public void prepareModel(PluginCall call) {
    final Context context=getContext().getApplicationContext();
    final String operationId=call.getString("operationId");
    if(operationId==null||!operationId.matches("[a-f0-9]{32}")){
      call.reject("Не подтверждена музыкальная операция");return;
    }
    final Integer audioSessionId=call.getInt("audioSessionId",0);
    if(audioSessionId==null||audioSessionId<0){
      call.reject("Некорректный аудиосеанс");return;
    }
    final RenderRequest request=new RenderRequest(operationId,audioSessionId);
    if(!request.audioSessionAvailable()){
      call.reject("Аудиосеанс завершён");return;
    }
    final java.util.concurrent.atomic.AtomicBoolean cancelled=request.cancelled;
    if(destroyed||!preparationCancellation.compareAndSet(null,request)){
      call.reject("Подготовка музыкальной модели уже выполняется");return;
    }
    request.checkAudioSession();
    try {
      inspector.execute(()->{
        boolean ownsModel=false;
        JSObject response=null;
        String failure=null;
        String stage="проверка музыкального комплекта";
        try {
          request.checkAudioSession();
          checkPreparation(cancelled);
          ownsModel=MODEL_OWNER.tryLock();
          if(!ownsModel)throw new IllegalStateException("Previous model operation still owns the runtime");
          if(!isArm64())throw new IllegalStateException("ARM64 required");
          // Direct bridge calls must obey the same full package gate as Play.
          if(!inspectPackage(context,cancelled).optBoolean("packageComplete",false))
            throw new IllegalStateException("Complete reviewed music package required");
          stage="проверка оригинального словаря";
          loadAtomicVocabulary(context,cancelled);
          checkPreparation(cancelled);
          if(preparedModelDirectory!=null&&preparedFilesUnchanged()){
            request.checkAudioSession();
            checkPreparation(cancelled);
            JSObject result=new JSObject();
            result.put("modelDirectory",preparedModelDirectory.getAbsolutePath());
          result.put("operationId",operationId);
            result.put("generationReady",false);
            response=result;return;
          }
          stage="проверка и установка файлов модели";
          preparedModelDirectory=null;
          preparedFileStamps.clear();
          JSONObject manifest=new JSONObject(new String(
            readBounded(context,"manifest.json",256*1024),StandardCharsets.UTF_8));
          if(manifest.optInt("schemaVersion")!=1 ||
             !"haster/Fermata-0.2B-v1".equals(manifest.optString("model")) ||
             !"Alibaba/MNN".equals(manifest.optString("runtime")))
            throw new IllegalArgumentException("Wrong model manifest");
          JSONArray entries=manifest.getJSONArray("files");
          if(entries.length()>128)throw new IllegalArgumentException("Too many assets");
          File dir=new File(context.getNoBackupFilesDir(),"fermata-mnn-v1");
          if(java.nio.file.Files.isSymbolicLink(dir.toPath())||
             (!dir.isDirectory()&&!dir.mkdirs()))throw new java.io.IOException("Model directory unavailable");
          // Validate the entire approved model inventory before removing
          // any abandoned file or reserving space for a replacement.
          java.util.Map<String,JSONObject> modelEntries=new java.util.LinkedHashMap<>();
          for(int i=0;i<entries.length();i++) {
            checkPreparation(cancelled);
            JSONObject item=entries.getJSONObject(i);
            if(!"model".equals(item.optString("role")))continue;
            String path=item.getString("path");
            // MNN model files are stored as model/<flat filename>.
            if(!path.matches("model/[A-Za-z0-9_.-]+")||path.contains("..")||
               !allowedMusicLicense(item.optString("license")))
              throw new IllegalArgumentException("Invalid MNN asset");
            String name=path.substring(6);
            if(modelEntries.put(name,item)!=null)throw new IllegalArgumentException("Duplicate MNN asset");
            long size=item.getLong("sizeBytes");
            String expected=item.getString("sha256");
            if(size<1||size>900000000L||!expected.matches("[a-f0-9]{64}"))
              throw new IllegalArgumentException("Invalid MNN asset inventory");
          }
          Set<String> names=modelEntries.keySet();
          if(!names.contains("config.json")||!names.contains("llm_config.json")||
             !names.contains("llm.mnn")||!names.contains("llm.mnn.weight")||
             !names.contains("tokenizer.txt"))
            throw new java.io.IOException("Incomplete MNN model");
          checkPreparation(cancelled);
          SoundWorldModelCache.pruneUnlisted(dir,names);
          // Budget the complete remaining installation, not just the next
          // file. Otherwise a 900 MB package may fail after copying hundreds
          // of megabytes even when the initial free space is insufficient.
          java.util.Map<String,JSONObject> missingEntries=new java.util.LinkedHashMap<>();
          long missingBytes=0;
          for(java.util.Map.Entry<String,JSONObject> entry:modelEntries.entrySet()){
            checkPreparation(cancelled);
            String name=entry.getKey();
            JSONObject item=entry.getValue();
            long size=item.getLong("sizeBytes");
            String expected=item.getString("sha256");
            File dest=new File(dir,name);
            if(java.nio.file.Files.isSymbolicLink(dest.toPath()))throw new java.io.IOException("Invalid model file link");
            if(dest.isFile()&&dest.length()==size&&expected.equals(hashFile(dest,cancelled)))continue;
            // A verified cache is reconstructible from APK assets. Do not
            // retain a corrupt copy that prevents its own replacement.
            checkPreparation(cancelled);
            if(dest.exists()){
              if(!dest.isFile()||!dest.delete())throw new java.io.IOException("Cannot replace invalid model cache file");
            }
            missingEntries.put(name,item);
            missingBytes+=size;
          }
          checkPreparation(cancelled);
          if(!SoundWorldModelCache.hasInstallSpace(dir.getUsableSpace(),missingBytes))
            throw new InsufficientModelStorage(missingBytes);
          for(java.util.Map.Entry<String,JSONObject> entry:missingEntries.entrySet()){
            checkPreparation(cancelled);
            String name=entry.getKey();
            JSONObject item=entry.getValue();
            String path=item.getString("path");
            long size=item.getLong("sizeBytes");
            String expected=item.getString("sha256");
            File dest=new File(dir,name);
            // Other apps can consume storage between files. Keep the reserve
            // for the entire remaining inventory, and never replace a link.
            if(java.nio.file.Files.isSymbolicLink(dest.toPath())||dest.exists())
              throw new java.io.IOException("Model cache changed during preparation");
            if(!SoundWorldModelCache.hasInstallSpace(dir.getUsableSpace(),missingBytes))
              throw new InsufficientModelStorage(missingBytes);
            File temp=File.createTempFile("asset-",".tmp",dir);
            try {
              MessageDigest digest=MessageDigest.getInstance("SHA-256");
              long copied=0,nextSpaceCheck=4L*1024*1024;
              byte[] buffer=new byte[65536];
              try(InputStream in=context.getAssets().open("offline-music/"+path);
                  FileOutputStream out=new FileOutputStream(temp)) {
                int n;
                while((n=in.read(buffer))!=-1) {
                  checkPreparation(cancelled);
                  if(n==0)throw new java.io.IOException("Model stream made no progress");
                  copied+=n;
                  if(copied>size)throw new java.io.IOException("Unexpected model size");
                  out.write(buffer,0,n);
                  digest.update(buffer,0,n);
                  if(copied>=nextSpaceCheck){
                    if(!SoundWorldModelCache.hasRemainingInstallSpace(dir.getUsableSpace(),missingBytes,copied))
                      throw new InsufficientModelStorage(missingBytes-copied);
                    nextSpaceCheck=copied+4L*1024*1024;
                  }
                }
                // Commit only a fully verified and flushed private cache file.
                if(copied!=size||!expected.equals(hexDigest(digest.digest())))
                  throw new java.io.IOException("MNN asset checksum mismatch");
                checkPreparation(cancelled);
                if(!SoundWorldModelCache.hasRemainingInstallSpace(dir.getUsableSpace(),missingBytes,copied))
                  throw new InsufficientModelStorage(missingBytes-copied);
                out.getFD().sync();
              }
              if(copied!=size)
                throw new java.io.IOException("MNN asset checksum mismatch");
              checkPreparation(cancelled);
              if(!temp.renameTo(dest))throw new java.io.IOException("Cannot install verified model file");
              missingBytes-=size;
            }finally {if(temp.exists())temp.delete();}
          }
          checkPreparation(cancelled);
          SoundWorldModelCache.pruneUnlisted(dir,names);
          checkPreparation(cancelled);
          for(String name:names){
            File file=new File(dir,name);
            if(!file.isFile()||java.nio.file.Files.isSymbolicLink(file.toPath()))
              throw new java.io.IOException("Verified model file missing");
            android.system.StructStat identity=android.system.Os.lstat(file.getAbsolutePath());
            preparedFileStamps.put(name,new long[]{file.length(),file.lastModified(),
              identity.st_dev,identity.st_ino,identity.st_ctime});
          }
          request.checkAudioSession();
          checkPreparation(cancelled);
          preparedModelDirectory=dir;
          JSObject result=new JSObject();
          result.put("modelDirectory",dir.getAbsolutePath());
          result.put("operationId",operationId);
          result.put("generationReady",false);
          response=result;
        }catch(InsufficientModelStorage e){failure=e.getMessage();}
        catch(OutOfMemoryError exhausted){
          // Settle the exact request after releasing MODEL_OWNER, even if
          // Java allocation failed before a native receipt could be created.
          preparedModelDirectory=null;
          preparedFileStamps.clear();
          failure="Недостаточно оперативной памяти для подготовки Fermata";
        }
        catch(Exception e){failure="Не удалось подготовить Fermata: "+stage;}
        finally{
          if(ownsModel)MODEL_OWNER.unlock();
          preparationCancellation.compareAndSet(request,null);
          lastFinishedPreparationId=operationId;
          // Both the cached and freshly extracted model receipts become
          // visible only after the native operation has released ownership.
          request.checkAudioSession();
          if(destroyed||cancelled.get())call.reject("Подготовка модели остановлена");
          else if(response!=null)call.resolve(response);
          else call.reject(failure!=null?failure:"Подготовка Fermata не завершилась");
        }
      });
    }catch(RejectedExecutionException e){
      preparationCancellation.compareAndSet(request,null);
      call.reject("Музыкальный движок занят");
    }
  }

  /** Cancel extraction/hash work without waiting behind the inspector queue. */
  @PluginMethod public void cancelPreparation(PluginCall call) {
    String operationId=call.getString("operationId");
    RenderRequest active=preparationCancellation.get();
    if(active!=null&&active.id.equals(operationId))active.cancelled.set(true);
    call.resolve();
  }

  private static String hexDigest(byte[] bytes) {
    StringBuilder result=new StringBuilder();
    for(byte b:bytes)result.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
    return result.toString();
  }
  private String hashFile(File file,java.util.concurrent.atomic.AtomicBoolean cancelled) throws Exception {
    MessageDigest hash=MessageDigest.getInstance("SHA-256");
    try(InputStream in=new FileInputStream(file)) {
      byte[] buffer=new byte[65536];
      int n;
      while((n=in.read(buffer))!=-1) {
        checkPreparation(cancelled);
        hash.update(buffer,0,n);
      }
    }
    return hexDigest(hash.digest());
  }

  /** Actual raw-ID MNN inference. No audio readiness claim. Only the
   * previously verified model in the private directory can be opened. */
  @PluginMethod public void generateIds(PluginCall call) {
    final JSONArray input=call.getArray("tokenIds");
    final Integer maximum=call.getInt("maxTokens");
    final Integer diversity=call.getInt("diversity",1);
    final Boolean maxPerformance=call.getBoolean("maxPerformance",false);
    final Integer timeoutMs=call.getInt("timeoutMs");
    final long generationStarted=android.os.SystemClock.elapsedRealtime();
    if(input==null||input.length()<1||input.length()>4095||
       maximum==null||maximum<1||maximum>4096-input.length()||
       diversity==null||diversity<0||diversity>2||timeoutMs==null||timeoutMs<1||timeoutMs>110000) {
      call.reject("Некорректный запрос MNN");return;
    }
    final String operationId=call.getString("operationId");
    if(operationId==null||!operationId.matches("[a-f0-9]{32}")){
      call.reject("Не подтверждена музыкальная операция");return;
    }
    final Integer audioSessionId=call.getInt("audioSessionId",0);
    if(audioSessionId==null||audioSessionId<0){
      call.reject("Некорректный аудиосеанс");return;
    }
    final RenderRequest request=new RenderRequest(operationId,audioSessionId);
    if(!request.audioSessionAvailable()){
      call.reject("Аудиосеанс завершён");return;
    }
    final java.util.concurrent.atomic.AtomicBoolean cancelled=request.cancelled;
    if(destroyed||!generationCancellation.compareAndSet(null,request)){
      call.reject("Музыкальная модель занята или остановлена");return;
    }
    request.checkAudioSession();
    try {
      inspector.execute(()->{
        boolean ownsModel=false;
        JSObject response=null;
        String failure=null;
        String failureCode=null;
        String stage="проверка подготовленной модели";
        final java.util.concurrent.atomic.AtomicReference<String> systemStopReason=new java.util.concurrent.atomic.AtomicReference<>();
        try {
          request.checkAudioSession();
          if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled model");
          ownsModel=MODEL_OWNER.tryLock();
          if(!ownsModel)throw new IllegalStateException("Previous model operation still owns the runtime");
          java.util.function.BooleanSupplier expired=()->android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs;
          SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
          File dir=preparedModelDirectory;
          if(dir==null||!preparedFilesUnchanged()){
            preparedModelDirectory=null;
            preparedFileStamps.clear();
            throw new IllegalStateException("Model must be verified again");
          }
          stage="проверка музыкального запроса";
          final int[] ids=new int[input.length()];
          String[] byId=cachedTokensById;
          if(byId==null||byId.length!=9507)throw new IllegalStateException("Original vocabulary unavailable");
          java.util.List<String> promptTokens=new java.util.ArrayList<>(ids.length);
          for(int i=0;i<ids.length;i++){
            request.checkAudioSession();
            if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled model");
            Object value=input.get(i);
            if(!(value instanceof Integer)||((Integer)value)<0||((Integer)value)>=9507)
              throw new IllegalArgumentException("Invalid token ID");
            ids[i]=(Integer)value;
            String token=byId[ids[i]];
            if(token==null)throw new IllegalArgumentException("Unknown original token ID");
            promptTokens.add(token);
          }
          // Independently validate direct ID callers, not just the encoder.
          SoundWorldFermataPromptPolicy.validatePrompt(promptTokens);
          final SoundWorldFermataPromptPolicy.GeneratedOutputGuard outputGuard=
              new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(promptTokens,byId);
          // Detect a header-only prompt using the verified original IDs.
          // The native early-exit rule must not constrain a continuation.
          JSONObject vocabulary=cachedVocabulary;
          if(vocabulary==null)throw new IllegalStateException("Original vocabulary unavailable");
          int planEndId=vocabulary.optInt("<PLAN_END>",-1);
          int barId=vocabulary.optInt("<BAR>",-1);
          if(planEndId<0||planEndId>=9507||barId<0||barId>=9507)
            throw new IllegalStateException("Original score boundary unavailable");
          int requiredFirstId=ids[ids.length-1]==planEndId?barId:-1;
          android.os.PowerManager power=(android.os.PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
          android.app.ActivityManager memory=(android.app.ActivityManager)getContext().getSystemService(Context.ACTIVITY_SERVICE);
          if(memory!=null){
            android.app.ActivityManager.MemoryInfo info=new android.app.ActivityManager.MemoryInfo();
            memory.getMemoryInfo(info);
            if(info.lowMemory){
              systemStopReason.compareAndSet(null,"Недостаточно оперативной памяти для Fermata");
              cancelled.set(true);
              throw new IllegalStateException("Not enough memory for MNN");
            }
          }
          // Prioritize cold first sound without changing low-battery/thermal safeguards.
          int threadLimit=Boolean.TRUE.equals(maxPerformance)||audioSessionId==0?4:2;
          int threads=Math.max(1,Math.min(threadLimit,
              Runtime.getRuntime().availableProcessors()-1));
          android.os.BatteryManager battery=(android.os.BatteryManager)getContext().getSystemService(Context.BATTERY_SERVICE);
          int charge=battery==null?-1:battery.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
          if(!Boolean.TRUE.equals(maxPerformance)&&charge>=0&&charge<=15)threads=1;
          if(power!=null&&power.getCurrentThermalStatus()>=4){
            systemStopReason.compareAndSet(null,"Fermata остановлена из-за перегрева устройства");
            cancelled.set(true);
            throw new IllegalStateException("Device thermal status critical");
          }
          if(power!=null&&(power.isPowerSaveMode()||power.getCurrentThermalStatus()>=3))threads=1;
          // Thermal protection applies throughout the same native invocation,
          // not only before loading the model. No cross-thread MNN access.
          final java.util.concurrent.atomic.AtomicBoolean inferenceObservationClosed=new java.util.concurrent.atomic.AtomicBoolean(false);
          android.os.PowerManager.OnThermalStatusChangedListener thermalListener=status->{
            if(!inferenceObservationClosed.get()&&status>=android.os.PowerManager.THERMAL_STATUS_CRITICAL&&!cancelled.get()){
              systemStopReason.compareAndSet(null,"Fermata остановлена из-за перегрева устройства");
              cancelled.set(true);
            }
          };
          boolean thermalRegistered=false;
          java.util.concurrent.ScheduledExecutorService memoryWatcher=null;
          int[] output;
          try {
            if(power!=null){
              power.addThermalStatusListener(Runnable::run,thermalListener);
              thermalRegistered=true;
              thermalListener.onThermalStatusChanged(power.getCurrentThermalStatus());
            }
            // Observe actual Android low-memory state throughout this request.
            if(memory!=null){
              memoryWatcher=java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r->{
                Thread t=new Thread(r,"SoundWorld-MNN-Memory");t.setDaemon(true);return t;
              });
              memoryWatcher.scheduleWithFixedDelay(()->{
                try{
                  android.app.ActivityManager.MemoryInfo info=new android.app.ActivityManager.MemoryInfo();
                  memory.getMemoryInfo(info);
                  if(!inferenceObservationClosed.get()&&info.lowMemory&&!cancelled.get()){
                    systemStopReason.compareAndSet(null,"Недостаточно оперативной памяти для Fermata");
                    cancelled.set(true);
                  }
                }catch(RuntimeException ignored){ /* no fabricated memory state */ }
              },0,1,TimeUnit.SECONDS);
            }
            request.checkAudioSession();
            if(cancelled.get())throw new IllegalStateException("Cancelled model");
            SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
            // Both libraries must still pass their own exact byte checks.
            // The optional serial synth task can start while this inspector
            // verifies/loads MNN, instead of waiting for that cold-start I/O.
            // Memory/thermal admission and the original owner already hold.
            warmSonivoxForFirstInference(request,generationStarted,timeoutMs);
            stage="загрузка библиотеки MNN";
            if(!mnnLibraryVerified){
              verifyNativeLibrary(getContext().getApplicationContext(),"libsoundworld_fermata_mnn.so","mnn-arm64",cancelled,expired);
              SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
              if(cancelled.get()||destroyed)throw new java.io.IOException("Cancelled model");
              System.loadLibrary("soundworld_fermata_mnn");
              mnnLibraryVerified=true;
            }
            request.checkAudioSession();
            SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
            if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled model");
            // Loading can consume a significant part of a cold Play budget.
            // Never pass the pre-load remaining time to the actual inference.
            long remaining=timeoutMs-(android.os.SystemClock.elapsedRealtime()-generationStarted);
            if(remaining<1)throw new SoundWorldNativeLibraryIntegrity.DeadlineExpired();
            stage="загрузка весов и генерация нот";
            output=generateMnnIdsGuarded(new File(dir,"config.json").getAbsolutePath(),ids,maximum,threads,diversity,requiredFirstId,(int)remaining,cancelled,outputGuard);
          }finally{
             inferenceObservationClosed.set(true);
            try{if(memoryWatcher!=null)memoryWatcher.shutdownNow();}
            catch(RuntimeException ignored){android.util.Log.w("SoundWorld","Music memory observer cleanup failed");}
            try{if(thermalRegistered)power.removeThermalStatusListener(thermalListener);}
            catch(RuntimeException ignored){android.util.Log.w("SoundWorld","Music thermal observer cleanup failed");}
            // The flag is also checked by JNI between decode batches.
          }
          request.checkAudioSession();
          if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled model");
          if(output==null||output.length<1||output.length>maximum)
            throw new IllegalStateException("No actual model output");
          stage="проверка результата модели";
          JSONArray resultIds=new JSONArray(),resultTokens=new JSONArray();
          for(int id:output){
            request.checkAudioSession();
            if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled model");
            if(id<0||id>=9507||byId[id]==null)throw new IllegalStateException("Invalid model output");
            resultIds.put(id);
            resultTokens.put(byId[id]);
          }
          JSObject result=new JSObject();
          result.put("tokenIds",resultIds);
          result.put("tokens",resultTokens);
          result.put("operationId",operationId);
          if(android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs)
            throw new SoundWorldNativeLibraryIntegrity.DeadlineExpired();
          response=result;
        }catch(SoundWorldNativeLibraryIntegrity.DeadlineExpired e){failure="Истекло время музыкальной генерации";}
        catch(OutOfMemoryError exhausted){
          // The worker has returned from the failed allocation. Keep the
          // normal finally/owner release and do not retry as a bad candidate.
          failure="Недостаточно оперативной памяти для генерации Fermata";
        }
        catch(SoundWorldFermataPromptPolicy.GeneratedCandidateRejected e){
          if(android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs)failure="Истекло время музыкальной генерации";
          else{failure="Fermata создала недопустимую последовательность нот";failureCode="FERMATA_CANDIDATE_REJECTED";}
        }
        catch(Exception | LinkageError e){
          // Only fixed, non-sensitive messages from the actual local JNI
          // implementation are exposed. Never disclose paths or raw exceptions.
          String detail=e.getMessage();
          if(cancelled.get())failure="Музыкальная генерация остановлена";
          else if("MNN invocation exceeded total deadline".equals(detail)||
                  android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs)
            failure="Истекло время музыкальной генерации";
          else if("Cannot load actual weights".equals(detail))failure="MNN: не удалось загрузить веса музыкальной модели";
          else if("MNN generation failed".equals(detail))failure="MNN: вычисление музыкальных нот завершилось ошибкой";
          else failure="MNN: "+stage+" — ошибка";
        }
        finally{
          if(ownsModel)MODEL_OWNER.unlock();
          generationCancellation.compareAndSet(request,null);
          lastFinishedGenerationId=operationId;
        }
        // A legitimate immediate retry must not see the old operation busy.
        request.checkAudioSession();
        if(destroyed||!request.audioSessionAvailable())call.reject("Музыкальная генерация остановлена");
        else if(cancelled.get())call.reject(systemStopReason.get()!=null?systemStopReason.get():"Музыкальная генерация остановлена");
        else if(response!=null)call.resolve(response);
        else if(failureCode!=null)call.reject(failure,failureCode);
        else call.reject(failure==null?"MNN: локальные вычисления недоступны":failure);
      });
    }catch(RejectedExecutionException e){
      generationCancellation.compareAndSet(request,null);
      call.reject("Музыкальный движок занят");
    }
  }

  /** Signal without queuing behind the active MNN invocation. */
  @PluginMethod public void cancelGeneration(PluginCall call) {
    String operationId=call.getString("operationId");
    RenderRequest active=generationCancellation.get();
    if(active!=null&&active.id.equals(operationId))active.cancelled.set(true);
    call.resolve();
  }

  /** A cancellation receipt alone is not evidence that model work ended.
   * Run behind actual inspector work and attest only an observed exact ID. */
  @PluginMethod public void confirmModelOperationReleased(PluginCall call) {
    final String id=call.getString("operationId"),kind=call.getString("kind");
    if(id==null||!id.matches("[a-f0-9]{32}")||
       !("prepare".equals(kind)||"generate".equals(kind))){
      call.reject("Не подтверждена музыкальная операция");return;
    }
    try{
      inspector.execute(()->{
        try{
          boolean preparation="prepare".equals(kind);
          RenderRequest active=preparation?preparationCancellation.get():generationCancellation.get();
          String finished=preparation?lastFinishedPreparationId:lastFinishedGenerationId;
          if(destroyed||!id.equals(finished)||(active!=null&&id.equals(active.id))){
            call.reject("Не подтверждено завершение музыкальной операции");return;
          }
          JSObject receipt=new JSObject();
          receipt.put("releasedOperationId",id);receipt.put("kind",kind);
          call.resolve(receipt);
        }catch(OutOfMemoryError exhausted){call.reject("Недостаточно памяти для проверки музыкальной операции");}
        catch(Exception error){call.reject("Не удалось подтвердить завершение музыкальной операции");}
      });
    }catch(RejectedExecutionException error){call.reject("Музыкальный движок занят");}
  }

  // Only the serial synth worker may verify/load this library or publish its flag.
  // This is library preparation, not audio, MIDI generation or playback.
  private void ensureSonivoxLibrary(Context context,java.util.concurrent.atomic.AtomicBoolean cancelled,
      java.util.function.BooleanSupplier expired) throws Exception{
    SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
    if(destroyed)throw new java.io.IOException("Cancelled synthesis");
    if(!synthLibraryVerified){
      verifyNativeLibrary(context,"libsoundworld_sonivox.so","synth-arm64",cancelled,expired);
      SoundWorldNativeLibraryIntegrity.check(cancelled,expired);
      if(destroyed)throw new java.io.IOException("Cancelled synthesis");
      System.loadLibrary("soundworld_sonivox");
      synthLibraryVerified=true;
    }
  }

  // Cold Play already owns a verified actual inference. Overlap the small
  // read-only synth preparation with MNN, without starting an audio service.
  // The optional task expires with that exact native generation owner.
  private void warmSonivoxForFirstInference(RenderRequest request,long generationStarted,int timeoutMs){
    if(request.audioSessionId!=0||destroyed||request.cancelled.get())return;
    final Context context=getContext().getApplicationContext();
    try{
      synthWorker.execute(()->{
        java.util.function.BooleanSupplier expired=()->destroyed||
            generationCancellation.get()!=request||
            android.os.SystemClock.elapsedRealtime()-generationStarted>=timeoutMs;
        try{
          ensureSonivoxLibrary(context,request.cancelled,expired);
        }catch(Exception | LinkageError ignored){
          // Actual render retries the same mandatory byte-verification gate.
          // No success receipt or playback claim comes from this optional work.
        }
      });
    }catch(RejectedExecutionException ignored){/* actual render owns its own admission */}
  }

  /** Render the authentic MIDI bytes supplied by the score adapter, only
   * through a bundled, reviewed native synthesizer. No microphone samples. */
  @PluginMethod public void renderMidi(PluginCall call) {
    final String encoded=call.getString("midi");
    final Integer frames=call.getInt("frames");
    final String operationId=call.getString("operationId");
    if(operationId==null||!operationId.matches("[a-f0-9]{32}")||
       encoded==null||encoded.length()>1_500_000||frames==null||
       frames<60*48000||frames>120*48000){
      call.reject("Некорректная партитура MIDI");return;
    }
    final Context context=getContext().getApplicationContext();
    final Integer audioSessionId=call.getInt("audioSessionId",0);
    if(audioSessionId==null||audioSessionId<0){
      call.reject("Некорректный аудиосеанс");return;
    }
    final RenderRequest request=new RenderRequest(operationId,audioSessionId);
    if(!request.audioSessionAvailable()){
      call.reject("Аудиосеанс завершён");return;
    }
    final java.util.concurrent.atomic.AtomicBoolean cancelled=request.cancelled;
    if(destroyed||!renderCancellation.compareAndSet(null,request)){
      call.reject("Синтезатор занят");return;
    }
    request.checkAudioSession();
    try {
      synthWorker.execute(()->{
        File midi=null,output=null;
        boolean ownsRender=false;
        JSObject response=null;
        String failure=null;
        String stage="проверка синтезатора";
        final java.util.concurrent.atomic.AtomicReference<String> resourceFailure=new java.util.concurrent.atomic.AtomicReference<>();
        try {
          request.checkAudioSession();
          if(destroyed||cancelled.get())throw new IllegalStateException("Cancelled renderer");
          // Keep ownership through render, PCM reads and confirmed deletion.
          // A new Activity must not sweep files still used by its predecessor.
          if(SYNTH_OWNER.get()!=this&&!SYNTH_OWNER.compareAndSet(null,this))
            throw new IllegalStateException("Previous synthesizer still owns PCM");
          if(renderOwnerId!=null)throw new IllegalStateException("Previous score has not been released");
          renderOwnerId=operationId;
          ownsRender=true;
          if(!inspectPackage(context,cancelled).optBoolean("packageComplete")||
             !nativeLibraryPresent(context,"libsoundworld_sonivox.so"))
            throw new IllegalStateException("Reviewed synthesizer missing");
          if(!clearRenderedFile())throw new java.io.IOException("Previous temporary audio could not be deleted");
          File dir=new File(context.getNoBackupFilesDir(),"fermata-audio");
          if(java.nio.file.Files.isSymbolicLink(dir.toPath())||
             (!dir.isDirectory()&&!dir.mkdirs()))throw new java.io.IOException("Cannot create audio directory");
          // Also retry startup cleanup if an older plugin still owned a file.
          SoundWorldModelCache.pruneAbandonedAudio(dir);
          stage="проверка и сохранение MIDI";
          byte[] bytes=android.util.Base64.decode(encoded,android.util.Base64.NO_WRAP);
          try{
            if(bytes.length<22||bytes.length>1_000_000||bytes[0]!=77||bytes[1]!=84||
               bytes[2]!=104||bytes[3]!=100)
              throw new IllegalArgumentException("Invalid MIDI file");
            SoundWorldSynthMidiPolicy.validate(bytes,frames);
            if(!SoundWorldModelCache.hasRenderSpace(dir.getUsableSpace(),frames,bytes.length))
              throw new java.io.IOException("Insufficient audio storage");
            midi=File.createTempFile("score-",".mid",dir);
            output=File.createTempFile("render-",".pcm",dir);
            try(FileOutputStream stream=new FileOutputStream(midi)){stream.write(bytes);}
          }finally{java.util.Arrays.fill(bytes,(byte)0);}
          stage="загрузка библиотеки синтезатора";
          ensureSonivoxLibrary(context,cancelled,()->false);
          android.os.PowerManager power=(android.os.PowerManager)context.getSystemService(Context.POWER_SERVICE);
          final java.util.concurrent.atomic.AtomicBoolean renderObservationClosed=new java.util.concurrent.atomic.AtomicBoolean(false);
          android.os.PowerManager.OnThermalStatusChangedListener renderThermal=status->{
            if(!renderObservationClosed.get()&&status>=android.os.PowerManager.THERMAL_STATUS_CRITICAL&&!cancelled.get()){
              resourceFailure.compareAndSet(null,"Синтез музыки остановлен из-за перегрева устройства");
              cancelled.set(true);
            }
          };
          android.app.ActivityManager renderMemory=(android.app.ActivityManager)context.getSystemService(Context.ACTIVITY_SERVICE);
          boolean thermalRegistered=false;
          java.util.concurrent.ScheduledExecutorService renderMemoryWatcher=null;
          long actual;
          try{
            // The PCM renderer is native too. Use Android's actual memory
            // pressure signal instead of waiting for the OS to kill the app.
            if(renderMemory!=null){
              android.app.ActivityManager.MemoryInfo initialMemory=new android.app.ActivityManager.MemoryInfo();
              renderMemory.getMemoryInfo(initialMemory);
              if(initialMemory.lowMemory){
                resourceFailure.compareAndSet(null,"Недостаточно оперативной памяти для синтеза музыки");
                cancelled.set(true);
                throw new java.io.IOException("Insufficient memory for synthesis");
              }
              renderMemoryWatcher=java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r->{
                Thread thread=new Thread(r,"SoundWorld-Sonivox-Memory");thread.setDaemon(true);return thread;
              });
              renderMemoryWatcher.scheduleWithFixedDelay(()->{
                try{
                  android.app.ActivityManager.MemoryInfo info=new android.app.ActivityManager.MemoryInfo();
                  renderMemory.getMemoryInfo(info);
                  if(!renderObservationClosed.get()&&info.lowMemory&&!cancelled.get()){
                    resourceFailure.compareAndSet(null,"Недостаточно оперативной памяти для синтеза музыки");
                    cancelled.set(true);
                  }
                }catch(RuntimeException ignored){ /* do not invent memory pressure */ }
              },0,1,TimeUnit.SECONDS);
            }
            if(power!=null){
              power.addThermalStatusListener(Runnable::run,renderThermal);
              thermalRegistered=true;
              renderThermal.onThermalStatusChanged(power.getCurrentThermalStatus());
            }
            if(cancelled.get()||destroyed)throw new java.io.IOException("Cancelled synthesis");
            request.checkAudioSession();
            if(cancelled.get())throw new java.io.IOException("Cancelled synthesis");
            // MIDI is already on disk; do not double-count it. Recheck
            // the remaining PCM reservation immediately before native work.
            if(!SoundWorldModelCache.hasPcmRenderSpace(dir.getUsableSpace(),frames))
              throw new java.io.IOException("Insufficient audio storage before synthesis");
            stage="преобразование MIDI в звук";
            actual=renderSonivoxFile(midi.getAbsolutePath(),output.getAbsolutePath(),frames,cancelled);
          }finally{
             renderObservationClosed.set(true);
            try{if(renderMemoryWatcher!=null)renderMemoryWatcher.shutdownNow();}
            catch(RuntimeException ignored){android.util.Log.w("SoundWorld","Music memory observer cleanup failed");}
            try{if(thermalRegistered)power.removeThermalStatusListener(renderThermal);}
            catch(RuntimeException ignored){android.util.Log.w("SoundWorld","Music thermal observer cleanup failed");}
          }
          request.checkAudioSession();
          if(cancelled.get()||destroyed)throw new java.io.IOException("Cancelled synthesis");
          stage="проверка готового звука";
          if(actual!=frames||output.length()!=frames*4L)
            throw new java.io.IOException("Incomplete real PCM");
          if(!midi.delete()&&midi.exists())throw new java.io.IOException("Temporary MIDI could not be deleted");
          midi=null;
          String completedId=java.util.UUID.randomUUID().toString();
          // Cold Play needs the first genuine quarter-second immediately.
          // Read only from the fully validated PCM file, before publishing
          // its owner. No extra audio service, queue or partial render.
          JSObject firstPacket=null;
          if(audioSessionId==0){
            final int firstFrames=12000;
            byte[] data=new byte[firstFrames*4];
            try{
              try(java.io.RandomAccessFile stream=new java.io.RandomAccessFile(output,"r")){
                stream.readFully(data);
              }
              request.checkAudioSession();
              if(cancelled.get()||destroyed)throw new java.io.IOException("Expired first PCM");
              firstPacket=new JSObject();
              firstPacket.put("pcm",android.util.Base64.encodeToString(data,android.util.Base64.NO_WRAP));
              firstPacket.put("renderId",completedId);
              firstPacket.put("fromFrame",0);
              firstPacket.put("frameCount",firstFrames);
            }finally{java.util.Arrays.fill(data,(byte)0);}
          }
          request.checkAudioSession();
          if(cancelled.get()||destroyed)throw new java.io.IOException("Expired render");
          renderedPcm=output;renderedFrames=actual;renderedId=completedId;output=null;
          renderedRequest=request;
          request.checkAudioSession();
          if(cancelled.get()||destroyed)throw new java.io.IOException("Expired render");
          JSObject result=new JSObject();result.put("frames",actual);result.put("renderId",completedId);
          result.put("operationId",operationId);
          if(firstPacket!=null)result.put("firstPacket",firstPacket);
          response=result;
        }catch(OutOfMemoryError exhausted){
          // Revoke this render so the existing finally removes any partially
          // published PCM and releases only this operation's synth owner.
          cancelled.set(true);
          failure="Недостаточно оперативной памяти для синтеза музыки";
        }catch(Exception | LinkageError e){
          String reason=resourceFailure.get(),detail=e.getMessage();
          if(reason!=null)failure=reason;
          else if(cancelled.get()||destroyed)failure="Синтез музыки остановлен";
          else if("Insufficient audio storage".equals(detail)||"Insufficient audio storage before synthesis".equals(detail))
            failure="Недостаточно свободного места для создания музыки";
          else if("Incomplete real PCM".equals(detail))failure="Синтезатор не создал полный звук композиции";
          else failure="Локальный синтез MIDI: "+stage+" — ошибка";
          // A failure after publishing the file must revoke this exact
          // render, not leave a completed but undeliverable score owned.
          if(ownsRender)cancelled.set(true);
        }
        finally{
          if(midi!=null)midi.delete();
          if(output!=null)output.delete();
          if(ownsRender&&SYNTH_OWNER.get()==this){
            if(destroyed||cancelled.get())clearRenderedFile();
            if(renderedPcm==null){
              renderOwnerId=null;
              SYNTH_OWNER.compareAndSet(this,null);
            }
          }
          renderCancellation.compareAndSet(request,null);
          discardStoppedRenderedScore();
          lastFinishedRenderOperationId=operationId;
        }
        // Publish only after the serial worker has released the in-flight
        // reservation. Never return a successful receipt for a revoked score.
        request.checkAudioSession();
        if(failure!=null)call.reject(failure);
        else if(destroyed||cancelled.get()||renderedRequest!=request)call.reject("Синтез музыки остановлен");
        else if(response!=null)call.resolve(response);
        else call.reject("Синтез музыки не завершился");
      });
    }catch(RejectedExecutionException e){
      renderCancellation.compareAndSet(request,null);
      call.reject("Музыкальный движок занят");
    }
  }

  /** Signal the active or already completed render without waiting behind its serial worker. */
  @PluginMethod public void cancelMidiRender(PluginCall call) {
    String operationId=call.getString("operationId");
    RenderRequest active=renderCancellation.get();
    if(active!=null&&active.id.equals(operationId))active.cancelled.set(true);
    RenderRequest completed=renderedRequest;
    if(completed!=null&&completed.id.equals(operationId)){
      completed.cancelled.set(true);
      scheduleRenderedCleanup();
    }
    call.resolve();
  }

  // The first genuine chunk is rendered before Android foreground audio
  // opens. Bind that exact score before submitting the first chunk.
  @PluginMethod public void bindMidiPcm(PluginCall call) {
    final String id=call.getString("renderId");
    final Integer session=call.getInt("audioSessionId");
    final Integer start=call.getInt("startRequestId");
    if(id==null||!id.matches("[a-f0-9-]{36}")||session==null||session<=0||start==null||start<=0){
      call.reject("Некорректный аудиосеанс");return;
    }
    try{
      synthWorker.execute(()->{
        try{
          RenderRequest request=renderedRequest;
          if(destroyed||SYNTH_OWNER.get()!=this||request==null||renderedPcm==null||
             !id.equals(renderedId)||request.cancelled.get()||
             (request.audioSessionId!=0&&request.audioSessionId!=session))
            throw new java.io.IOException("Expired score");
          // The initial PCM binding must identify the same actual START,
          // not merely a numeric session. Never attach to an unknown owner.
          SoundWorldPlaybackService service=SoundWorldPlaybackService.current();
          if(service==null||service.sessionId()!=session||service.startRequestId()!=start||
             !service.readyForPcm())throw new java.io.IOException("Expired start");
          request.audioSessionId=session;
          request.checkAudioSession();
          if(request.cancelled.get()||SoundWorldPlaybackService.current()!=service||
             service.startRequestId()!=start||!service.readyForPcm()){
            request.cancelled.set(true);
            throw new java.io.IOException("Expired session");
          }
          JSObject receipt=new JSObject();
          receipt.put("bound",true);receipt.put("renderId",id);
          receipt.put("audioSessionId",session);receipt.put("startRequestId",start);
          call.resolve(receipt);
        }catch(OutOfMemoryError exhausted){
          RenderRequest request=renderedRequest;
          if(request!=null&&id.equals(renderedId)&&SYNTH_OWNER.get()==this)request.cancelled.set(true);
          call.reject("Недостаточно оперативной памяти для подключения звука");
        }catch(Exception e){call.reject("Аудиосеанс завершён");}
        finally{discardStoppedRenderedScore();}
      });
    }catch(RejectedExecutionException e){call.reject("Музыкальный движок занят");}
  }

  @PluginMethod public void readMidiPcm(PluginCall call) {
    final Integer from=call.getInt("fromFrame"),count=call.getInt("frameCount");
    final String requestId=call.getString("renderId");
    if(requestId==null||!requestId.matches("[a-f0-9-]{36}")||
       from==null||count==null||from<0||count<1||count>12000){
      call.reject("Некорректная порция PCM");return;
    }
    try {
      synthWorker.execute(()->{
        try {
          RenderRequest request=renderedRequest;
          if(destroyed||SYNTH_OWNER.get()!=this||renderedPcm==null||request==null||
             !requestId.equals(renderedId)||(long)from+count>renderedFrames)
            throw new java.io.IOException("No rendered audio");
          request.checkAudioSession();
          if(request.cancelled.get())throw new java.io.IOException("Expired session");
          byte[] data=new byte[count*4];
          try{
            try(java.io.RandomAccessFile stream=new java.io.RandomAccessFile(renderedPcm,"r")){
              stream.seek(from*4L);stream.readFully(data);
            }
            request.checkAudioSession();
            if(destroyed||request.cancelled.get()||!requestId.equals(renderedId))
              throw new java.io.IOException("Expired render");
            JSObject result=new JSObject();
            result.put("pcm",android.util.Base64.encodeToString(data,android.util.Base64.NO_WRAP));
            result.put("renderId",requestId);
            result.put("fromFrame",from);
            result.put("frameCount",count);
            call.resolve(result);
          }finally{java.util.Arrays.fill(data,(byte)0);}
        }catch(OutOfMemoryError exhausted){
          RenderRequest request=renderedRequest;
          if(request!=null&&requestId.equals(renderedId)&&SYNTH_OWNER.get()==this)request.cancelled.set(true);
          call.reject("Недостаточно оперативной памяти для передачи звука");
        }catch(Exception e){call.reject("Не удалось прочитать реальные PCM");}
        finally{
          if(destroyed&&SYNTH_OWNER.get()==this&&clearRenderedFile())
            SYNTH_OWNER.compareAndSet(this,null);
          discardStoppedRenderedScore();
        }
      });
    }catch(RejectedExecutionException e){call.reject("Музыкальный движок занят");}
  }

  @PluginMethod public void releaseMidiPcm(PluginCall call) {
    final String operationId=call.getString("operationId");
    if(operationId==null||!operationId.matches("[a-f0-9]{32}")){
      call.reject("Не подтверждён сеанс синтеза");return;
    }
    try {
      synthWorker.execute(()->{
        try{
          // A missing JS callback is not proof of completion. An exact
          // observed operation on this serial worker is; unknown IDs still
          // get the ordinary idempotent reply, never completion evidence.
          boolean observed=operationId.equals(lastFinishedRenderOperationId);
          if(SYNTH_OWNER.get()==this&&operationId.equals(renderOwnerId)){
            if(!clearRenderedFile()){
              call.reject("Не удалось удалить временный PCM");return;
            }
            renderOwnerId=null;
            SYNTH_OWNER.compareAndSet(this,null);
            observed=true;
          }
          RenderRequest active=renderCancellation.get();
          if(observed&&(active==null||!operationId.equals(active.id))){
            JSObject receipt=new JSObject();
            receipt.put("releasedOperationId",operationId);
            call.resolve(receipt);
          }else call.resolve();
        }catch(OutOfMemoryError exhausted){
          // Keep the exact owner on failed deletion so release can be retried.
          call.reject("Недостаточно оперативной памяти для освобождения синтезатора");
        }catch(RuntimeException error){call.reject("Не удалось удалить временный PCM");}
        finally{discardStoppedRenderedScore();}
      });
    }catch(RejectedExecutionException e){call.reject("Музыкальный движок занят");}
  }

  @PluginMethod public void inspect(PluginCall call) {
    final Context context=getContext().getApplicationContext();
    try {
      packageWorker.execute(() -> {
        try {
          if(destroyed)throw new IllegalStateException("Destroyed package");
          JSObject status=inspectPackage(context);
          // Optional warm-cache evidence only. Never block inspection on an
          // active model operation; prepareModel still rechecks every stamp.
          boolean warm=false;
          boolean cold=false;
          if(status.optBoolean("packageComplete",false)&&MODEL_OWNER.tryLock()){
            try{
              if(!destroyed){
                warm=preparedFilesUnchanged();
                cold=!warm;
              }
            }finally{MODEL_OWNER.unlock();}
          }
          status.put("preparedCacheWarm",warm);
          // A busy owner or unknown state is not positive cold-cache evidence.
          status.put("preparedCacheCold",cold);
          call.resolve(status);
        }
        catch(OutOfMemoryError exhausted){call.reject("Недостаточно оперативной памяти для проверки Fermata");}
        catch(Exception ignored){call.reject("Не удалось проверить пакет Fermata");}
      });
    }catch(RejectedExecutionException ignored) {
      call.reject("Проверка модели занята");
    }
  }

  private static void cancelForStoppedAudio(RenderRequest request,int sessionId){
    if(request!=null&&sessionId>0&&request.audioSessionId==sessionId)
      request.cancelled.set(true);
  }
  private final SoundWorldPlaybackService.StopObserver audioStopped=sessionId->{
    cancelForStoppedAudio(preparationCancellation.get(),sessionId);
    cancelForStoppedAudio(generationCancellation.get(),sessionId);
    cancelForStoppedAudio(renderCancellation.get(),sessionId);
    RenderRequest completed=renderedRequest;
    if(completed!=null&&sessionId>0&&completed.audioSessionId==sessionId){
      completed.cancelled.set(true);
      scheduleRenderedCleanup();
    }
  };
  private void scheduleRenderedCleanup(){
    try{synthWorker.execute(this::discardStoppedRenderedScore);}
    catch(RejectedExecutionException ignored){
      // Full queue: accepted tasks also check expiry in finally.
      // Shutdown clears its remaining file in terminated().
    }
  }
  @Override public void load(){
    SoundWorldPlaybackService.addNativeStopObserver(audioStopped);
    final Context context=getContext().getApplicationContext();
    // Clean abandoned private intermediates even when the user never
    // starts another composition. Never sweep an older live plugin's PCM.
    try{
      synthWorker.execute(()->{
        if(destroyed||!SYNTH_OWNER.compareAndSet(null,this))return;
        try{SoundWorldModelCache.pruneAbandonedAudio(new File(context.getNoBackupFilesDir(),"fermata-audio"));}
        catch(java.io.IOException|SecurityException ignored){
          // A subsequent render must retry and fail closed on cleanup error.
        }finally{SYNTH_OWNER.compareAndSet(this,null);}
      });
    }catch(RejectedExecutionException ignored){}
  }

  @Override protected void handleOnDestroy() {
    SoundWorldPlaybackService.removeNativeStopObserver(audioStopped);
    // Let the serial worker finish its in-flight native operation and
    // remove the temporary PCM afterwards; never delete a file mid-read.
    destroyed=true;
    RenderRequest preparation=preparationCancellation.get();
    if(preparation!=null)preparation.cancelled.set(true);
    RenderRequest generation=generationCancellation.get();
    if(generation!=null)generation.cancelled.set(true);
    RenderRequest active=renderCancellation.get();
    if(active!=null)active.cancelled.set(true);
    // terminated() runs after every accepted render/read, even if the
    // bounded queue was full when Activity destruction began.
    synthWorker.shutdown();
    inspector.shutdown();
    packageWorker.shutdownNow();
    super.handleOnDestroy();
  }
}
