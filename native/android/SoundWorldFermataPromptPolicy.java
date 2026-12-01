package kz.soundworld.ar;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Checks only the documented conditioning grammar and existing prefix grammar.
 * Does not decode notes, infer track mappings or authorize music playback. */
public final class SoundWorldFermataPromptPolicy {
  private SoundWorldFermataPromptPolicy() {}
  private static final Pattern GENRE=Pattern.compile("<GENRE_(classical|popular|jazz|folk|electronic|soundtrack|world|religious|unknown)>");
  private static final Pattern ENSEMBLE=Pattern.compile("<ENSEMBLE_(solo|duo|band|chamber|orchestral|other)>");
  private static final Pattern KEY=Pattern.compile("<KEY_(-[1-7]|[0-7]):(major|minor|dorian|phrygian|lydian|mixolydian|none)>");
  private static final Pattern METER=Pattern.compile("<METER_([1-9]|[12][0-9]|3[012])/(2|4|8|16)>");
  private static final Pattern PREFIX=Pattern.compile("<(?:BAR|TRK_[0-9]+|BEAT_[0-9]+|SUBPOS_[0-9]+|PITCH_[0-9]+|DRUM_NOTE_(?:[0-9]+|B4)|DURATION_[0-9]+|VELOCITY_[0-9]+|TEMPO_[0-9]+|KEY_-?[0-9]+:[a-z]+|METER_[0-9]+/[0-9]+|TRACK_[0-9]+|DRUM_TRACK)>");
  private static int number(String token,String prefix,int min,int max){
    if(token==null||!token.startsWith(prefix)||!token.endsWith(">"))throw new IllegalArgumentException("Invalid Fermata numeric token");
    String raw=token.substring(prefix.length(),token.length()-1);
    if(!raw.matches("0|[1-9][0-9]{0,2}"))throw new IllegalArgumentException("Invalid Fermata numeric token");
    int value=Integer.parseInt(raw);
    if(value<min||value>max)throw new IllegalArgumentException("Invalid Fermata numeric token");
    return value;
  }
  public static void validateHeader(List<String> tokens){
    if(tokens==null||tokens.size()<9||tokens.size()>25||
       !"<BOS>".equals(tokens.get(0))||!GENRE.matcher(tokens.get(1)).matches()||
       !ENSEMBLE.matcher(tokens.get(2)).matches()||!KEY.matcher(tokens.get(4)).matches()||
       !METER.matcher(tokens.get(5)).matches()||!"<PLAN>".equals(tokens.get(6))||
       !"<PLAN_END>".equals(tokens.get(tokens.size()-1)))throw new IllegalArgumentException("Invalid Fermata header");
    number(tokens.get(3),"<TEMPO_",5,999);
    Set<Integer> programs=new HashSet<>();
    boolean drums=false;
    for(int i=7;i<tokens.size()-1;i++){
      String token=tokens.get(i);
      if("<DRUM_TRACK>".equals(token)){
        if(drums||i!=tokens.size()-2)throw new IllegalArgumentException("Invalid Fermata drum plan");
        drums=true;
      }else{
        int program=number(token,"<TRACK_",0,127);
        if(program>=52&&program<=55||!programs.add(program)||programs.size()>16)
          throw new IllegalArgumentException("Invalid or vocal Fermata track");
      }
    }
    if(programs.isEmpty()&&!drums)throw new IllegalArgumentException("Empty Fermata plan");
  }
  public static void validatePrefix(List<String> tokens){
    if(tokens.isEmpty())return;
    if(!"<BAR>".equals(tokens.get(0)))throw new IllegalArgumentException("Invalid original musical prefix");
    for(String token:tokens){
      if(token==null||!PREFIX.matcher(token).matches())throw new IllegalArgumentException("Invalid atomic prefix token");
    }
  }
  public static void validatePrompt(List<String> tokens){
    if(tokens==null||tokens.size()>4095)throw new IllegalArgumentException("Invalid Fermata prompt length");
    int end=tokens.indexOf("<PLAN_END>");
    if(end<0)throw new IllegalArgumentException("Missing Fermata plan boundary");
    validateHeader(tokens.subList(0,end+1));
    validatePrefix(tokens.subList(end+1,tokens.size()));
  }
}
