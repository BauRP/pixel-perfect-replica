import {describe,it,expect,vi} from "vitest";
import {createMusicCatalogRefresh,observeCommittedMusic,publishCommittedMusic} from "../lib/sw/music-catalog-refresh";

describe("committed music refresh",()=>{
  it("coalesces repeated completion events and refuses stale snapshots",async()=>{
    const applied:number[]=[];
    const releases:(()=>void)[]=[];
    let reads=0;
    const refresh=createMusicCatalogRefresh(async current=>{
      const n=++reads;
      await new Promise<void>(resolve=>releases.push(resolve));
      if(current())applied.push(n);
    });
    const first=refresh.request();
    await Promise.resolve();
    expect(reads).toBe(1);
    expect(refresh.request()).toBe(first);
    expect(refresh.request()).toBe(first);
    releases.shift()!();
    await Promise.resolve();await Promise.resolve();
    expect(reads).toBe(2);
    expect(applied).toEqual([]);
    releases.shift()!();
    await first;
    expect(applied).toEqual([2]);
    refresh.dispose();
  });
  it("disposal blocks outstanding and queued snapshots without more reads",async()=>{
    let release=()=>{};
    let reads=0,published=0;
    const refresh=createMusicCatalogRefresh(async current=>{
      reads++;
      await new Promise<void>(resolve=>{release=resolve;});
      if(current())published++;
    });
    const first=refresh.request();
    await Promise.resolve();
    void refresh.request();
    refresh.dispose();release();
    await first;await refresh.request();
    expect(reads).toBe(1);expect(published).toBe(0);
  });
  it("isolates listener errors and stops notifying closed screens",()=>{
    const good=vi.fn();
    const offBad=observeCommittedMusic(()=>{throw Error("fixture");});
    const offGood=observeCommittedMusic(good);
    try{
      publishCommittedMusic();
      expect(good).toHaveBeenCalledTimes(1);
      offGood();publishCommittedMusic();
      expect(good).toHaveBeenCalledTimes(1);
    }finally{offBad();offGood();}
  });
  it("reports current read errors and permits a later explicit refresh",async()=>{
    let fail=true;
    const error=vi.fn(),published=vi.fn();
    const refresh=createMusicCatalogRefresh(async current=>{
      if(fail)throw Error("fixture");
      if(current())published();
    },error);
    await refresh.request();
    expect(error).toHaveBeenCalledTimes(1);
    fail=false;await refresh.request();
    expect(published).toHaveBeenCalledTimes(1);
    refresh.dispose();
  });
});
