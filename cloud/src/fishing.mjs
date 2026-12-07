import {randomInt,randomUUID} from 'node:crypto';
export const SPECIES=Object.freeze({
 'moon-dragon':Object.freeze({island:4,name:'Nguyệt Long Ngư',chance:50,quota:60,bonus:30}),
 'sea-phoenix':Object.freeze({island:3,name:'Phượng Hoàng Hải',chance:10,quota:24,bonus:80}),
 'ancient-dragon':Object.freeze({island:5,name:'Thần Long Viễn Cổ',chance:2,quota:6,bonus:200}),
});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utcDay=date=>new Date(date).toISOString().slice(0,10);
const dateMs=v=>new Date(v).getTime();
const error=(status,message)=>{throw Object.assign(Error(message),{status});};
const validId=v=>typeof v==='string'&&UUID.test(v);
const keys=(input,allowed)=>{
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowed.includes(k)))error(400,'Invalid fishing input');
};
export function validateNickname(value){
 if(typeof value!=='string')error(400,'Invalid nickname');
 const n=value.normalize('NFC').trim();
 if(!/^[\p{L}\p{N}_ -]{3,24}$/u.test(n))error(400,'Invalid nickname');
 return n;
}
export function rollLimited(species,roll,eligible){
 return Object.hasOwn(SPECIES,species)&&Number.isInteger(roll)&&roll>=0&&roll<10000&&eligible&&roll<SPECIES[species].chance;
}
export function windowOpen(event,now){
 const t=dateMs(now);
 return Number.isFinite(t)&&dateMs(event.starts_at)<=t&&t<dateMs(event.ends_at)&&dateMs(event.season_start)<=t&&t<dateMs(event.season_end);
}
const first=result=>result.rows[0];
async function lockedAccount(client,owner){
 await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['fishing:'+owner]);
 return first(await client.query('SELECT nickname,visible FROM fishing_profiles WHERE owner_id=$1',[owner]));
}
const clock=async client=>first(await client.query('SELECT clock_timestamp() AS now')).now;
const eventSql='SELECT e.*,s.starts_at AS season_start,s.ends_at AS season_end,d.total,d.issued AS day_issued FROM fishing_events e JOIN fishing_seasons s ON s.id=e.season_id JOIN fishing_days d ON d.species=e.species AND d.event_day=e.event_day';
const publicEvent=e=>({id:e.id,seasonId:e.season_id,species:e.species,island:SPECIES[e.species].island,name:SPECIES[e.species].name,probability:SPECIES[e.species].chance/10000,startsAt:e.starts_at,endsAt:e.ends_at,remaining:Math.max(0,Math.min(e.quota-e.issued,e.total-e.day_issued)),quota:e.quota,dailyRemaining:e.total-e.day_issued,dailyTotal:e.total});
const publicCatch=r=>({species:r.species,weightG:r.weight_g,points:r.points,serial:r.serial,capturedAt:r.captured_at});
const sessionResult=s=>({sessionId:s.id,eventId:s.event_id,nextAt:s.next_at,expiresAt:s.expires_at});
const ensureProfile=p=>{if(!p)error(403,'Fishing opt-in required');};
async function dailyCount(client,owner,day){
 return first(await client.query('SELECT attempts FROM fishing_daily WHERE owner_id=$1 AND day=$2',[owner,day]))?.attempts??0;
}
export async function fishingRoute({path,method,owner,db,req,res,body,send,transaction,enabled=false,draw=randomInt}){
 if(!path.startsWith('/v1/fishing/'))return false;
 if(!enabled){send(res,503,{error:'Online fishing disabled'});return true;}
 const reply=(status,value)=>{send(res,status,value);return true;};
 if(path==='/v1/fishing/profile'&&method==='PUT'){
  const input=await body(req,1024);keys(input,['nickname','visible']);
  const nickname=validateNickname(input.nickname);
  if(typeof input.visible!=='boolean')error(400,'Choose ranking visibility');
  await transaction(async c=>{
   await lockedAccount(c,owner);
   await c.query('INSERT INTO fishing_profiles(owner_id,nickname,visible) VALUES($1,$2,$3) ON CONFLICT(owner_id) DO UPDATE SET nickname=EXCLUDED.nickname,visible=EXCLUDED.visible,updated_at=now()',[owner,nickname,input.visible]);
   if(!input.visible)await c.query('DELETE FROM fishing_sessions WHERE owner_id=$1',[owner]);
  });
  return reply(200,{nickname,visible:input.visible});
 }
 if(path==='/v1/fishing/events'&&method==='GET'){
  const now=await clock(db);
  const profile=first(await db.query('SELECT nickname,visible FROM fishing_profiles WHERE owner_id=$1',[owner]))??null;
  const events=await db.query(eventSql+' WHERE e.ends_at>$1 AND e.starts_at<$1::timestamptz+interval \'24 hours\' ORDER BY e.starts_at,e.species LIMIT 24',[now]);
  return reply(200,{serverTime:now,profile,remainingAttempts:30-await dailyCount(db,owner,utcDay(now)),events:events.rows.map(publicEvent)});
 }
 if(path==='/v1/fishing/session'&&method==='POST'){
  const input=await body(req,1024);keys(input,['eventId']);
  if(!validId(input.eventId))error(400,'Invalid event');
  const result=await transaction(async c=>{
   ensureProfile(await lockedAccount(c,owner));
   const now=await clock(c),t=dateMs(now);
   const current=first(await c.query('SELECT * FROM fishing_sessions WHERE owner_id=$1',[owner]));
   if(current&&dateMs(current.expires_at)>t){
    if(current.event_id===input.eventId)return sessionResult(current);
    error(409,'Another fishing session is active');
   }
   const e=first(await c.query(eventSql+' WHERE e.id=$1',[input.eventId]));
   if(!e||!windowOpen(e,now)||t+60000>=dateMs(e.ends_at)||t+60000>=dateMs(e.season_end))error(409,'Event unavailable');
   if(await dailyCount(c,owner,utcDay(now))>=30)error(409,'Daily fishing limit reached');
   const next=new Date(t+60000),expires=new Date(Math.min(t+300000,dateMs(e.ends_at),dateMs(e.season_end)));
   const s=first(await c.query('INSERT INTO fishing_sessions(owner_id,id,event_id,next_at,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id) DO UPDATE SET id=EXCLUDED.id,event_id=EXCLUDED.event_id,next_at=EXCLUDED.next_at,expires_at=EXCLUDED.expires_at RETURNING *',[owner,randomUUID(),e.id,next,expires]));
   return sessionResult(s);
  });
  return reply(200,result);
 }
 if(path==='/v1/fishing/session'&&method==='DELETE'){
  const input=await body(req,1024);keys(input,['sessionId']);
  if(!validId(input.sessionId))error(400,'Invalid session');
  await transaction(async c=>{await lockedAccount(c,owner);await c.query('DELETE FROM fishing_sessions WHERE owner_id=$1 AND id=$2',[owner,input.sessionId]);});
  return reply(200,{ok:true});
 }
 if(path==='/v1/fishing/claim'&&method==='POST'){
  const input=await body(req,1024);keys(input,['sessionId','requestId']);
  if(!validId(input.sessionId)||!validId(input.requestId))error(400,'Invalid claim');
  const result=await transaction(async c=>{
   ensureProfile(await lockedAccount(c,owner));
   const prior=first(await c.query('SELECT * FROM fishing_catches WHERE owner_id=$1 AND request_id=$2',[owner,input.requestId]));
   if(prior){
    if(prior.session_id!==input.sessionId)error(409,'Claim identity mismatch');
    const active=first(await c.query('SELECT * FROM fishing_sessions WHERE owner_id=$1 AND id=$2',[owner,input.sessionId]));
    return {catch:publicCatch(prior),session:active?sessionResult(active):null,replayed:true};
   }
   const now=await clock(c),t=dateMs(now),day=utcDay(now);
   const s=first(await c.query('SELECT * FROM fishing_sessions WHERE owner_id=$1 AND id=$2',[owner,input.sessionId]));
   if(!s||t>=dateMs(s.expires_at))error(409,'Fishing session expired');
   if(t<dateMs(s.next_at))error(409,'Cast not ready');
   const e=first(await c.query(eventSql+' WHERE e.id=$1',[s.event_id]));
   if(!e||!windowOpen(e,now))error(409,'Event ended');
   const consumed=first(await c.query('INSERT INTO fishing_daily(owner_id,day,attempts) VALUES($1,$2,1) ON CONFLICT(owner_id,day) DO UPDATE SET attempts=fishing_daily.attempts+1 WHERE fishing_daily.attempts<30 RETURNING attempts',[owner,day]));
   if(!consumed)error(409,'Daily fishing limit reached');
   let species='event-fish',serial=null,points=1;
   if(rollLimited(e.species,draw(10000),true)){
    const owned=first(await c.query('SELECT 1 FROM fishing_limited WHERE owner_id=$1 AND season_id=$2 AND species=$3',[owner,e.season_id,e.species]));
    if(!owned){
     // Global lock order is day first, then window. All issuance and scoring commit together.
     const supply=first(await c.query('SELECT total,issued FROM fishing_days WHERE species=$1 AND event_day=$2 FOR UPDATE',[e.species,e.event_day]));
     if(supply&&supply.issued<supply.total){
      const window=first(await c.query('UPDATE fishing_events SET issued=issued+1 WHERE id=$1 AND issued<quota RETURNING issued',[e.id]));
      if(window){
       const issued=first(await c.query('UPDATE fishing_days SET issued=issued+1 WHERE species=$1 AND event_day=$2 AND issued<total RETURNING issued,total',[e.species,e.event_day]));
       if(!issued)error(409,'Quota conflict');
       species=e.species;serial=issued.issued;points+=SPECIES[species].bonus;
       await c.query('INSERT INTO fishing_limited(owner_id,season_id,species,event_day,serial,total,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[owner,e.season_id,species,e.event_day,serial,issued.total,now]);
      }
     }
    }
   }
   const weight=draw(100,10001);
   const captured=first(await c.query('INSERT INTO fishing_catches(owner_id,request_id,session_id,event_id,season_id,day,species,weight_g,points,serial,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[owner,input.requestId,s.id,e.id,e.season_id,day,species,weight,points,serial,now]));
   await c.query('INSERT INTO fishing_scores(owner_id,season_id,points,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,season_id) DO UPDATE SET points=fishing_scores.points+EXCLUDED.points,updated_at=EXCLUDED.updated_at',[owner,e.season_id,points,now]);
   const next=new Date(t+60000),expires=new Date(Math.min(t+300000,dateMs(e.ends_at),dateMs(e.season_end)));
   let session=null;
   if(consumed.attempts>=30||dateMs(next)>=dateMs(expires))await c.query('DELETE FROM fishing_sessions WHERE owner_id=$1',[owner]);
   else session=sessionResult(first(await c.query('UPDATE fishing_sessions SET next_at=$2,expires_at=$3 WHERE owner_id=$1 RETURNING *',[owner,next,expires])));
   return {catch:publicCatch(captured),session,replayed:false};
  });
  return reply(200,result);
 }
 if(path==='/v1/fishing/collection'&&method==='GET'){
  const result=await db.query('SELECT season_id AS "seasonId",species,event_day AS "eventDay",serial,total,captured_at AS "capturedAt" FROM fishing_limited WHERE owner_id=$1 ORDER BY captured_at DESC LIMIT 300',[owner]);
  return reply(200,{items:result.rows});
 }
 if(path==='/v1/fishing/rank'&&method==='GET'){
  const params=new URL(req.url,'http://localhost').searchParams;
  const type=params.get('type')??'season',page=Number(params.get('page')??'0');
  if(!['season','collection','record'].includes(type)||!Number.isInteger(page)||page<0||page>4)error(400,'Invalid ranking query');
  let source,values;
  if(type==='season'){
   const season=params.get('seasonId');
   if(!validId(season))error(400,'Season required');
   source='SELECT owner_id,points AS score,updated_at AS achieved FROM fishing_scores WHERE season_id=$1';values=[season];
  }else if(type==='collection'){
   const season=params.get('seasonId');
   if(season&&!validId(season))error(400,'Invalid season');
   source='SELECT owner_id,count(DISTINCT species)::int AS score,max(captured_at) AS achieved FROM fishing_limited'+(season?' WHERE season_id=$1':'')+' GROUP BY owner_id';values=season?[season]:[];
  }else{
   const species=params.get('species');
   if(species!=='event-fish'&&!Object.hasOwn(SPECIES,species??''))error(400,'Species required');
   source='SELECT owner_id,max(weight_g)::int AS score,min(captured_at) AS achieved FROM fishing_catches WHERE species=$1 GROUP BY owner_id';values=[species];
  }
  // owner id stays internal. Ties display the same rank; only opt-in profiles participate.
  const base='WITH scores AS ('+source+'), ranked AS (SELECT p.owner_id,p.nickname,s.score,s.achieved,rank() OVER (ORDER BY s.score DESC)::int AS rank FROM scores s JOIN fishing_profiles p ON p.owner_id=s.owner_id WHERE p.visible=true)';
  const offset=values.length+1;
  const items=await db.query(base+' SELECT nickname,score,rank FROM ranked ORDER BY score DESC,achieved,owner_id LIMIT 20 OFFSET $'+offset,[...values,page*20]);
  const self=first(await db.query(base+' SELECT nickname,score,rank FROM ranked WHERE owner_id=$'+offset,[...values,owner]))??null;
  return reply(200,{type,page,items:items.rows,self});
 }
 return reply(404,{error:'Fishing route not found'});
}
