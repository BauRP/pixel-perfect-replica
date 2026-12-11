package kz.soundworld.ar;

import java.util.ArrayList;
import java.util.List;

public final class SoundWorldFermataPromptPolicyTest {
  private static List<String> header(String... plan){
    List<String> tokens=new ArrayList<>(List.of("<BOS>","<GENRE_popular>","<ENSEMBLE_band>","<TEMPO_130>","<KEY_0:minor>","<METER_4/4>","<PLAN>"));
    tokens.addAll(List.of(plan));tokens.add("<PLAN_END>");return tokens;
  }
  private static void reject(List<String> tokens){
    try{SoundWorldFermataPromptPolicy.validatePrompt(tokens);}catch(IllegalArgumentException expected){return;}
    throw new AssertionError("Invalid prompt accepted: "+tokens);
  }
  private static void rejectBatch(SoundWorldFermataPromptPolicy.GeneratedOutputGuard guard,int[] ids){
    try{guard.accept(ids);}catch(IllegalArgumentException expected){return;}
    throw new AssertionError("Invalid generated batch accepted");
  }
  public static void main(String[] args){
    SoundWorldFermataPromptPolicy.validatePrompt(header("<TRACK_30>","<TRACK_29>","<DRUM_TRACK>"));
    SoundWorldFermataPromptPolicy.validatePrompt(header("<DRUM_TRACK>"));
    List<String> continued=header("<TRACK_0>");continued.addAll(List.of("<BAR>","<TRK_0>","<BEAT_0>"));
    SoundWorldFermataPromptPolicy.validatePrompt(continued);
    reject(header());reject(header("<TRACK_52>"));reject(header("<TRACK_55>"));reject(header("<TRACK_128>"));
    reject(header("<TRACK_0>","<TRACK_0>"));reject(header("<DRUM_TRACK>","<TRACK_0>"));reject(header("<DRUM_TRACK>","<DRUM_TRACK>"));
    List<String> choir=header("<TRACK_0>");choir.set(2,"<ENSEMBLE_choir>");reject(choir);
    List<String> badTempo=header("<TRACK_0>");badTempo.set(3,"<TEMPO_0>");reject(badTempo);
    List<String> wrongOrder=header("<TRACK_0>");wrongOrder.set(6,"<BAR>");reject(wrongOrder);
    List<String> secondHeader=header("<TRACK_0>");secondHeader.addAll(header("<TRACK_0>"));reject(secondHeader);
    List<String> noBar=header("<TRACK_0>");noBar.add("<PITCH_60>");reject(noBar);
    List<String> ended=header("<TRACK_0>");ended.addAll(List.of("<BAR>","<EOS>"));reject(ended);
    List<String> full=List.of("<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_23>","<PITCH_60>","<DURATION_72>","<VELOCITY_9>");
    for(int i=1;i<=full.size();i++){
      List<String> partial=header("<TRACK_0>");partial.addAll(full.subList(0,i));
      SoundWorldFermataPromptPolicy.validatePrompt(partial);
    }
    for(List<String> suffix:List.of(
      List.of("<BAR>","<TRK_1>"),
      List.of("<BAR>","<TRK_0>","<TRK_0>"),
      List.of("<BAR>","<TRK_0>","<BEAT_4>"),
      List.of("<BAR>","<TRK_0>","<BEAT_0>","<PITCH_60>"),
      List.of("<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<DRUM_NOTE_37>"),
      List.of("<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_0>"),
      List.of("<BAR>","<TRK_0>","<BEAT_0>","<BAR>"),
      List.of("<BAR>","<METER_3/4>","<METER_4/4>"),
      List.of("<BAR>","<METER_3/4>","<BAR>","<TRK_0>","<BEAT_3>"),
      List.of("<BAR>","<TRK_0>","<BEAT_1>","<SUBPOS_0>","<PITCH_60>","<DURATION_1>","<VELOCITY_9>","<BEAT_0>","<SUBPOS_0>")
    )){
      List<String> invalid=header("<TRACK_0>");invalid.addAll(suffix);reject(invalid);
    }
    List<String> drums=header("<TRACK_0>","<DRUM_TRACK>");
    drums.addAll(List.of("<BAR>","<METER_6/8>","<TRK_1>","<BEAT_2>","<SUBPOS_23>","<DRUM_NOTE_37>","<DURATION_1>","<VELOCITY_15>"));
    SoundWorldFermataPromptPolicy.validatePrompt(drums);
    List<String> tooMany=header(java.util.stream.IntStream.range(0,16).mapToObj(p->"<TRACK_"+p+">").toArray(String[]::new));reject(tooMany);
    List<String> unsupported=header("<TRACK_0>");unsupported.set(5,"<METER_5/4>");reject(unsupported);
    // Synthetic grammar controls only, not real model samples or music.
    String[] vocab=new String[9507];
    String[] known={"<BAR>","<TRK_0>","<BEAT_0>","<SUBPOS_0>","<PITCH_60>","<DURATION_24>","<VELOCITY_9>","<EOS>","<TRK_1>","<METER_6/8>"};
    System.arraycopy(known,0,vocab,0,known.length);
    var guard=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    guard.accept(new int[]{0,1,2});guard.accept(new int[]{3,4,5,6});guard.accept(new int[]{7});
    rejectBatch(guard,new int[]{0});
    var incomplete=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    incomplete.accept(new int[]{0,1,2});rejectBatch(incomplete,new int[]{7});
    rejectBatch(incomplete,new int[]{3,4,5,6});
    var continuation=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(continued,vocab);
    continuation.accept(new int[]{3,4,5,6,7});
    var badTrack=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    try{badTrack.accept(new int[]{0,8});throw new AssertionError("Invalid generated track accepted");}
    catch(SoundWorldFermataPromptPolicy.GeneratedCandidateRejected expected){}
    rejectBatch(badTrack,new int[]{1});
    var badId=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    try{badId.accept(new int[]{0,9507});throw new AssertionError("Invalid ID accepted");}
    catch(SoundWorldFermataPromptPolicy.GeneratedCandidateRejected wrong){throw new AssertionError("Corrupt ID must not be retryable",wrong);}
    catch(IllegalArgumentException expected){}
    var unknown=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    rejectBatch(unknown,new int[]{0,42});
    var meterGuard=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    meterGuard.accept(new int[]{0,9,1,2,3,4,5,6,7});
    var missingBarGuard=new SoundWorldFermataPromptPolicy.GeneratedOutputGuard(header("<TRACK_0>"),vocab);
    rejectBatch(missingBarGuard,new int[]{7});
    System.out.println("Fermata prompt policy: strict continuation and generated batch cases passed");
  }
}
