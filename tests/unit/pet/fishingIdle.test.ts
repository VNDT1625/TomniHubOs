import {describe,it,expect} from 'vitest';
import {FISH,ISLANDS,RODS,BAITS,COSMETICS,AWAY_LIMIT_MS,BAG_LIMIT,newProgress,normalizeProgress,restore,advance,setAttended,setAuto,setResourcePaused,manualAction,totalCatches,speciesCount,canUpgrade,upgradeRod,canVisit,visitIsland,baitKey,buyBait,selectBait,baitPrice,equipCosmetic,sellBag,bagCount,setSellMode} from '../../../packages/desktop/src/renderer/pet/fishingIdle';
const T=1000000000;
describe('idle fishing',()=>{
  it('contains six islands, eight species each, six rods and 36 cosmetics',()=>{
    expect(FISH).toHaveLength(48);expect(ISLANDS).toHaveLength(6);expect(RODS).toHaveLength(6);expect(COSMETICS).toHaveLength(36);
    expect(new Set(FISH.map(f=>f.id)).size).toBe(48);
    for(let i=0;i<6;i++){const fish=FISH.filter(f=>f.island===i);expect(fish).toHaveLength(8);expect(fish.reduce((a,b)=>a+b.weight,0)).toBeCloseTo(100);expect(fish[7].coins).toBe(ISLANDS[i].base*45);}
  });
  it('auto casts once per 16 seconds, no double reward on replay',()=>{
    let s=advance(newProgress(T,123),T);expect(s.cast?.due).toBe(T+16000);
    s=advance(s,T+16000);expect(totalCatches(s)).toBe(1);
    expect(advance(s,T+16000)).toEqual(s);
    expect(totalCatches(advance(s,T+48000))).toBe(3);
  });
  it('settles exactly two hours of unattended progress without repeated claiming',()=>{
    let s=setAttended(newProgress(T,12),T,false);
    s=advance(s,T+AWAY_LIMIT_MS+100000);
    expect(totalCatches(s)).toBe(450);expect(s.cast).toBeNull();
    expect(totalCatches(advance(s,T+AWAY_LIMIT_MS+200000))).toBe(450);
    const resumed=setAttended(s,T+AWAY_LIMIT_MS+200000,true);
    expect(totalCatches(resumed)).toBe(450);
    expect(resumed.cast?.start).toBe(T+AWAY_LIMIT_MS+200000);
  });
  it('does not accrue during app exit by default and caps optional offline',()=>{
    const s=advance(newProgress(T,1),T);
    expect(totalCatches(restore(s,T+AWAY_LIMIT_MS*2))).toBe(0);
    const offline=restore({...s,offline:true},T+AWAY_LIMIT_MS*2);
    expect(totalCatches(offline)).toBe(450);
  });
    it('preserves the away cap across repeated reloads and long clock gaps',()=>{
    const initial={...newProgress(T,11),offline:true};
    const first=restore(initial,T+AWAY_LIMIT_MS*2);
    const second=restore(normalizeProgress(JSON.parse(JSON.stringify(first)),T+AWAY_LIMIT_MS*3,1),T+AWAY_LIMIT_MS*3);
    expect(totalCatches(first)).toBe(450);expect(totalCatches(second)).toBe(450);expect(second.cast).toBeNull();
    expect(totalCatches(advance(initial,T+AWAY_LIMIT_MS*5))).toBe(450);
  });
    it('resource pause settles due catches, stops all new catches, and preserves user auto preference',()=>{
    const started=advance(newProgress(T,7),T);
    const paused=setResourcePaused(started,T+16000,true);
    expect(totalCatches(paused)).toBe(1);expect(paused.auto).toBe(true);expect(paused.cast).toBeNull();
    const later=advance(paused,T+900000);expect(totalCatches(later)).toBe(1);
    expect(manualAction(later,later.clock).cast).toBeNull();
    const loaded=restore(normalizeProgress({...paused,offline:true},T+900000,1),T+900000);
    expect(totalCatches(loaded)).toBe(1);expect(loaded.resourcePaused).toBe(true);
    const resumed=setResourcePaused(later,later.clock,false);expect(resumed.cast?.start).toBe(later.clock);
    const userOff=setAuto(paused,paused.clock,false);
    expect(setResourcePaused(userOff,T+900000,false).cast).toBeNull();
  });
  it('never awards extra catches for manual mode and only rewards the timed window',()=>{
    let s=advance({...newProgress(T,7),sellMode:'all'},T);
    s=manualAction(s,T+1000);expect(s.cast?.manual).toBe(true);
    s=manualAction(s,T+13000);expect(s.cast?.bonus).toBe(false);
    s=manualAction(s,T+14000);expect(s.cast?.bonus).toBe(true);
    const result=advance(s,T+16000);
    const normal=advance({...newProgress(T,7),sellMode:'all'},T+16000);
    expect(totalCatches(result)).toBe(1);expect(result.lastFish).toBe(normal.lastFish);
    expect(result.coins).toBe(normal.coins+Math.floor(normal.coins*.2));
    expect(totalCatches(advance(result,T+16000))).toBe(1);
  });
  it('falls back to auto on missed manual and pauses without reward',()=>{
    let s=manualAction(advance(newProgress(T,9),T),T+1000);
    s=advance(s,T+16000);expect(totalCatches(s)).toBe(1);expect(s.lastBonus).toBe(false);
    s=setAuto(s,T+17000,false);expect(s.cast).toBeNull();
    expect(totalCatches(advance(s,T+500000))).toBe(1);
  });
  it('locks progression using local island count, diversity, rod and coins',()=>{
    const base={...newProgress(T,1),coins:5000000,collection:{carp:100}};
    expect(canVisit(base,1)).toBe(false);expect(canUpgrade(base)).toBe(true);
    const rod=upgradeRod(base);expect(canUpgrade(rod)).toBe(false);expect(canVisit(rod,1)).toBe(false);
    const eligible={...rod,collection:{carp:96,perch:1,minnow:1,koi:1,sunfish:1}};
    const opened=visitIsland(eligible,1);expect(opened.island).toBe(1);expect(opened.coins).toBe(base.coins-600-1400);
    expect(canVisit(opened,2)).toBe(false);expect(visitIsland(opened,0).coins).toBe(opened.coins);
  });
  it('buys and spends bait at the current island only',()=>{
    let s={...newProgress(T,2),coins:1000};
    const key=baitKey(0,BAITS[0].id),cost=baitPrice(0,0);
    s=selectBait(buyBait(s,0),'fast');expect(s.coins).toBe(1000-cost);expect(s.baitStock[key]).toBe(10);
    s=advance(s,T);expect(s.cast?.due).toBe(T+14400);
    s=advance(s,T+14400);expect(s.baitStock[key]).toBe(9);
    const island={...s,island:1,unlocked:1,rod:1,cast:null};expect(advance(island,island.clock).cast?.bait).toBe('');
  });
  it('keeps fish in capped bag and resumes after sale',()=>{
    let s=setSellMode(newProgress(T,3),'keep');s=advance(s,T+16000*250);
    expect(bagCount(s)).toBe(BAG_LIMIT);expect(totalCatches(s)).toBe(BAG_LIMIT);expect(s.cast).toBeNull();
    s=sellBag(s);expect(s.coins).toBeGreaterThan(0);expect(bagCount(s)).toBe(0);
    expect(advance(s,s.clock).cast).not.toBeNull();
  });
  it('cosmetics are purchased once and re-equipped for free',()=>{
    const item=COSMETICS[0],start={...newProgress(T,4),coins:500000};
    const bought=equipCosmetic(start,item.id);expect(bought.coins).toBe(start.coins-item.cost);
    const off=equipCosmetic(bought,item.id);expect(off.equipped).toEqual([]);
    expect(equipCosmetic(off,item.id).coins).toBe(bought.coins);
  });
  it('migrates existing fish, coins and unlocked islands without deleting v1 progress',()=>{
    const s=normalizeProgress({version:1,coins:300,rod:0,unlocked:3,island:2,collection:{carp:5,dragon:2}},T,8);
    expect(s.version).toBe(2);expect(s.coins).toBe(300);expect(s.rod).toBe(3);expect(s.island).toBe(2);expect(totalCatches(s)).toBe(7);expect(speciesCount(s)).toBe(2);
  });
  it('retains deterministic RNG and pending cast after normalization and rejects backward rewards',()=>{
    const s=advance(newProgress(T,42),T+1000);const loaded=normalizeProgress(JSON.parse(JSON.stringify(s)),T+1000,123);
    expect(advance(loaded,T+32000)).toEqual(advance(s,T+32000));
    expect(advance(s,T-1)).toEqual(s);
    expect(totalCatches(restore(s,T-100))).toBe(0);
  });
});