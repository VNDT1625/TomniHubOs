/** UI state for optional online fishing. No network access except the Main IPC port. */
export type FishingEvent={id:string;seasonId:string;species:string;island:number;name:string;probability:number;startsAt:string;endsAt:string;remaining:number;quota:number;dailyRemaining:number;dailyTotal:number};
type Session={sessionId:string;eventId:string;nextAt:string;expiresAt:string};
type Profile={nickname:string;visible:boolean};
type RankRow={nickname:string;score:number;rank:number};
type Catch={species:string;weightG:number;points:number;serial:number|null;capturedAt:string};
type Limited={species:string;serial:number;total:number;capturedAt:string};
type Result={ok:true;data:unknown}|{ok:false;code:string};
type Port=(operation:string,input:Record<string,unknown>)=>Promise<unknown>;
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const integer=(v:unknown,max=1000000):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=max;
const date=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const species=(v:unknown):v is string=>typeof v==='string'&&['moon-dragon','sea-phoenix','ancient-dragon','event-fish'].includes(v);
const profile=(v:unknown):v is Profile=>{const p=obj(v);return typeof p.nickname==='string'&&p.nickname.length<=48&&typeof p.visible==='boolean';};
const event=(v:unknown):v is FishingEvent=>{const e=obj(v);return uuid(e.id)&&uuid(e.seasonId)&&species(e.species)&&integer(e.island,5)&&typeof e.name==='string'&&e.name.length<=80&&typeof e.probability==='number'&&e.probability>=0&&e.probability<=1&&date(e.startsAt)&&date(e.endsAt)&&integer(e.remaining)&&integer(e.quota)&&integer(e.dailyRemaining)&&integer(e.dailyTotal);};
const session=(v:unknown):v is Session=>{const s=obj(v);return uuid(s.sessionId)&&uuid(s.eventId)&&date(s.nextAt)&&date(s.expiresAt);};
const caught=(v:unknown):v is Catch=>{const c=obj(v);return species(c.species)&&integer(c.weightG,100000)&&integer(c.points,201)&&(c.serial===null||integer(c.serial))&&date(c.capturedAt);};
const rankRow=(v:unknown):v is RankRow=>{const r=obj(v);return typeof r.nickname==='string'&&r.nickname.length<=48&&integer(r.score)&&integer(r.rank,100000000);};
const limited=(v:unknown):v is Limited=>{const c=obj(v);return species(c.species)&&integer(c.serial)&&integer(c.total)&&date(c.capturedAt);};
export class FishingOnline {
  events:FishingEvent[]=[];
  profile:Profile|null=null;
  remaining=0;
  checked=false;
  busy=false;
  error='';
  current:Session|null=null;
  activeEvent:FishingEvent|null=null;
  last:Catch|null=null;
  rank:RankRow[]=[];
  self:RankRow|null=null;
  collection:Limited[]=[];
  page=0;
  rankType:'season'|'collection'|'record'='season';
  private epoch=0;
  private clockOffset=0;
  private timer:ReturnType<typeof setTimeout>|undefined;
  constructor(private port:Port|undefined,private changed:()=>void,private allowed:()=>boolean){}
  get available():boolean{return !!this.port;}
  serverNow():number{return Date.now()+this.clockOffset;}
  isOpen(e:FishingEvent):boolean{return Date.parse(e.startsAt)<=this.serverNow()&&this.serverNow()<Date.parse(e.endsAt);}
  private async call(op:string,input:Record<string,unknown>):Promise<Result>{
    try{
      const r=obj(await this.port?.(op,input));
      if(r.ok===true)return {ok:true,data:r.data};
      return {ok:false,code:typeof r.code==='string'?r.code:'UNAVAILABLE'};
    }catch{return {ok:false,code:'UNAVAILABLE'};}
  }
  private async action(op:string,input:Record<string,unknown>,apply:(data:unknown)=>boolean):Promise<boolean>{
    if(this.busy||!this.port||!this.allowed())return false;
    const epoch=this.epoch;this.busy=true;this.error='';this.changed();
    const result=await this.call(op,input);
    if(epoch!==this.epoch)return false;
    this.busy=false;
    if(result.ok===false){this.error=result.code;this.changed();return false;}
    if(!apply(result.data)){this.error='INVALID_RESPONSE';this.changed();return false;}
    this.changed();return true;
  }
  refresh():Promise<boolean>{
        return this.action('events',{},data=>{
      const d=obj(data);
            const events=d.events,prof=d.profile,serverTime=d.serverTime,remainingAttempts=d.remainingAttempts;
      if(!Array.isArray(events)||events.length>24||!events.every(event)||!date(serverTime)||!integer(remainingAttempts,30))return false;
      let profileValue:Profile|null;
      if(prof===null)profileValue=null;
      else if(profile(prof))profileValue=prof;
      else return false;
      this.checked=true;this.events=events;this.profile=profileValue;this.remaining=remainingAttempts;this.clockOffset=Date.parse(serverTime)-Date.now();return true;
    });
  }
  setProfile(nickname:string,visible:boolean):Promise<boolean>{
    return this.action('profile',{nickname,visible},data=>{if(!profile(data))return false;this.profile=data;if(!visible){this.rank=[];this.self=null;}return true;});
  }
  async start(e:FishingEvent):Promise<boolean>{
    if(this.current||!this.profile||!this.isOpen(e)||this.remaining<=0)return false;
    const ok=await this.action('start',{eventId:e.id},data=>{
      if(!session(data)||data.eventId!==e.id)return false;
      this.current=data;this.activeEvent=e;this.last=null;return true;
    });
    if(ok)this.arm();
    return ok;
  }
  private arm():void{
    this.disarm();
    if(!this.current||!this.allowed()){this.stop();return;}
    const delay=Math.max(1500,Date.parse(this.current.nextAt)-this.serverNow()+1200);
    if(this.serverNow()+delay>=Date.parse(this.current.expiresAt)){this.stop();return;}
    this.timer=setTimeout(()=>{void this.claim();},delay);
  }
  private disarm():void{if(this.timer!==undefined)clearTimeout(this.timer);this.timer=undefined;}
  private async claim():Promise<void>{
    if(!this.current||!this.allowed()){this.stop();return;}
    if(this.busy){this.timer=setTimeout(()=>{void this.claim();},2000);return;}
    const epoch=this.epoch,sessionId=this.current.sessionId,requestId=crypto.randomUUID();
        const apply=(data:unknown):boolean=>{
            const d=obj(data);const catchValue=d.catch,sess=d.session;
      if(!caught(catchValue))return false;
      let sessionValue:Session|null;
      if(sess===null)sessionValue=null;
      else if(session(sess))sessionValue=sess;
      else return false;
      if(sessionValue&&sessionValue.sessionId!==sessionId)return false;
      this.last=catchValue;this.current=sessionValue;this.remaining=Math.max(0,this.remaining-1);
      if(catchValue.serial!==null&&this.activeEvent){this.activeEvent={...this.activeEvent,remaining:Math.max(0,this.activeEvent.remaining-1),dailyRemaining:Math.max(0,this.activeEvent.dailyRemaining-1)};}
      return true;
    };
    let ok=await this.action('claim',{sessionId,requestId},apply);
    if(epoch!==this.epoch)return;
    // One retry of the SAME receipt after an ambiguous network failure. Never reroll.
    if(!ok&&this.error==='UNAVAILABLE'&&this.allowed()){
      this.timer=setTimeout(()=>{void this.retryClaim(epoch,sessionId,requestId,apply);},2000);return;
    }
    if(ok&&this.current)this.arm();
    else this.endLocal();
  }
  private async retryClaim(epoch:number,sessionId:string,requestId:string,apply:(d:unknown)=>boolean):Promise<void>{
    if(epoch!==this.epoch||!this.allowed())return;
    const ok=await this.action('claim',{sessionId,requestId},apply);
    if(epoch!==this.epoch)return;
    if(ok&&this.current)this.arm();else this.endLocal();
  }
  private endLocal():void{this.disarm();this.current=null;this.activeEvent=null;this.changed();}
  stop():void{
    const sessionId=this.current?.sessionId;
    this.epoch++;this.busy=false;this.endLocal();
    // Best effort only. If hidden, busy or disconnected, the server lease expires.
    if(sessionId&&this.port)void this.call('stop',{sessionId});
  }
  reset():void{this.stop();this.events=[];this.profile=null;this.checked=false;this.remaining=0;this.rank=[];this.self=null;this.collection=[];this.last=null;this.error='';this.changed();}
  loadRank(type:'season'|'collection'|'record',page=0,seasonId?:string,fish='event-fish'):Promise<boolean>{
    const input:Record<string,unknown>={type,page};
    if(type==='season'){if(!seasonId)return Promise.resolve(false);input.seasonId=seasonId;}
    if(type==='record')input.species=fish;
        return this.action('rank',input,data=>{
            const d=obj(data);const items=d.items,self=d.self;
      if(!Array.isArray(items)||items.length>20||!items.every(rankRow))return false;
      let selfValue:RankRow|null;
      if(self===null)selfValue=null;
      else if(rankRow(self))selfValue=self;
      else return false;
      this.rankType=type;this.page=page;this.rank=items;this.self=selfValue;return true;
    });
  }
  loadCollection():Promise<boolean>{
    return this.action('collection',{},data=>{const d=obj(data);if(!Array.isArray(d.items)||d.items.length>300||!d.items.every(limited))return false;this.collection=d.items;return true;});
  }
}
