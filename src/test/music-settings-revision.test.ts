import {describe,it,expect} from "vitest";
import {musicSettingsRevisionKey} from "../lib/sw/music-preferences";
import {DEFAULT_SETTINGS} from "../lib/sw/settings";
describe("musical request revision",()=>{
  it("ignores unrelated UI/call preferences and equivalent map ordering",()=>{
    const s={...DEFAULT_SETTINGS,dislikes:{"i1-01":"excluded" as const,"g01-s01":"notPreferred" as const}};
    expect(musicSettingsRevisionKey(s)).toBe(musicSettingsRevisionKey({...s,onboardingCompleted:true,afterCallAutoResume:!s.afterCallAutoResume,dislikes:{"g01-s01":"notPreferred","i1-01":"excluded"}}));
  });
  it("revokes real musical and privacy changes",()=>{
    const base=musicSettingsRevisionKey(DEFAULT_SETTINGS);
    for(const s of [{...DEFAULT_SETTINGS,mood:2},{...DEFAULT_SETTINGS,speed:1},{...DEFAULT_SETTINGS,musicOnlyMode:true},{...DEFAULT_SETTINGS,chosenGenreIds:["g02-s01"]},{...DEFAULT_SETTINGS,autoAudioRouting:false}]){
      expect(musicSettingsRevisionKey(s)).not.toBe(base);
    }
  });
});
