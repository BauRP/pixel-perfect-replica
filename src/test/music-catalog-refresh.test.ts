import {describe,it,expect,vi} from "vitest";
import {createMusicCatalogRefresh,observeMusicCatalogChanges,publishCommittedMusic,trackMusicCatalogMutation,currentMusicFavoriteRevision,createFavoriteAwareRevision} from "../lib/sw/music-catalog-refresh";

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
    const offBad=observeMusicCatalogChanges(()=>{throw Error("fixture");});
    const offGood=observeMusicCatalogChanges(good);
    try{
      publishCommittedMusic();
      expect(good).toHaveBeenCalledTimes(1);
      offGood();publishCommittedMusic();
      expect(good).toHaveBeenCalledTimes(1);
    }finally{offBad();offGood();}
  });
  it("publishes only a positive mutation receipt to the currently open screen",async()=>{
    const old=vi.fn(),current=vi.fn();
    let confirm!:(r:{ok:boolean;value?:number})=>void;
    const offOld=observeMusicCatalogChanges(old);
    const pending=trackMusicCatalogMutation(new Promise<{ok:boolean;value?:number}>(resolve=>{confirm=resolve;}));
    offOld();
    const offCurrent=observeMusicCatalogChanges(current);
    try{
      expect(current).not.toHaveBeenCalled();
      confirm({ok:true,value:42});
      expect(await pending).toEqual({ok:true,value:42});
      expect(old).not.toHaveBeenCalled();
      expect(current).toHaveBeenCalledTimes(1);
      await trackMusicCatalogMutation(Promise.resolve({ok:false}));
      await expect(trackMusicCatalogMutation(Promise.reject(Error("native")))).rejects.toThrow("native");
      expect(current).toHaveBeenCalledTimes(1);
    }finally{offCurrent();}
  });
  it("increments preference revision only after a confirmed favorite mutation",async()=>{
    const start=currentMusicFavoriteRevision();
    await trackMusicCatalogMutation(Promise.resolve({ok:false}),true);
    await trackMusicCatalogMutation(Promise.resolve({ok:true}));
    publishCommittedMusic();
    expect(currentMusicFavoriteRevision()).toBe(start);
    await trackMusicCatalogMutation(Promise.resolve({ok:true}),true);
    expect(currentMusicFavoriteRevision()).toBe(start+1);
  });
  it("combines session-local revision with confirmed favorite changes without inheriting old events",async()=>{
    await trackMusicCatalogMutation(Promise.resolve({ok:true}),true);
    let local=0;
    const revision=createFavoriteAwareRevision(()=>local);
    expect(revision()).toBe(0);
    local++;expect(revision()).toBe(1);
    await trackMusicCatalogMutation(Promise.resolve({ok:false}),true);
    await trackMusicCatalogMutation(Promise.resolve({ok:true}));
    publishCommittedMusic();
    expect(revision()).toBe(1);
    await trackMusicCatalogMutation(Promise.resolve({ok:true}),true);
    await trackMusicCatalogMutation(Promise.resolve({ok:true}),true);
    expect(revision()).toBe(3);
    local++;expect(revision()).toBe(4);
    expect(createFavoriteAwareRevision(()=>0)()).toBe(0);
  });
  it("waiting for a mutation refresh does not schedule a second disk scan",async()=>{
    let release!:()=>void;
    const read=vi.fn(async()=>{await new Promise<void>(resolve=>{release=resolve;});});
    const refresh=createMusicCatalogRefresh(read);
    const off=observeMusicCatalogChanges(()=>{void refresh.request();});
    try{
      await trackMusicCatalogMutation(Promise.resolve({ok:true}));
      expect(read).toHaveBeenCalledTimes(1);
      const pending=refresh.settled();
      expect(refresh.settled()).toBe(pending);
      release();await pending;
      expect(read).toHaveBeenCalledTimes(1);
    }finally{off();refresh.dispose();}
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
