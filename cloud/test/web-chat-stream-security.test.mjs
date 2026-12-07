import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createJobEventParser,createJobStream,validApiPath,safeHttpsOrigin,plainTextNode,requestChatJson} from '../web/chat-workspace.js';
const conversation='11111111-1111-4111-8111-111111111111',job='33333333-3333-4333-8333-333333333333';
const frame=(id,payload={},crlf=false)=>['id: '+id,'event: job','data: '+JSON.stringify({conversationId:conversation,jobId:job,state:'running',partialResult:'hello',...payload}),'',''].join(crlf?'\r\n':'\n');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function clock(){const timers=new Map();let seq=0;return {timers,schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},unschedule:id=>timers.delete(id),fire(ms){const found=[...timers].find(([,v])=>v.ms===ms);assert(found,'missing timer '+ms);timers.delete(found[0]);found[1].fn();}}}
test('SSE parser supports split chunks, CRLF, duplicate/replayed IDs, rejects foreign conversation and invalid events',()=>{
 const events=[],p=createJobEventParser(conversation,e=>events.push(e));
 const s=frame(1,{},true);p.push(s.slice(0,17));p.push(s.slice(17));p.push(frame(1));p.push(frame(2,{conversationId:job}));p.push(frame(3,{state:'fake'}));p.push(frame(4,{partialResult:'<img src=x onerror=alert(1)>'}));
 assert.deepEqual(events.map(e=>e.sequence),[1,4]);assert.equal(p.cursor(),4);
 assert.equal(events[1].partialResult,'<img src=x onerror=alert(1)>');
 assert.throws(()=>p.push('x'.repeat(1048577)),/too large/);
});
test('missing endpoint falls back without retry or credentials in URL',async()=>{
 const c=clock(),calls=[],modes=[];
 const stream=createJobStream({...c,onEvent:()=>assert.fail(),onMode:m=>modes.push(m),request:async(path,opts)=>{calls.push({path,opts});return new Response('',{status:404})}});
 stream.sync(conversation,'fixture-access',true);await tick();stream.sync(conversation,'fixture-access',true);await tick();
 assert.equal(calls.length,1);assert.equal(stream.mode(),'polling');assert.equal(c.timers.size,0);
 assert.equal(calls[0].path,'/v1/headless/jobs/'+conversation+'/events');
 assert.equal(calls[0].opts.headers.Authorization,'Bearer fixture-access');
 assert.equal(calls[0].opts.redirect,'error');assert.equal(calls[0].opts.credentials,'omit');assert.equal(calls[0].opts.cache,'no-store');stream.stop();
});
test('SSE reconnect resumes cursor, deduplicates replay, stops on logout',async()=>{
 const c=clock(),calls=[],events=[];
 const stream=createJobStream({...c,onEvent:e=>events.push(e),request:async(path,opts)=>{calls.push(opts);return new Response(calls.length===1?frame(1):frame(1)+frame(2),{headers:{'content-type':'text/event-stream; charset=utf-8'}})}});
 stream.sync(conversation,'fixture-access',true);await tick();
 assert.equal(stream.mode(),'polling');assert.equal(events.length,1);c.fire(2000);await tick();
 assert.equal(calls[1].headers['Last-Event-ID'],'1');assert.deepEqual(events.map(e=>e.sequence),[1,2]);stream.stop();assert.equal(c.timers.size,0);
});
test('stream 401 stops reconnect; wrong media type falls back; transient errors back off',async()=>{
 for(const code of [401,200]){
  const c=clock();let auth=0;const stream=createJobStream({...c,onEvent:()=>assert.fail(),onAuth:()=>auth++,request:async()=>new Response('{}',{status:code,headers:{'content-type':'application/json'}})});
  stream.sync(conversation,'fixture-access',true);await tick();assert.equal(auth,code===401?1:0);assert.equal(c.timers.size,0);stream.stop();
 }
 const c=clock();let calls=0;const stream=createJobStream({...c,onEvent:()=>{},request:async()=>{calls++;return new Response('',{status:503})}});
 stream.sync(conversation,'fixture-access',true);await tick();c.fire(2000);await tick();c.fire(4000);await tick();assert.equal(calls,3);stream.stop();assert.equal(c.timers.size,0);
});
test('switch conversation and stop abort old stream and discard late events',async()=>{
 const c=clock(),events=[],signals=[];let finish;
 const stream=createJobStream({...c,onEvent:e=>events.push(e),request:async(path,opts)=>{signals.push(opts.signal);if(signals.length===1)return new Promise(resolve=>{finish=resolve});return new Response('',{status:404})}});
 stream.sync(conversation,'fixture-access',true);stream.sync(job,'fixture-access',true);assert(signals[0].aborted);
 finish(new Response(frame(1),{headers:{'content-type':'text/event-stream'}}));await tick();assert.deepEqual(events,[]);stream.stop();
});
test('authorization URL validation rejects external and normalized paths, login only HTTPS origin',()=>{
 for(const p of ['/v1/headless/jobs','/v1/workspace/records?q=a%20b'])assert.equal(validApiPath(p),true);
 for(const p of ['https://evil.example/v1/a','//evil.example/v1/a','/v1/../../evil','/v1/%2e%2e/evil','/v1/a#fragment','/v1/\\evil','/v1/a\n'])assert.equal(validApiPath(p),false,p);
 assert.equal(safeHttpsOrigin('https://project.supabase.co/'),'https://project.supabase.co');
 for(const p of ['http://example.com','https://user:pass@example.com','https://example.com/path','https://example.com/?x=1'])assert.throws(()=>safeHttpsOrigin(p));
});
test('AI result renders as literal text without HTML assignment, JSON fetch refuses redirects and caching',async()=>{
 const payload='<script>alert(1)</script><img src=x onerror=alert(1)>';
 const fake={createElement:tag=>({tag,set innerHTML(_){assert.fail('HTML injection')}})};
 const result=plainTextNode(fake,'p',payload,'chat-result');assert.equal(result.textContent,payload);
 await requestChatJson(async(_path,opts)=>{assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');assert.equal(opts.credentials,'omit');return new Response('{}')},'/v1/test',{redirect:'follow',cache:'force-cache',credentials:'include'});
});
test('Web source uses no persistent credentials or HTML injection sinks; responsive and keyboard affordances present',async()=>{
 const {screenNames}=await import('../web/screen-assets.mjs');const names=['hub.js','platform.js','chat-app.js','chat-workspace.js',...screenNames.map(n=>'screen-'+n+'.js')];
 for(const file of names){const code=await readFile(new URL('../web/'+file,import.meta.url),'utf8');assert.doesNotMatch(code,/\b(?:localStorage|sessionStorage|indexedDB)\b|document\.cookie|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(/,file);}
 const platform=(await Promise.all(names.map(n=>readFile(new URL('../web/'+n,import.meta.url),'utf8')))).join('\n');for(const line of platform.split('\n').filter(l=>l.includes('await fetch('))){assert.match(line,/cache:'no-store'/);assert.match(line,/credentials:'omit'/);assert.match(line,/redirect:'error'/);}
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8'),css=await readFile(new URL('../web/hub.css',import.meta.url),'utf8');
 for(const id of ['main-content','chat-stream-status','chat-keyboard-help'])assert(html.includes('id="'+id+'"'));
 assert.match(css,/min-height:44px/);assert.match(css,/:focus-visible/);assert.match(css,/prefers-reduced-motion/);assert.match(css,/max-width:680px/);
});
