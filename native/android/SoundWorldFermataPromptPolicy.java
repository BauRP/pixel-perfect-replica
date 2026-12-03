package kz.soundworld.ar;

import java.util.HashSet;
import java.util.Arrays;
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
        if(program>=52&&program<=55||!programs.add(program)||programs.size()>15)
          throw new IllegalArgumentException("Invalid or vocal Fermata track");
      }
    }
    if(programs.isEmpty()&&!drums)throw new IllegalArgumentException("Empty Fermata plan");
  }
  private static int meterTicks(String token){
    if("<METER_2/4>".equals(token))return 48;
    if("<METER_3/4>".equals(token)||"<METER_6/8>".equals(token))return 72;
    if("<METER_4/4>".equals(token))return 96;
    throw new IllegalArgumentException("Unsupported Fermata continuation meter");
  }
  private static int bodyNumber(String token,String prefix,int min,int max){
    if(token==null||!token.startsWith(prefix)||!token.endsWith(">"))
      throw new IllegalArgumentException("Invalid original musical field");
    String raw=token.substring(prefix.length(),token.length()-1);
    if(!raw.matches("0|[1-9][0-9]{0,6}"))
      throw new IllegalArgumentException("Invalid original musical field");
    int value=Integer.parseInt(raw);
    if(value<min||value>max)throw new IllegalArgumentException("Original musical field out of range");
    return value;
  }
  /** Same observed grammar as the compatible timeline. A partial note may
   * occur only at the tail. Neither a fresh BAR nor a track change repairs it.
   * No new vocabulary IDs, guessed notes or inferred velocity values. */
  public static void validatePrefix(List<String> header,List<String> tokens){
    int meter=meterTicks(header.get(5));
    boolean drums="<DRUM_TRACK>".equals(header.get(header.size()-2));
    int slots=header.size()-8;
    if(tokens.isEmpty())return;
    if(!"<BAR>".equals(tokens.get(0)))throw new IllegalArgumentException("Invalid original musical prefix");
    boolean[] seen=new boolean[slots];
    int track=-1,field=0,beat=0,previous=-1,position=0;
    boolean meterAllowed=false;
    for(String token:tokens){
      if(token==null)throw new IllegalArgumentException("Invalid atomic prefix token");
      if(field==0){
        if("<BAR>".equals(token)){
          Arrays.fill(seen,false);track=-1;previous=-1;meterAllowed=true;continue;
        }
        if(token.startsWith("<METER_")){
          if(!meterAllowed)throw new IllegalArgumentException("Invalid Fermata meter change position");
          meter=meterTicks(token);meterAllowed=false;continue;
        }
        meterAllowed=false;
        if(token.startsWith("<TRK_")){
          track=bodyNumber(token,"<TRK_",0,slots-1);
          if(seen[track])throw new IllegalArgumentException("Repeated Fermata track in bar");
          seen[track]=true;previous=-1;continue;
        }
        if(track<0)throw new IllegalArgumentException("Missing Fermata track slot");
        beat=bodyNumber(token,"<BEAT_",0,4095);
        if(beat*24>=meter)throw new IllegalArgumentException("Fermata position outside declared bar");
        field=1;continue;
      }
      if(field==1){
        position=beat*24+bodyNumber(token,"<SUBPOS_",0,23);
        if(position>=meter||position<previous)throw new IllegalArgumentException("Invalid Fermata note position");
      }else if(field==2){
        boolean drum=drums&&track==slots-1;
        bodyNumber(token,drum?"<DRUM_NOTE_":"<PITCH_",drum?1:0,127);
      }else if(field==3){
        bodyNumber(token,"<DURATION_",1,1_000_000);
      }else{
        bodyNumber(token,"<VELOCITY_",0,15);
        previous=position;
      }
      field=(field+1)%5;
    }
  }
  public static void validatePrompt(List<String> tokens){
    if(tokens==null||tokens.size()>4095)throw new IllegalArgumentException("Invalid Fermata prompt length");
    int end=tokens.indexOf("<PLAN_END>");
    if(end<0)throw new IllegalArgumentException("Missing Fermata plan boundary");
    validateHeader(tokens.subList(0,end+1));
    validatePrefix(tokens.subList(0,end+1),tokens.subList(end+1,tokens.size()));
  }
}
