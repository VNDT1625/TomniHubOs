import { FISH, ISLANDS, RODS, BAITS, COSMETICS, newProgress, normalizeProgress, restore, advance, setAttended, setAuto, setResourcePaused, manualAction, totalCatches, speciesCount, bagCount, BAG_LIMIT, canUpgrade, upgradeRod, canVisit, visitIsland, baitPrice, baitKey, buyBait, selectBait, equipCosmetic, sellBag, setSellMode, type Progress, type SellMode } from './fishingIdle';
import { FishingOnline } from './fishingOnline';
const KEY='tomny.fishing.v2';
const el=<T extends HTMLElement=HTMLElement>(id:string):T=>document.getElementById(id) as T;
const api=window.petGame;
const now=()=>Date.now();
const seed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
let state=newProgress(now(),seed()),storageError=false,saveBlocked=false;
try {
  const raw=localStorage.getItem(KEY)??localStorage.getItem('tomny.fishing.v1');
  if(raw){
    const parsed:unknown=JSON.parse(raw);
    if(!parsed||typeof parsed!=='object'||!('version' in parsed)||(parsed.version!==1&&parsed.version!==2))throw Error('Unknown save');
    state=restore(normalizeProgress(parsed,now(),seed()),now());
  } else state=restore(state,now());
} catch {storageError=true;saveBlocked=true;}
let vi=navigator.language.startsWith('vi'),pinned=false,saver=false;
let pressure:'normal'|'low-motion'|'paused'='normal';
const reducedMotion=()=>saver||!attended||pressure!=='normal';
let attended=!document.hidden&&document.hasFocus();
let tab:'fish'|'rods'|'islands'|'book'|'decor'|'rank'='fish';
let timer:ReturnType<typeof setTimeout>|undefined;
type Notice={kind:'permission'|'finished'|'error'|'stopped'};
let notices:Notice[]=[];
let onlineEpoch:number|undefined;
const online=new FishingOnline(api?.online?.bind(api),()=>{
  state=setResourcePaused(state,now(),pressure==='paused'||!!online.current);
  save();if(!document.hidden)render();schedule();
},()=>!document.hidden&&pressure!=='paused');
const limitedName=(species:string)=>({'moon-dragon':'Nguyệt Long Ngư','sea-phoenix':'Phượng Hoàng Hải','ancient-dragon':'Thần Long Viễn Cổ','event-fish':tr('Event fish','Cá sự kiện')}[species]??species);
let nicknameDraft='';
let rankSeason='';
let rankSpecies='event-fish';
const tr=(en:string,vietnamese:string)=>vi?vietnamese:en;
const name=(item:{en:string;vi:string})=>vi?item.vi:item.en;
const fmt=(n:number)=>n.toLocaleString(vi?'vi-VN':'en-US');
const rarity=(n:number)=>[tr('Common','Thường'),tr('Rare','Hiếm'),tr('Epic','Sử thi'),tr('Legendary','Huyền thoại')][n]??'';
const label=(id:string,text:string)=>{el(id).textContent=text;};
function save():void{if(saveBlocked)return;try{localStorage.setItem(KEY,JSON.stringify(state));storageError=false;}catch{storageError=true;}}
function node(tag:string,text?:string,cls?:string):HTMLElement{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function button(text:string,disabled:boolean,cb:()=>void):HTMLButtonElement{const b=node('button',text) as HTMLButtonElement;b.type='button';b.disabled=disabled;b.addEventListener('click',cb);return b;}
function row(title:string,desc:string,action:string,disabled:boolean,cb:()=>void):HTMLElement{
  const root=node('div',undefined,'row'),copy=node('div');copy.append(node('strong',title),node('small',desc));root.append(copy,button(action,disabled,cb));return root;
}
function mutate(fn:(s:Progress,t:number)=>Progress):void{const t=now();state=setAttended(state,t,true);state=advance(fn(state,t),t);save();render();schedule();}
function stopTimer():void{if(timer!==undefined)clearTimeout(timer);timer=undefined;}
function schedule():void{stopTimer();if(document.hidden||!state.cast)return;const remaining=state.cast.due-now();timer=setTimeout(tick,attended?Math.min(1000,Math.max(50,remaining)):Math.max(50,remaining));}
function tick():void{if(document.hidden){stopTimer();return;}const before=state;state=advance(state,now());if(before.rng!==state.rng||before.cast!==state.cast){save();render();}else renderClock();schedule();}
function attendance():void{if(document.hidden)online.stop();const active=!document.hidden&&document.hasFocus();if(active!==attended){attended=active;state=setAttended(state,now(),active);save();render();}document.body.classList.toggle('low-motion',reducedMotion());schedule();}
function fishPicture(fish: (typeof FISH)[number], known:boolean): SVGSVGElement {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 48 30');svg.setAttribute('aria-hidden','true');
  const shape=document.createElementNS(ns,'path');
  const silhouettes=[
    'M12 15Q25 2 42 14Q26 28 12 16L3 24V6Z',
    'M12 15Q23 5 44 15Q23 25 12 16L2 22V8Z',
    'M12 15Q24 0 40 9L44 15Q34 31 12 16L2 23V6Z',
    'M13 14Q20 1 31 8Q44 10 44 15Q31 28 13 17L2 25L7 15L2 5Z',
    'M12 15Q24 2 41 11L46 15L41 19Q24 28 12 16L2 23V7Z',
    'M8 15Q18 5 25 3L44 15L25 27L8 16L2 20V10Z',
    'M12 15Q18 3 29 5Q39 7 45 15Q39 24 29 25Q18 27 12 16L2 23L6 15L2 7Z',
    'M10 15Q18 5 30 8L38 3L45 13L41 16L46 20Q26 30 10 17L2 24L5 15L2 5Z',
  ];
  const index=FISH.filter(f=>f.island===fish.island).findIndex(f=>f.id===fish.id);
  shape.setAttribute('d',silhouettes[Math.max(0,index)%silhouettes.length]);
  shape.setAttribute('fill',known?fish.color:'#809399');
  svg.append(shape);
  if(known){
    const fin=document.createElementNS(ns,'path');
    fin.setAttribute('d','M20 11Q25 14 20 19Q29 18 28 15Q28 12 20 11Z');
    fin.setAttribute('fill','#ffffff');fin.setAttribute('opacity','.30');svg.append(fin);
    const eye=document.createElementNS(ns,'circle');eye.setAttribute('cx','37');eye.setAttribute('cy','13');eye.setAttribute('r','1.7');eye.setAttribute('fill','#233d45');svg.append(eye);
  }
  return svg;
}
function renderPanel():void{
  const panel=el('panel');panel.replaceChildren();
  for(const key of ['fish','rods','islands','book','decor','rank'])el('tab-'+key).setAttribute('aria-selected',String(tab===key));
  const head=(s:string)=>panel.append(node('h3',s));
  if(tab==='fish')return;
  if(tab==='rods'){
    head(tr('Fishing rods','Cần câu'));RODS.forEach((rod,i)=>{const own=i<=state.rod;panel.append(row(name(rod),tr('Tier ','Cấp ')+(i+1)+' · '+fmt(rod.cost)+' '+tr('coins','xu'),own?tr('Owned','Đã có'):tr('Buy','Mua'),own||i!==state.rod+1||!canUpgrade(state),()=>mutate(upgradeRod)));});
    head(tr('Bait · current island','Mồi · đảo hiện tại'));
    panel.append(button(tr('No bait','Không dùng mồi'),!state.selectedBait,()=>mutate(s=>selectBait(s,''))));
    BAITS.forEach((bait,i)=>{const stock=state.baitStock[baitKey(state.island,bait.id)]??0,cost=baitPrice(state.island,i);
      panel.append(row(name(bait),[tr('10% faster','Nhanh hơn 10%'),tr('Rare & epic ×1.5 weight','Hiếm & sử thi ×1,5'),tr('Legendary ×2 weight','Huyền thoại ×2')][i]+' · '+tr('Stock ','Kho ')+stock,fmt(cost)+' / 10',state.coins<cost,()=>mutate(s=>buyBait(s,i))));
      panel.append(button(state.selectedBait===bait.id?tr('Auto-use on','Đang tự dùng'):tr('Auto-use ','Tự dùng ')+name(bait),state.selectedBait===bait.id,()=>mutate(s=>selectBait(s,bait.id))));
    });
  }else if(tab==='islands'){
    ISLANDS.forEach((island,i)=>{const own=i<=state.unlocked;const req=own?tr('8 local species','8 loài cá riêng'):tr('Previous island: ','Đảo trước: ')+fmt(totalCatches(state,i-1))+'/'+fmt(island.catches)+' · '+speciesCount(state,i-1)+'/5 '+tr('species','loài')+' · '+tr('Rod ','Cần ')+(i+1);
      panel.append(row(name(island),req,i===state.island?tr('Here','Đang ở'):own?tr('Travel','Di chuyển'):fmt(island.cost),i===state.island||!canVisit(state,i),()=>mutate(s=>visitIsland(s,i))));});
  }else if(tab==='book'){
    head(tr('Sell settings','Cách bán cá'));const modes:Array<[SellMode,string]>=[['smart',tr('Keep first trophies','Giữ mẫu sử thi/huyền thoại')],['all',tr('Sell all','Bán tất cả')],['keep',tr('Keep all in bag','Giữ cá trong kho')]];
    for(const [mode,title] of modes)panel.append(button(title,state.sellMode===mode,()=>mutate(s=>setSellMode(s,mode))));
    panel.append(row(tr('Fish bag','Kho cá'),bagCount(state)+'/'+BAG_LIMIT,tr('Sell bag','Bán kho'),bagCount(state)===0,()=>mutate(s=>sellBag(s))));
    head(speciesCount(state)+'/48 '+tr('species discovered','loài đã khám phá')+' · '+state.trophies.length+' '+tr('trophies','mẫu trưng bày'));
    const grid=node('div',undefined,'fishgrid');for(const fish of FISH){const count=state.collection[fish.id]??0,card=node('div',undefined,'fishcell'+(!count?' locked':'')+(fish.rarity>=2?' rare':''));
      const icon=fishPicture(fish,count>0);card.title=name(ISLANDS[fish.island])+' · '+rarity(fish.rarity)+' · '+fmt(fish.coins);card.append(icon,node('div',count?name(fish):'???'),node('small',count?'×'+fmt(count)+(state.trophies.includes(fish.id)?' ★':''):rarity(fish.rarity)));grid.append(card);}panel.append(grid);
  }else if(tab==='decor'){
    head(tr('Decorate your fishing spot','Trang trí góc câu cá'));
    for(const item of COSMETICS.filter(c=>c.island===state.island)){const owned=state.owned.includes(item.id),equipped=state.equipped.includes(item.id);panel.append(row(name(item),owned?tr('Owned forever · cosmetic only','Sở hữu vĩnh viễn · không buff'):fmt(item.cost)+' '+tr('coins','xu'),equipped?tr('Remove','Tháo'):owned?tr('Equip','Trang bị'):tr('Buy','Mua'),!owned&&state.coins<item.cost,()=>mutate(s=>equipCosmetic(s,item.id))));}
    panel.append(row(tr('Offline progress','Câu khi thoát game'),tr('Up to 2 hours per absence','Tối đa 2 giờ mỗi đợt vắng mặt'),state.offline?tr('On','Bật'):tr('Off','Tắt'),false,()=>mutate(s=>({...s,offline:!s.offline}))));
    panel.append(row(tr('Low motion','Tiết kiệm hiệu ứng'),tr('Static artwork','Ảnh tĩnh'),saver?tr('On','Bật'):tr('Off','Tắt'),false,()=>{saver=!saver;document.body.classList.toggle('low-motion',reducedMotion());renderPanel();}));
  }else{
    head(tr('Personal records · offline','Kỷ lục cá nhân · offline'));panel.append(node('p',fmt(totalCatches(state))+' '+tr('fish caught','cá đã câu')+' · '+speciesCount(state)+'/48 '+tr('species','loài')));
        if(!online.available){panel.append(node('p',tr('Online service not connected.','Chưa kết nối dịch vụ online.')));return;}
    head(tr('Online fishing · optional','Săn cá online · tự nguyện'));
    if(online.error)panel.append(node('p',tr('Online unavailable: ','Online chưa khả dụng: ')+online.error));
    if(online.busy)panel.append(node('p',tr('Connecting…','Đang kết nối…')));
    panel.append(button(tr('Refresh events','Xem lịch săn cá'),online.busy,()=>{void online.refresh();}));
    if(!online.checked)return;
    if(!online.profile){
      panel.append(node('p',tr('Join using a nickname. Public ranking shows the nickname and score only. Online catches do not grant local coins.','Tham gia bằng biệt danh. Rank công khai chỉ hiển thị biệt danh và điểm. Cá online không cộng xu offline.')));
      const nick=document.createElement('input');nick.maxLength=24;nick.placeholder=tr('Nickname (3–24 characters)','Biệt danh (3–24 ký tự)');nick.value=nicknameDraft;nick.setAttribute('aria-label',nick.placeholder);
      nick.addEventListener('input',()=>{nicknameDraft=nick.value;});panel.append(nick);
      panel.append(button(tr('Join public ranking','Tham gia rank công khai'),online.busy,()=>{void online.setProfile(nicknameDraft,true);}));
      panel.append(button(tr('Join privately','Tham gia riêng tư'),online.busy,()=>{void online.setProfile(nicknameDraft,false);}));
      return;
    }
    panel.append(row(online.profile.nickname,online.profile.visible?tr('Public ranking','Rank công khai'):tr('Private profile','Hồ sơ riêng tư'),online.profile.visible?tr('Hide rank','Ẩn rank'):tr('Publish rank','Hiện rank'),online.busy||!!online.current,()=>{if(online.profile)void online.setProfile(online.profile.nickname,!online.profile.visible);}));
    panel.append(node('p',fmt(online.remaining)+'/30 '+tr('verified attempts remaining today (UTC)','lượt săn còn lại hôm nay (UTC)')));
    if(online.current){
      panel.append(row(name(ISLANDS[online.activeEvent?.island??state.island]),tr('Auto event fishing active','Đang tự săn cá sự kiện'),tr('Stop hunt','Dừng săn'),false,()=>online.stop()));
      if(online.last)panel.append(node('p',limitedName(online.last.species)+' · '+fmt(online.last.weightG)+' g · +'+online.last.points+' '+tr('points','điểm')+(online.last.serial!==null?' · #'+online.last.serial:'')));
    }
    if(!online.events.length)panel.append(node('p',tr('No scheduled events.','Chưa có lịch sự kiện.')));
    for(const e of online.events){
      const when=new Date(e.startsAt).toLocaleString(vi?'vi-VN':'en-US')+' – '+new Date(e.endsAt).toLocaleTimeString(vi?'vi-VN':'en-US',{hour:'2-digit',minute:'2-digit'});
      panel.append(row(limitedName(e.species),when+' · '+(e.probability*100).toLocaleString(vi?'vi-VN':'en-US')+'% · '+e.remaining+'/'+e.quota+' · '+tr('day ','ngày ')+e.dailyRemaining+'/'+e.dailyTotal,tr('Hunt','Săn cá'),online.busy||!!online.current||!online.isOpen(e)||online.remaining===0,()=>{void online.start(e);}));
    }
    head(tr('Leaderboard','Bảng xếp hạng'));
    const seasons=[...new Set(online.events.map(e=>e.seasonId))];
    if(!seasons.includes(rankSeason))rankSeason=seasons[0]??'';
    panel.append(button(tr('Season','Theo mùa'),online.busy||!rankSeason,()=>{void online.loadRank('season',0,rankSeason);}));
    panel.append(button(tr('Collection','Sưu tầm'),online.busy,()=>{void online.loadRank('collection');}));
    const select=document.createElement('select');select.setAttribute('aria-label',tr('Record species','Loài cá kỷ lục'));
    for(const fish of ['event-fish','moon-dragon','sea-phoenix','ancient-dragon']){const option=document.createElement('option');option.value=fish;option.textContent=limitedName(fish);select.append(option);}
    select.value=rankSpecies;select.addEventListener('change',()=>{rankSpecies=select.value;});panel.append(select);
    panel.append(button(tr('Weight record','Kỷ lục cân nặng'),online.busy,()=>{void online.loadRank('record',0,undefined,rankSpecies);}));
    for(const r of online.rank)panel.append(node('p','#'+r.rank+' · '+r.nickname+' · '+fmt(r.score)));
    if(online.self)panel.append(node('p',tr('Your position: ','Hạng của bạn: ')+'#'+online.self.rank+' · '+fmt(online.self.score)));
    panel.append(button(tr('Previous','Trang trước'),online.busy||online.page===0,()=>{void online.loadRank(online.rankType,online.page-1,rankSeason,rankSpecies);}));
    panel.append(button(tr('Next','Trang sau'),online.busy||online.page===4||online.rank.length<20,()=>{void online.loadRank(online.rankType,online.page+1,rankSeason,rankSpecies);}));
    head(tr('Limited collection','Sổ cá giới hạn'));
    panel.append(button(tr('Load collection','Xem cá đã sở hữu'),online.busy,()=>{void online.loadCollection();}));
    for(const item of online.collection)panel.append(node('p',limitedName(item.species)+' · #'+String(item.serial).padStart(3,'0')+'/'+String(item.total).padStart(3,'0')+' · '+new Date(item.capturedAt).toLocaleDateString()));
  }
}
function renderNotice():void{const first=notices[0];el('notice').hidden=!first;if(!first)return;const labels={permission:tr('Agent needs your approval','Agent cần bạn cấp quyền'),finished:tr('Agent finished its turn','Agent đã hoàn thành lượt'),error:tr('Agent encountered an error','Agent gặp lỗi'),stopped:tr('Agent stopped','Agent đã dừng')};label('notice-text',labels[first.kind]+(notices.length>1?' (+'+(notices.length-1)+')':''));label('open-notice',tr('Open chat','Mở chat'));el('dismiss-notice').hidden=first.kind==='permission';}
function renderClock():void{
    if(online.current){
    label('message',tr('Online event · auto hunt','Sự kiện online · tự săn cá'));
    el('meter').style.width='0%';el<HTMLButtonElement>('cast').disabled=true;
    label('cast',tr('Online hunt','Săn cá online'));el('scene').className='scene waiting';return;
  }
  const t=now(),cast=state.cast,remaining=cast?Math.max(0,cast.due-t):0,bite=!!cast&&cast.manual&&!cast.bonus&&remaining<=2500&&remaining>0;
  const status=state.resourcePaused?tr('Paused to prioritize your computer','Tạm dừng để ưu tiên tài nguyên cho máy'):bagCount(state)>=BAG_LIMIT?tr('Bag full — sell fish to resume','Kho đầy — bán cá để câu tiếp'):!cast?(state.auto?tr('Waiting for your return','Đang chờ bạn quay lại'):tr('Paused','Tạm dừng')):bite?tr('Bite! Reel in now','Cá cắn! Giật cần ngay'):cast.bonus?tr('Bonus locked','Đã nhận bonus'):cast.manual?tr('Wait for the float…','Chờ cá cắn…'):tr('Auto fishing','Pet đang tự câu');
  label('message',status+(cast?' · '+Math.ceil(remaining/1000)+'s':''));el('meter').style.width=cast?Math.max(0,Math.min(100,100*(t-cast.start)/(cast.due-cast.start)))+'%':'0%';
  const action=el<HTMLButtonElement>('cast');action.textContent=cast?.manual?(cast.bonus?tr('Well timed','Đã giật cần'):bite?tr('Reel in!','Giật cần!'):tr('Waiting…','Đang chờ…')):tr('Fish manually','Tự câu lượt này');action.disabled=state.resourcePaused||bagCount(state)>=BAG_LIMIT||!!(cast?.manual&&(!bite||cast.bonus));action.className='action'+(bite?' bite':'');el('scene').className='scene '+(bite?'bite':cast?'waiting':'idle');
}
function render():void{
  document.documentElement.lang=vi?'vi':'en';document.body.classList.toggle('low-motion',reducedMotion());label('pin',pinned?tr('Pinned','Đã ghim'):tr('Pin','Ghim'));el('pin').setAttribute('aria-pressed',String(pinned));
    const sceneIsland=online.activeEvent?.island??state.island;
  label('rod-name',online.current?tr('Event rod','Cần sự kiện'):name(RODS[state.rod]));label('coins',fmt(state.coins));label('coins-label',tr('coins','xu'));label('streak','Auto: '+(state.auto?tr('On','Bật'):tr('Off','Tắt')));label('island-name',name(ISLANDS[sceneIsland]));
  const last=FISH.find(f=>f.id===state.lastFish);label('best',online.current?(online.last?limitedName(online.last.species)+' +'+online.last.points+' '+tr('pts','điểm'):''):last?name(last)+(state.lastReward?' +'+fmt(state.lastReward):''):'');
    document.querySelectorAll('[data-biome]').forEach(layer=>layer.setAttribute('visibility',layer.getAttribute('data-biome')===String(sceneIsland)?'visible':'hidden'));
  document.getElementById('sky')?.setAttribute('fill',ISLANDS[sceneIsland].sky);document.getElementById('water')?.setAttribute('fill',ISLANDS[sceneIsland].water);document.getElementById('island-grass')?.setAttribute('fill',ISLANDS[sceneIsland].grass);
  for(const item of COSMETICS.filter(c=>c.island===state.island)){const target=document.getElementById('decor-'+item.slot);if(target){target.setAttribute('visibility',!online.current&&state.equipped.includes(item.id)?'visible':'hidden');target.setAttribute('fill',item.color);}}
  label('auto',online.current?tr('Stop hunt','Dừng săn'):state.auto?tr('Pause auto','Tạm dừng auto'):tr('Start auto','Bật tự câu'));label('tab-fish',tr('Fishing','Câu cá'));label('tab-rods','Shop');label('tab-islands',tr('Islands','Đảo'));label('tab-book',tr('Book','Sổ cá'));label('tab-decor',tr('Decor','Trang trí'));label('tab-rank','Rank');
  label('status',storageError?tr('Save unavailable — existing data is protected.','Không lưu được — dữ liệu cũ được giữ nguyên.'):tr('Local · No AI credits · ','Cục bộ · Không tốn token · ')+fmt(totalCatches(state))+' '+tr('fish caught','cá đã câu'));renderNotice();renderPanel();renderClock();
}
el('cast').addEventListener('click',()=>mutate(manualAction));el('auto').addEventListener('click',()=>{if(online.current)online.stop();else mutate((s,t)=>setAuto(s,t,!s.auto));});
for(const key of ['fish','rods','islands','book','decor','rank'] as const)el('tab-'+key).addEventListener('click',()=>{tab=key;mutate(s=>s);});
el('pin').addEventListener('click',()=>api?.command('pin'));el('minimize').addEventListener('click',()=>api?.command('minimize'));el('open-notice').addEventListener('click',()=>api?.command('open-notice'));el('dismiss-notice').addEventListener('click',()=>api?.command('dismiss-notice'));
document.addEventListener('visibilitychange',attendance);window.addEventListener('focus',attendance);window.addEventListener('blur',attendance);
window.addEventListener('pagehide',()=>{online.stop();stopTimer();state=setAttended(state,now(),false);save();document.removeEventListener('visibilitychange',attendance);window.removeEventListener('focus',attendance);window.removeEventListener('blur',attendance);},{once:true});
api?.onState(raw=>{if(!raw||typeof raw!=='object')return;const data=raw as {pinned?:unknown;language?:unknown;notices?:unknown;pressure?:unknown;onlineEpoch?:unknown};if(typeof data.onlineEpoch==='number'){if(onlineEpoch!==undefined&&onlineEpoch!==data.onlineEpoch){nicknameDraft='';online.reset();}onlineEpoch=data.onlineEpoch;}if(data.pressure==='normal'||data.pressure==='low-motion'||data.pressure==='paused'){pressure=data.pressure;if(pressure==='paused'&&(online.current||online.busy))online.stop();const next=setResourcePaused(state,now(),pressure==='paused'||!!online.current);if(next!==state){state=next;save();schedule();}document.body.classList.toggle('low-motion',reducedMotion());}if(typeof data.pinned==='boolean')pinned=data.pinned;if(typeof data.language==='string')vi=data.language.startsWith('vi');if(Array.isArray(data.notices))notices=data.notices.filter((item):item is Notice=>!!item&&typeof item==='object'&&['permission','finished','error','stopped'].includes(item.kind)).slice(0,20);if(!document.hidden)render();else renderNotice();});
state=setAttended(state,now(),attended);save();render();schedule();api?.command('ready');
