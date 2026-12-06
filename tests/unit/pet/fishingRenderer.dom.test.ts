import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(resolve(process.cwd(),'packages/desktop/src/renderer/pet/pet.html'),'utf8');
const T = 1700000000000;
const KEY = 'tomny.fishing.v2';
let receive: ((data:unknown)=>void)|undefined;
let hidden = false;
let focused = true;
const command=vi.fn();
const click=(id:string)=>document.getElementById(id)?.click();
const saved=()=>JSON.parse(localStorage.getItem(KEY)??'{}') as {coins:number;auto:boolean;resourcePaused:boolean;collection:Record<string,number>;cast:unknown};
const text=(id:string)=>document.getElementById(id)?.textContent;

beforeEach(()=>{
  vi.resetModules();vi.useFakeTimers();vi.setSystemTime(T);
  localStorage.clear();receive=undefined;command.mockClear();hidden=false;focused=true;
  document.body.innerHTML=new DOMParser().parseFromString(html,'text/html').body.innerHTML;
  vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);
  vi.spyOn(document,'hasFocus').mockImplementation(()=>focused);
  Object.defineProperty(window,'petGame',{configurable:true,value:{command,onState:(cb:(data:unknown)=>void)=>{receive=cb;}}});
});
afterEach(()=>{
  window.dispatchEvent(new Event('pagehide'));
  vi.clearAllTimers();vi.useRealTimers();vi.restoreAllMocks();
  Reflect.deleteProperty(window,'petGame');document.body.innerHTML='';
});

describe('fishing desktop UI',()=>{
  it('renders the game, opens all panels, and records a real automatic catch',async()=>{
    await import('@/renderer/pet/petRenderer');
    receive?.({language:'vi-VN',pressure:'normal',notices:[]});
    expect(text('island-name')).toBe('Hồ Bình Yên');
    expect(command).toHaveBeenCalledWith('ready');
    click('tab-rods');expect(text('panel')).toContain('Cần gỗ');expect(text('panel')).toContain('Mồi nhanh');
    click('tab-islands');expect(text('panel')).toContain('Biển Long Ngư');
    click('tab-book');expect(text('panel')).toContain('/48');
    click('tab-decor');expect(text('panel')).toContain('Tiết kiệm hiệu ứng');
    click('tab-rank');expect(text('panel')?.toLowerCase()).toContain('chưa kết nối');
    click('tab-fish');vi.advanceTimersByTime(16000);
    expect(Object.values(saved().collection).reduce((a,b)=>a+b,0)).toBe(1);
    click('auto');expect(saved().auto).toBe(false);
    vi.advanceTimersByTime(32000);expect(Object.values(saved().collection).reduce((a,b)=>a+b,0)).toBe(1);
  });
    it('switches the visible biome and renders fish silhouettes without loading remote assets',async()=>{
    localStorage.setItem(KEY,JSON.stringify({version:2,coins:999999,rod:5,island:4,unlocked:5,collection:{carp:1},clock:T,auto:false}));
    await import('@/renderer/pet/petRenderer');receive?.({language:'vi-VN',pressure:'normal',notices:[]});
    expect(text('island-name')).toBe('Đảo Nguyệt');
    expect([...document.querySelectorAll('[data-biome][visibility="visible"]')].map(n=>n.getAttribute('data-biome'))).toEqual(['4','4']);
    click('tab-islands');const travel=[...document.querySelectorAll<HTMLButtonElement>('#panel button')].at(-1);travel?.click();
    expect(text('island-name')).toBe('Biển Long Ngư');
    expect([...document.querySelectorAll('[data-biome][visibility="visible"]')].map(n=>n.getAttribute('data-biome'))).toEqual(['5','5']);
    click('tab-book');expect(document.querySelectorAll('.fishcell svg')).toHaveLength(48);
    expect(new Set([...document.querySelectorAll('.fishcell svg path:first-child')].map(p=>p.getAttribute('d'))).size).toBe(8);
    expect(document.querySelectorAll('img[src^="http"],video,canvas')).toHaveLength(0);
  });
  it('stops hidden timers and preserves agent notices under critical pressure',async()=>{
    await import('@/renderer/pet/petRenderer');
    receive?.({language:'vi-VN',pressure:'low-motion',notices:[]});
    expect(document.body.classList.contains('low-motion')).toBe(true);
            hidden=true;focused=false;document.dispatchEvent(new Event('visibilitychange'));
    const beforeHidden=localStorage.getItem(KEY);
    vi.advanceTimersByTime(5000);
    expect(localStorage.getItem(KEY)).toBe(beforeHidden);
    receive?.({pressure:'paused',notices:[{kind:'permission'}]});
    expect(saved().resourcePaused).toBe(true);
    expect(text('notice-text')).toContain('cấp quyền');
    click('open-notice');expect(command).toHaveBeenCalledWith('open-notice');
    vi.advanceTimersByTime(60000);expect(saved().collection).toEqual({});
    hidden=false;focused=true;document.dispatchEvent(new Event('visibilitychange'));
    expect(text('message')).toContain('ưu tiên tài nguyên');
    receive?.({pressure:'normal',notices:[]});
    expect(saved().resourcePaused).toBe(false);
    vi.advanceTimersByTime(16000);expect(Object.values(saved().collection).reduce((a,b)=>a+b,0)).toBe(1);
  });
});
