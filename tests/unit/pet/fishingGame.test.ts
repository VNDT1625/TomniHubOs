import { describe, expect, it } from 'vitest';
import { FISH, ISLANDS, RODS, newProgress, normalizeProgress, chooseFish, catchFish, missFish, upgradeRod, visitIsland, totalCatches, castLine, castPhase } from '../../../packages/desktop/src/renderer/pet/fishingGame';

describe('Fishing Retreat progression', () => {
  it('has 20 distinct fish in four islands and five rod upgrades', () => {
    expect(new Set(FISH.map(f => f.id)).size).toBe(20);
    expect(ISLANDS).toHaveLength(4);
    expect(RODS).toHaveLength(5);
    for (let island=0; island<ISLANDS.length; island++) expect(FISH.filter(f=>f.island===island)).toHaveLength(5);
  });
  it('saves valid catches, rejects other islands, and awards streak bonuses', () => {
    const start=newProgress();
    const first=catchFish(start,FISH[0]);
    expect(first.coins).toBe(FISH[0].coins);
    expect(first.collection[FISH[0].id]).toBe(1);
    expect(catchFish(first,FISH[5])).toBe(first);
    const second=catchFish(first,FISH[0]);
    expect(second.coins).toBe(first.coins+FISH[0].coins+2);
    expect(second.best).toBe(2);
    expect(missFish(second).streak).toBe(0);
    expect(totalCatches(second)).toBe(2);
  });
  it('requires currency and sequential upgrades and island unlocks', () => {
    const start=newProgress();
    expect(upgradeRod(start)).toBe(start);
    const rich={...start,coins:5000,collection:{carp:100}};
    const upgraded=upgradeRod(rich);
    expect(upgraded.rod).toBe(1);
    expect(upgraded.coins).toBe(4900);
    expect(visitIsland(rich,2)).toBe(rich);
    expect(visitIsland({...rich,collection:{}},1).unlocked).toBe(0);
    const opened=visitIsland(rich,1);
    expect(opened.island).toBe(1);
    expect(opened.unlocked).toBe(1);
    expect(opened.coins).toBe(4820);
    expect(visitIsland(opened,0).coins).toBe(4820);
  });
  it('selects only fish available at the current island', () => {
    for(let island=0;island<4;island++) for(const roll of [0,.25,.5,.75,.999999,1]) {
      expect(chooseFish({...newProgress(),island,unlocked:island,rod:4},roll).island).toBe(island);
    }
  });
  it('bounds stored data and never imports unknown species', () => {
    expect(normalizeProgress(null)).toEqual(newProgress());
    const clean=normalizeProgress({version:1,coins:-100,rod:999,unlocked:1,island:3,collection:{carp:3,unknown:200},streak:NaN});
    expect(clean.coins).toBe(0);
    expect(clean.rod).toBe(4);
    expect(clean.island).toBe(1);
    expect(clean.collection).toEqual({carp:3});
    expect(clean.streak).toBe(0);
    expect(normalizeProgress(JSON.parse(JSON.stringify(clean)))).toEqual(clean);
  });
  it('reels within the bite window and lengthens it with a stronger rod', () => {
    const basic=castLine(1000,0,0);
    expect(castPhase(basic,basic.biteAt-1)).toBe('waiting');
    expect(castPhase(basic,basic.biteAt)).toBe('bite');
    expect(castPhase(basic,basic.endsAt)).toBe('bite');
    expect(castPhase(basic,basic.endsAt+1)).toBe('miss');
    const better=castLine(1000,0,4);
    expect(better.endsAt-better.biteAt).toBeGreaterThan(basic.endsAt-basic.biteAt);
  });
});
