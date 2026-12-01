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
    System.out.println("Fermata prompt policy: 16 cases passed");
  }
}
