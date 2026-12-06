/** Offline-only, deterministic fishing economy. No network, timers or AI in this module. */
export const ISLANDS = [
  { vi: 'Hồ Bình Yên', en: 'Stillwater', cost: 0, catches: 0, base: 10, seconds: 16, sky: '#accbd7', water: '#548b9e', grass: '#719b76' },
  { vi: 'Vịnh San Hô', en: 'Coral Cove', cost: 1400, catches: 100, base: 24, seconds: 15, sky: '#eed6b2', water: '#399eaa', grass: '#81ad90' },
  { vi: 'Đảo Tuyết', en: 'Frost Isle', cost: 16500, catches: 500, base: 60, seconds: 14, sky: '#d0deed', water: '#6d9dbb', grass: '#b8d2dd' },
  { vi: 'Vực Ánh Sao', en: 'Star Abyss', cost: 135000, catches: 1400, base: 150, seconds: 13, sky: '#343955', water: '#545d9a', grass: '#7d82aa' },
  { vi: 'Đảo Nguyệt', en: 'Moon Isle', cost: 900000, catches: 3500, base: 360, seconds: 12, sky: '#665b83', water: '#676f9f', grass: '#b3a5bf' },
  { vi: 'Biển Long Ngư', en: 'Dragon Sea', cost: 4900000, catches: 8000, base: 850, seconds: 11, sky: '#f2bf95', water: '#397f8c', grass: '#b4b879' },
] as const;
export const RODS = [
  { vi: 'Cần tre', en: 'Bamboo', cost: 0 },
  { vi: 'Cần gỗ', en: 'Wooden', cost: 600 },
  { vi: 'Cần bạc', en: 'Silver', cost: 4500 },
  { vi: 'Cần pha lê', en: 'Crystal', cost: 32000 },
  { vi: 'Cần ánh sao', en: 'Starlight', cost: 180000 },
  { vi: 'Cần long ngư', en: 'Dragon', cost: 950000 },
] as const;
const WEIGHTS = [32, 24, 20, 10, 7, 4, 2.8, .2] as const;
const MULTIPLIERS = [1, 1.15, 1.4, 2.5, 3.5, 7, 12, 45] as const;
const RARITIES = [0, 0, 0, 1, 1, 2, 2, 3] as const;
const COLORS = ['#d9b17e','#93b993','#7cbfc8','#ee9e99','#f0c374','#9bc4e4','#c3a3e3','#f9dd86'];
const SPECIES = [
  [['carp','Cá chép','Carp'],['perch','Cá rô','Perch'],['minnow','Cá bạc','Minnow'],['koi','Cá koi','Koi'],['sunfish','Cá mặt trời','Sunfish'],['gold','Cá vàng','Golden fish'],['opal','Cá ngọc','Opal fish'],['moon','Cá trăng','Moonfish']],
  [['mackerel','Cá thu','Mackerel'],['clown','Cá hề','Clownfish'],['anchovy','Cá cơm','Anchovy'],['seahorse','Cá ngựa','Seahorse'],['butterfly','Cá bướm','Butterflyfish'],['ray','Cá đuối','Ray'],['pearl','Cá ngọc trai','Pearlfish'],['coral','Cá san hô','Coral spirit']],
  [['ice','Cá tuyết','Ice cod'],['salmon','Cá hồi','Salmon'],['trout','Cá hồi suối','Trout'],['crystal','Cá pha lê','Crystal fish'],['snowfin','Cá vây tuyết','Snowfin'],['aurora','Cá cực quang','Aurora fish'],['frost','Cá băng','Frostfish'],['star','Cá sao','Starlight fish']],
  [['eel','Lươn biển','Sea eel'],['jelly','Sứa phát sáng','Glow jelly'],['lantern','Cá đèn','Lanternfish'],['abyss','Cá vực sâu','Abyss fish'],['nebula','Cá tinh vân','Nebulafish'],['phoenix','Cá phượng','Phoenix fish'],['comet','Cá sao chổi','Cometfish'],['dragon','Long ngư','Dragon fish']],
  [['silvermoon','Cá bạc nguyệt','Silvermoon'],['mist','Cá sương','Mistfish'],['dusk','Cá hoàng hôn','Duskfish'],['lunar','Cá nguyệt','Lunar fish'],['dream','Cá mộng','Dreamfish'],['eclipse','Cá nhật thực','Eclipse fish'],['halo','Cá quầng sáng','Halo fish'],['moonqueen','Nguyệt nữ ngư','Moon queen']],
  [['tide','Cá thủy triều','Tidefish'],['sail','Cá buồm','Sailfish'],['amber','Cá hổ phách','Amberfish'],['jade','Cá bích ngọc','Jade fish'],['thunder','Cá sấm','Thunderfish'],['flame','Cá hỏa','Flamefish'],['imperial','Cá hoàng gia','Imperial fish'],['seadragon','Hải long','Sea dragon']],
] as const;
export type Fish = { id: string; vi: string; en: string; island: number; rarity: number; coins: number; weight: number; color: string };
export const FISH: Fish[] = SPECIES.flatMap((group, island) => group.map(([id,vi,en], i) => ({
  id,vi,en,island,rarity:RARITIES[i],coins:Math.round(ISLANDS[island].base*MULTIPLIERS[i]),weight:WEIGHTS[i],color:COLORS[i],
})));
export const BAITS = [
  { id: 'fast', vi: 'Mồi nhanh', en: 'Swift bait', rate: .05 },
  { id: 'scent', vi: 'Mồi thơm', en: 'Scented bait', rate: .08 },
  { id: 'deep', vi: 'Mồi sâu', en: 'Deep bait', rate: .12 },
] as const;
export const baitKey = (island: number, id: string): string => island+':'+id;
export function baitPrice(island: number, index: number): number {
  const mean = FISH.filter(f=>f.island===island).reduce((sum,f)=>sum+f.coins*f.weight/100,0);
  return Math.max(1,Math.round(mean*BAITS[index].rate))*10;
}
const COSMETIC_SLOTS = [
  {slot:'hat', vi:'Mũ', en:'Hat', minutes:3},
  {slot:'scarf', vi:'Khăn', en:'Scarf', minutes:3},
  {slot:'chair', vi:'Ghế', en:'Chair', minutes:15},
  {slot:'tree', vi:'Cây', en:'Tree', minutes:15},
  {slot:'lamp', vi:'Đèn', en:'Lamp', minutes:15},
  {slot:'banner', vi:'Cờ', en:'Banner', minutes:60},
] as const;
export const COSMETICS = ISLANDS.flatMap((island,i)=>COSMETIC_SLOTS.map((item,j)=>({
  ...item,id:i+':'+item.slot,island:i,vi:item.vi+' '+island.vi,en:island.en+' '+item.en,
  color:COLORS[(i+j+1)%COLORS.length],
  cost:Math.round(FISH.filter(f=>f.island===i).reduce((sum,f)=>sum+f.coins*f.weight/100,0)*60/island.seconds*item.minutes),
})));
export type SellMode = 'smart'|'all'|'keep';
export type Cast = { start: number; due: number; bait: string; manual: boolean; bonus: boolean };
export type Progress = {
  version: 2; coins: number; rod: number; island: number; unlocked: number;
  collection: Record<string,number>; bag: Record<string,number>; trophies: string[];
  baitStock: Record<string,number>; selectedBait: string; owned: string[]; equipped: string[];
  sellMode: SellMode; auto: boolean; offline: boolean; rng: number; clock: number; unattended: number|null; cast: Cast|null;
    lastFish: string|null; lastReward: number; lastBonus: boolean; resourcePaused: boolean;
};
export const AWAY_LIMIT_MS = 2*60*60*1000;
export const BAG_LIMIT = 200;
export const MAX_BATCH = 800;
const MAX_COINS = 1000000000000;
const bounded = (v:unknown,max:number,min=0):number=>typeof v==='number'&&Number.isSafeInteger(v)?Math.max(min,Math.min(max,v)):min;
const record = (v:unknown):Record<string,unknown> => v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : {};
function counts(raw:unknown, ids:string[], max:number):Record<string,number>{
  const obj=record(raw);const result:Record<string,number>={};
  for(const id of ids){const n=bounded(obj[id],max);if(n)result[id]=n;}
  return result;
}
const strings=(raw:unknown,ids:string[]):string[]=>Array.isArray(raw)?ids.filter(id=>raw.includes(id)):[];
export function newProgress(now:number,seed:number):Progress {
  return {version:2,coins:0,rod:0,island:0,unlocked:0,collection:{},bag:{},trophies:[],baitStock:{},selectedBait:'',
    owned:[],equipped:[],sellMode:'smart',auto:true,offline:false,rng:bounded(seed,0xffffffff),clock:now,unattended:null,cast:null,lastFish:null,lastReward:0,lastBonus:false,resourcePaused:false};
}
export function normalizeProgress(value:unknown,now:number,seed:number):Progress {
  const raw=record(value);const state=newProgress(now,seed);
  if(raw.version!==1 && raw.version!==2)return state;
  const legacy=raw.version===1;state.coins=bounded(raw.coins,MAX_COINS);
  state.rod=bounded(raw.rod,legacy?4:5);state.unlocked=bounded(raw.unlocked,legacy?3:5);
  // Preserve previously owned rods and islands, including legacy unlocked islands without a matching rod.
  state.rod=Math.max(state.rod,state.unlocked);state.island=bounded(raw.island,state.unlocked);
  const fishIds=FISH.map(f=>f.id);state.collection=counts(raw.collection,fishIds,100000000);
  if(legacy)return state;
  state.bag=counts(raw.bag,fishIds,BAG_LIMIT);
  // Never discard valid catches on a malformed oversized bag: stop new catches until user sells.
  state.trophies=strings(raw.trophies,FISH.filter(f=>f.rarity>=2).map(f=>f.id));
  state.baitStock=counts(raw.baitStock,ISLANDS.flatMap((_v,i)=>BAITS.map(b=>baitKey(i,b.id))),1000000);
  state.selectedBait=BAITS.some(b=>b.id===raw.selectedBait)?String(raw.selectedBait):'';
  state.owned=strings(raw.owned,COSMETICS.map(c=>c.id));state.equipped=strings(raw.equipped,state.owned);
  state.sellMode=raw.sellMode==='keep'||raw.sellMode==='all'?raw.sellMode:'smart';
  state.auto=raw.auto!==false;state.offline=raw.offline===true;state.resourcePaused=raw.resourcePaused===true;state.rng=bounded(raw.rng,0xffffffff);
  state.clock=bounded(raw.clock,Number.MAX_SAFE_INTEGER)||now;
  state.unattended=typeof raw.unattended==='number'?bounded(raw.unattended,state.clock):null;
  state.lastFish=typeof raw.lastFish==='string'&&fishIds.includes(raw.lastFish)?raw.lastFish:null;
  state.lastReward=bounded(raw.lastReward,MAX_COINS);state.lastBonus=raw.lastBonus===true;
  const c=record(raw.cast);
  const start=bounded(c.start,Number.MAX_SAFE_INTEGER);const due=bounded(c.due,Number.MAX_SAFE_INTEGER);
  if(!state.resourcePaused&&start<=state.clock&&due>state.clock&&due-start>=9900&&due-start<=16000&&
    (c.bait===''||(typeof c.bait==='string'&&BAITS.some(b=>baitKey(state.island,b.id)===c.bait)&&(state.baitStock[c.bait]??0)>0))){
    state.cast={start,due,bait:String(c.bait),manual:c.manual===true,bonus:c.bonus===true&&c.manual===true};
  }
  return state;
}
export const totalCatches=(s:Progress,island?:number):number=>FISH.filter(f=>island===undefined||f.island===island).reduce((n,f)=>n+(s.collection[f.id]??0),0);
export const speciesCount=(s:Progress,island?:number):number=>FISH.filter(f=>(island===undefined||f.island===island)&&(s.collection[f.id]??0)>0).length;
export const bagCount=(s:Progress):number=>Object.values(s.bag).reduce((a,b)=>a+b,0);
export function canUpgrade(s:Progress):boolean {return s.rod<RODS.length-1 && s.rod<=s.unlocked && s.coins>=RODS[s.rod+1].cost;}
export function upgradeRod(s:Progress):Progress{
  if(!canUpgrade(s))return s;
  return {...s,rod:s.rod+1,coins:s.coins-RODS[s.rod+1].cost};
}
export function canVisit(s:Progress,i:number):boolean{
  if(!Number.isInteger(i)||i<0||i>=ISLANDS.length)return false;
  return i<=s.unlocked || (i===s.unlocked+1&&s.rod>=i&&s.coins>=ISLANDS[i].cost&&totalCatches(s,i-1)>=ISLANDS[i].catches&&speciesCount(s,i-1)>=5);
}
export function visitIsland(s:Progress,i:number):Progress{
  if(!canVisit(s,i)||i===s.island)return s;
  return {...s,island:i,unlocked:Math.max(i,s.unlocked),coins:s.coins-(i>s.unlocked?ISLANDS[i].cost:0),cast:null};
}
export function buyBait(s:Progress,index:number):Progress{
  const bait=BAITS[index];if(!bait)return s;
  const key=baitKey(s.island,bait.id);const cost=baitPrice(s.island,index);
  if(s.coins<cost||(s.baitStock[key]??0)>999990)return s;
  return {...s,coins:s.coins-cost,baitStock:{...s.baitStock,[key]:(s.baitStock[key]??0)+10}};
}
export function selectBait(s:Progress,id:string):Progress{
  return id===''||BAITS.some(b=>b.id===id)?{...s,selectedBait:id}:s;
}
export function equipCosmetic(s:Progress,id:string):Progress{
  const item=COSMETICS.find(c=>c.id===id);if(!item||item.island!==s.island)return s;
  const owned=s.owned.includes(id);
  if(!owned&&s.coins<item.cost)return s;
  const active=s.equipped.includes(id);
  return {...s,coins:s.coins-(owned?0:item.cost),owned:owned?s.owned:[...s.owned,id],
    equipped:active?s.equipped.filter(x=>x!==id):[...s.equipped,id]};
}
export function sellBag(s:Progress):Progress{
  const value=FISH.reduce((sum,f)=>sum+f.coins*(s.bag[f.id]??0),0);
  return {...s,coins:Math.min(MAX_COINS,s.coins+value),bag:{}};
}
export function setSellMode(s:Progress,mode:SellMode):Progress{
  return mode==='smart'||mode==='all'||mode==='keep'?{...s,sellMode:mode}:s;
}
function startCast(s:Progress,at:number,manual=false):Progress{
  if(s.resourcePaused||s.cast||bagCount(s)>=BAG_LIMIT)return s;
  const key=baitKey(s.island,s.selectedBait);
  const bait=s.selectedBait&&(s.baitStock[key]??0)>0?key:'';
  const duration=Math.round(ISLANDS[s.island].seconds*1000*(bait.endsWith(':fast')?.9:1));
  return {...s,cast:{start:at,due:at+duration,bait,manual,bonus:false}};
}
export function chooseFish(island:number,roll:number,bait=''):Fish{
  const pool=FISH.filter(f=>f.island===island);
  const weights=pool.map(f=>f.weight*(bait.endsWith(':scent')&&f.rarity>=1&&f.rarity<=2?1.5:bait.endsWith(':deep')&&f.rarity===3?2:1));
  let remaining=Math.max(0,Math.min(.999999999,Number.isFinite(roll)?roll:0))*weights.reduce((a,b)=>a+b,0);
  for(let i=0;i<pool.length;i++){remaining-=weights[i];if(remaining<0)return pool[i];}
  return pool[pool.length-1];
}
function finish(s:Progress):Progress{
  const cast=s.cast;if(!cast)return s;
  const rng=(Math.imul(s.rng,1664525)+1013904223)>>>0;
  const fish=chooseFish(s.island,rng/4294967296,cast.bait);
  const trophy=s.sellMode==='smart'&&fish.rarity>=2&&!s.trophies.includes(fish.id);
  const hold=s.sellMode==='keep';
  const bonus=cast.manual&&cast.bonus?Math.floor(fish.coins*.2):0;
  const reward=bonus+(!trophy&&!hold?fish.coins:0);
  return {...s,rng,cast:null,coins:Math.min(MAX_COINS,s.coins+reward),collection:{...s.collection,[fish.id]:Math.min(100000000,(s.collection[fish.id]??0)+1)},
    bag:hold?{...s.bag,[fish.id]:(s.bag[fish.id]??0)+1}:s.bag,trophies:trophy?[...s.trophies,fish.id]:s.trophies,
    baitStock:cast.bait?{...s.baitStock,[cast.bait]:Math.max(0,(s.baitStock[cast.bait]??0)-1)}:s.baitStock,
    lastFish:fish.id,lastReward:reward,lastBonus:bonus>0};
}
/** Settle each due cast once. Discard elapsed time beyond the away cap; no background rendering needed. */
export function advance(s:Progress,now:number):Progress{
    if(!Number.isSafeInteger(now)||now<s.clock)return s;
  if(s.resourcePaused)return s.clock===now&&!s.cast?s:{...s,clock:now,cast:null};
    // A long sleep or forward clock jump must not grant unlimited unattended catches.
  const away=s.unattended??(now-s.clock>AWAY_LIMIT_MS?s.clock:null);
  const end=away===null?now:Math.min(now,away+AWAY_LIMIT_MS);
  let next=away===s.unattended?s:{...s,unattended:away};let at=s.clock;let n=0;
  if(!next.cast&&next.auto&&at<=end)next=startCast(next,at);
  while(next.cast&&next.cast.due<=end&&n<MAX_BATCH){
    at=next.cast.due;next=finish(next);n++;
    if(next.auto)next=startCast(next,at);
  }
  if(end<now||n===MAX_BATCH)next={...next,cast:null};
  return next.clock===now?next:{...next,clock:now};
}
export function setAttended(s:Progress,now:number,attended:boolean):Progress{
  let next=advance(s,now);
  if(now<next.clock)return next;
  if(attended){
    next={...next,unattended:null};
    if(next.auto&&!next.cast)next=startCast(next,now);
  } else {
    next={...next,unattended:next.unattended??now,
            cast:next.cast?{...next.cast,manual:next.cast.bonus,bonus:next.cast.bonus}:null};
  }
  return next;
}
export function restore(s:Progress,now:number):Progress{
  if(now<s.clock)return {...s,cast:null,unattended:null,clock:now,auto:false};
  if(s.offline){
        return advance({...s,unattended:s.unattended??s.clock,cast:s.cast?{...s.cast,manual:s.cast.bonus,bonus:s.cast.bonus}:null},now);
  }
  // Opening in the background must not renew an already exhausted away allowance.
  return {...s,clock:now,cast:null,unattended:s.unattended??now};
}
export function setAuto(s:Progress,now:number,auto:boolean):Progress{
  const next=advance(s,now);
  if(now<next.clock)return next;
  return auto?startCast({...next,auto:true,unattended:null},now):{...next,auto:false,cast:null};
}
/** Preserve user Auto preference while yielding all gameplay work to the agent. */
export function setResourcePaused(s:Progress,now:number,paused:boolean):Progress {
  if(!Number.isSafeInteger(now)||now<s.clock)return s;
  if(s.resourcePaused===paused)return s;
  const next=advance(s,now);
  if(paused)return {...next,resourcePaused:true,cast:null};
  return advance({...next,resourcePaused:false,clock:now,cast:null},now);
}
export function manualAction(s:Progress,now:number):Progress{
  const next=advance(s,now);if(now<next.clock)return next;
  if(!next.cast)return startCast(next,now,true);
  if(!next.cast.manual)return {...next,cast:{...next.cast,manual:true}};
  if(now>=next.cast.due-2500&&now<next.cast.due&&!next.cast.bonus)return {...next,cast:{...next.cast,bonus:true}};
  return next;
}
