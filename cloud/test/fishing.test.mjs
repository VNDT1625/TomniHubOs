import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertDisposableDatabaseUrl} from './disposable-database-url.mjs';
import {fishingRoute,rollLimited,validateNickname,windowOpen,SPECIES} from '../src/fishing.mjs';

test('limited rates are exact and do not increase when unavailable',()=>{
 for(const [species,cfg] of Object.entries(SPECIES)){
  let count=0;for(let i=0;i<10000;i++)if(rollLimited(species,i,true))count++;
  assert.equal(count,cfg.chance);assert.equal(rollLimited(species,0,false),false);
 }
 assert.equal(rollLimited('constructor',0,true),false);
});
test('event windows and seasons are start-inclusive and end-exclusive',()=>{
 const e={starts_at:'2026-12-04T00:00:00Z',ends_at:'2026-12-04T02:00:00Z',season_start:'2026-12-01T00:00:00Z',season_end:'2026-12-31T00:00:00Z'};
 assert.equal(windowOpen(e,e.starts_at),true);assert.equal(windowOpen(e,e.ends_at),false);
 assert.equal(windowOpen(e,'invalid'),false);
 assert.equal(windowOpen({...e,season_end:e.starts_at},e.starts_at),false);
});
test('nickname validation and disabled routes',async()=>{
 assert.equal(validateNickname('  Cá Mập  '),'Cá Mập');
 for(const value of ['<script>','a@b.com','ab',null,'a'.repeat(25)])assert.throws(()=>validateNickname(value),{status:400});
 let result;
 const handled=await fishingRoute({path:'/v1/fishing/events',method:'GET',send:(_,status,value)=>{result={status,value};}});
 assert.equal(handled,true);assert.equal(result.status,503);
 assert.equal(await fishingRoute({path:'/v1/unrelated',enabled:true}),false);
});
test('client cannot provide points, fish, RNG, timestamp or owner fields',async()=>{
 await assert.rejects(fishingRoute({path:'/v1/fishing/claim',method:'POST',enabled:true,body:async()=>({sessionId:randomUUID(),requestId:randomUUID(),points:201,species:'ancient-dragon'})}),{status:400});
 await assert.rejects(fishingRoute({path:'/v1/fishing/session',method:'POST',enabled:true,body:async()=>({eventId:randomUUID(),clock:0})}),{status:400});
});
const url=process.env.TOMNY_CLOUD_TEST_DATABASE_URL;
test('PostgreSQL: two accounts competing for last fish, replay, multi-device, hidden rank, daily limit', {skip:!url,timeout:30000},async()=>{
     assertDisposableDatabaseUrl(url);
  const pool=new pg.Pool({connectionString:url,max:4,connectionTimeoutMillis:5000});
 const schema='fishing_test_'+randomUUID().replaceAll('-','');
 const admin=await pool.connect();
 const owner=randomUUID(),other=randomUUID(),season=randomUUID(),event=randomUUID(),secondEvent=randomUUID();
 let created=false;
 const use=async fn=>{const c=await pool.connect();try{await c.query('SET search_path TO '+schema);return await fn(c);}finally{await c.query('RESET search_path');c.release();}};
 const transaction=fn=>use(async c=>{await c.query('BEGIN');try{const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}});
 const db={query:(...args)=>use(c=>c.query(...args))};
 const invoke=async(actor,path,method,input={})=>{
  let result;await fishingRoute({path:path.split('?')[0],method,owner:actor,db,req:{url:path},res:{},body:async()=>input,send:(_,status,value)=>{result={status,value};},transaction,enabled:true,draw:(a,b)=>b===undefined?0:a});
  return result.value;
 };
 try{
  await admin.query('CREATE SCHEMA '+schema);created=true;
  await admin.query('SET search_path TO '+schema);
  await admin.query(await readFile(new URL('../migrations/007_fishing.sql',import.meta.url),'utf8'));
  await admin.query("INSERT INTO fishing_seasons VALUES($1,now()-interval '1 day',now()+interval '29 days')",[season]);
  await admin.query("INSERT INTO fishing_days(species,event_day,total) VALUES('moon-dragon',CURRENT_DATE,1),('sea-phoenix',CURRENT_DATE,24)");
  await admin.query("INSERT INTO fishing_events(id,season_id,species,event_day,starts_at,ends_at,quota) VALUES($1,$2,'moon-dragon',CURRENT_DATE,now()-interval '10 minutes',now()+interval '40 minutes',1),($3,$2,'sea-phoenix',CURRENT_DATE,now()-interval '10 minutes',now()+interval '40 minutes',8)",[event,season,secondEvent]);
  await invoke(owner,'/v1/fishing/profile','PUT',{nickname:'First',visible:true});
  await invoke(other,'/v1/fishing/profile','PUT',{nickname:'Other',visible:true});
  const a=await invoke(owner,'/v1/fishing/session','POST',{eventId:event});
  const b=await invoke(other,'/v1/fishing/session','POST',{eventId:event});
  assert.equal((await invoke(owner,'/v1/fishing/session','POST',{eventId:event})).sessionId,a.sessionId);
  await assert.rejects(invoke(owner,'/v1/fishing/session','POST',{eventId:secondEvent}),{status:409});
  const inputA={sessionId:a.sessionId,requestId:randomUUID()},inputB={sessionId:b.sessionId,requestId:randomUUID()};
  await assert.rejects(invoke(owner,'/v1/fishing/claim','POST',inputA),{status:409});
  await assert.rejects(invoke(other,'/v1/fishing/claim','POST',inputA),{status:409});
  await admin.query("UPDATE fishing_sessions SET next_at=now()-interval '1 second'");
  const catches=await Promise.all([invoke(owner,'/v1/fishing/claim','POST',inputA),invoke(other,'/v1/fishing/claim','POST',inputB)]);
  assert.equal(catches.filter(r=>r.catch.serial===1).length,1);
  assert.equal(catches.filter(r=>r.catch.species==='event-fish').length,1);
  assert.equal((await admin.query('SELECT issued FROM fishing_days WHERE species=$1',['moon-dragon'])).rows[0].issued,1);
  const retry=await invoke(owner,'/v1/fishing/claim','POST',inputA);
  assert.equal(retry.replayed,true);assert.deepEqual(retry.catch,catches[0].catch);
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM fishing_catches')).rows[0].n,2);
  const rank=await invoke(owner,'/v1/fishing/rank?type=season&seasonId='+season,'GET');
  assert.equal(rank.items.length,2);assert.equal(rank.items[0].score,31);assert.equal('owner_id' in rank.items[0],false);
  await invoke(other,'/v1/fishing/profile','PUT',{nickname:'Other',visible:false});
  assert.equal((await invoke(owner,'/v1/fishing/rank?type=season&seasonId='+season,'GET')).items.length,1);
  await admin.query("UPDATE fishing_daily SET attempts=30 WHERE owner_id=$1",[owner]);
  await admin.query("UPDATE fishing_sessions SET next_at=now()-interval '1 second' WHERE owner_id=$1",[owner]);
  await assert.rejects(invoke(owner,'/v1/fishing/claim','POST',{sessionId:a.sessionId,requestId:randomUUID()}),{status:409});
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM fishing_catches')).rows[0].n,2);
  const collections=await Promise.all([invoke(owner,'/v1/fishing/collection','GET'),invoke(other,'/v1/fishing/collection','GET')]);
  assert.equal(collections.reduce((n,x)=>n+x.items.length,0),1);
 }finally{
  if(created){await admin.query('RESET search_path');await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
  admin.release();await pool.end();
 }
});
