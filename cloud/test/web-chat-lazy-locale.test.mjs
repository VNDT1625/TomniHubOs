import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createLazyPlatform,viState,viError,viCancellation,viLocalConnection,viEmpty,cloudSendAllowed} from '../web/chat-workspace.js';
test('lazy module single flight, latest session, no eager import and one initialization',async()=>{
 let loads=0,init=0,resolve;const states=[];
 const lazy=createLazyPlatform(()=>{loads++;return new Promise(r=>{resolve=r;});});
 lazy.setSession('first');assert.equal(loads,0);
 const a=lazy.ensure(),b=lazy.ensure();assert.equal(a,b);await Promise.resolve();assert.equal(loads,1);
 lazy.setSession('');resolve({initPlatform(){init++;},setPlatformSession(value,opts){states.push([value,opts]);}});
 await a;assert.equal(init,1);assert.equal(states[0][0],'');assert.equal(states[0][1].preserveDrafts,false);
 lazy.setSession('second');await lazy.ensure();assert.equal(loads,1);assert.equal(states[1][0],'second');
});
test('failed lazy import is retryable and initial signed-in drafts are retained',async()=>{
 let n=0;const states=[];
 const lazy=createLazyPlatform(async()=>{if(++n===1)throw Error('offline');return {initPlatform(){},setPlatformSession:(...args)=>states.push(args)};});
 lazy.setSession('fixture');await assert.rejects(lazy.ensure(),/offline/);assert.equal(lazy.ready(),false);
 await lazy.ensure();assert.equal(lazy.ready(),true);assert.deepEqual(states,[['fixture',{preserveDrafts:true}]]);
});
test('Vietnamese labels preserve API state and unknown values; errors do not expose unknown raw text',()=>{
 assert.equal(viState('cancel_requested'),'Đã yêu cầu dừng');assert.equal(viState('exhausted'),'Hết hạn mức');assert.equal(viState('custom-id'),'custom-id');
 assert.match(viCancellation({job:{state:'cancel_requested'},rejected:false}),/Chưa xác nhận đã dừng/);
 assert.match(viCancellation({job:{state:'cancelled'},rejected:false}),/xác nhận đã hủy/);
 assert.match(viError(Error('Sign in again.')), /đăng nhập lại/);
 assert(!viError(Error('unknown secret fixture')).includes('unknown secret'));
 assert.match(viLocalConnection({label:'No approved Local Agent channel'}),/Chưa có kênh/);
 assert.equal(viEmpty('records'),'Không có bản ghi.');
});
test('Cloud send gating honors exhausted and active jobs, but lets backend decide when allowance is unavailable',()=>{
 const allowance={configured:true,state:'trial',remainingSeconds:60,activeTasks:0};
 assert.equal(cloudSendAllowed(true,allowance),true);
 assert.equal(cloudSendAllowed(false,allowance),false);
 assert.equal(cloudSendAllowed(true,{...allowance,state:'exhausted'}),false);
 assert.equal(cloudSendAllowed(true,{...allowance,remainingSeconds:0}),false);
 assert.equal(cloudSendAllowed(true,{...allowance,activeTasks:1}),false);
 assert.equal(cloudSendAllowed(true,{...allowance,state:'trial-available',remainingSeconds:0}),true);
 assert.equal(cloudSendAllowed(true,null),true);
});
test('HTML is Vietnamese and translated options retain original API values; platform is dynamically imported',async()=>{
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8'),hub=await readFile(new URL('../web/hub.js',import.meta.url),'utf8');
 assert.match(html,/<html lang="vi">/);assert.match(html,/<option value="desktop">Máy tính<\/option>/);assert.match(html,/<option value="note">Ghi chú<\/option>/);
 assert.match(html,/<option value="local-agent">Local Agent \(đã cấp quyền\)<\/option>/);
 assert.match(hub,/import\('\.\/screen-workspace\.js'\)/);assert.doesNotMatch(hub,/from '\.\/platform\.js'/);
});
