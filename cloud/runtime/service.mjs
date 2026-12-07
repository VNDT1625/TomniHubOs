// Internal, single-run runtime service. Deploy behind an authenticated TLS
// reverse proxy on an isolated Linux host, never on the API/database host.
import {createServer} from 'node:http';
import {timingSafeEqual,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {runHeadless,verifyBinary,modelEndpoint} from './runner.mjs';
import {streamUsage} from './stream-usage.mjs';
import {providerText} from './token-stream.mjs';
if(process.env.TOMNY_RUNTIME_SERVICE_ENABLED!=='true'||process.platform!=='linux'||process.arch!=='x64')throw Error('Isolated Linux runtime service not enabled');
const root=process.env.TOMNY_HEADLESS_BINARY_DIR,serviceKey=process.env.TOMNY_HEADLESS_SERVICE_KEY,model=process.env.TOMNY_TEXT_MODEL,providerKey=process.env.TOMNY_TEXT_API_KEY;
if(!root||!serviceKey||serviceKey.length<32||!model||!providerKey)throw Error('Missing runtime configuration');
const origin=modelEndpoint(process.env.TOMNY_TEXT_API_ORIGIN);
if(new URL(origin).pathname!=='/')throw Error('Model origin must be an origin');
const spec=JSON.parse(await readFile(join(root,'release.json'),'utf8')),targetTriple='x86_64-unknown-linux-gnu';
const binaries={core:await verifyBinary(join(root,'core'),'tomny-core',{...spec.core,targetTriple}),cli:await verifyBinary(join(root,'cli'),'tomny',{...spec.cli,targetTriple})};
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);}
async function body(req,max){let size=0;const chunks=[];for await(const b of req){size+=b.length;if(size>max)throw Error('Request limit');chunks.push(b);}return JSON.parse(Buffer.concat(chunks).toString());}
function send(res,status,v){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(v));}
let active=false;
const server=createServer(async(req,res)=>{
 if(!equal(req.headers.authorization,'Bearer '+serviceKey))return send(res,401,{error:'Unauthorized'});
 if(req.method==='GET'&&req.url==='/health')return send(res,200,{configured:true,busy:active});
 if(req.method!=='POST'||req.url!=='/v1/run')return send(res,404,{error:'Not found'});
 if(active)return send(res,429,{error:'Runtime busy'});
 active=true;
   let proxy;const started=performance.now();const abort=new AbortController();res.once('close',()=>{if(!res.writableEnded)abort.abort();});
 try{
  const v=await body(req,16384);
  if(!v||v.model!==model||typeof v.prompt!=='string'||!v.prompt.trim()||v.prompt.length>4000||Object.keys(v).some(k=>!['model','prompt','maxSeconds','stream'].includes(k)))return send(res,400,{error:'Invalid runtime request'});
     const maxSeconds=v.maxSeconds??125;
   if(!Number.isSafeInteger(maxSeconds)||maxSeconds<10||maxSeconds>125)return send(res,400,{error:'Invalid execution budget'});
   const budgetSignal=AbortSignal.timeout(Math.max(1,maxSeconds*1000-3000-Math.ceil(performance.now()-started)));
   const signal=AbortSignal.any([abort.signal,budgetSignal]);
       if(v.stream!==undefined&&typeof v.stream!=='boolean')return send(res,400,{error:'Invalid stream option'});
    const streaming=v.stream===true;
    if(streaming){res.writeHead(200,{'content-type':'application/x-ndjson','cache-control':'no-store, no-transform','x-accel-buffering':'no'});res.flushHeaders();}
    let lastPartialAt=-Infinity;
    const visible=providerText(text=>{if(streaming&&!res.destroyed&&!res.writableNeedDrain&&performance.now()-lastPartialAt>=100){lastPartialAt=performance.now();res.write(JSON.stringify({type:'partial',text})+'\n');}});
    // The CLI gets a per-run random local proxy credential, never the upstream key.
  // One provider attempt per accepted job: no automatic paid retry.
  const lease=randomBytes(32).toString('base64url');let used=false,usage=null;
  proxy=createServer(async(q,s)=>{
   try{
    if(q.method!=='POST'||q.url!=='/v1/chat/completions'||!equal(q.headers.authorization,'Bearer '+lease)||used)return send(s,403,{error:'Model lease denied'});
    used=true;const data=await body(q,262144);
    if(data.model!==model||!Array.isArray(data.messages)||data.messages.length>32)return send(s,400,{error:'Invalid model request'});
    const messages=data.messages.map(m=>({role:m.role,content:m.content}));
    if(messages.some(m=>!['system','user','assistant'].includes(m.role)||typeof m.content!=='string')||JSON.stringify(messages).length>80000)return send(s,400,{error:'Unsupported model request'});
    const r=await fetch(origin+'/v1/chat/completions',{method:'POST',headers:{authorization:'Bearer '+providerKey,'content-type':'application/json'},body:JSON.stringify({model,messages,max_tokens:1024,stream:true,...(process.env.TOMNY_TEXT_REPORT_USAGE==='true'?{stream_options:{include_usage:true}}:{})}),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});
    if(!r.ok||!r.body||!r.headers.get('content-type')?.includes('text/event-stream'))return send(s,503,{error:'Provider unavailable'});
    s.writeHead(200,{'content-type':'text/event-stream'});let n=0;const meter=streamUsage();
    for await(const b of r.body){n+=b.byteLength;if(n>262144){s.destroy();break;}meter.push(b);visible.push(b);if(s.destroyed)throw Error('Closed');if(!s.write(b))await new Promise((ok,no)=>{const close=()=>{s.removeListener('drain',drain);no(Error('Closed'));};const drain=()=>{s.removeListener('close',close);ok();};s.once('drain',drain);s.once('close',close);if(s.destroyed)close();});}
         if(!s.destroyed){usage=meter.finish();s.end();}
   }catch{if(!s.headersSent)send(s,503,{error:'Model request failed'});else s.destroy();}
  });
  await new Promise((ok,no)=>{proxy.once('error',no);proxy.listen(0,'127.0.0.1',ok);});
  const result=await runHeadless({...binaries,prompt:v.prompt,model,origin:'http://127.0.0.1:'+proxy.address().port+'/v1',credential:lease,loopbackTest:true,signal});
     if(!res.destroyed){const receipt={...result,usage,elapsedMs:Math.ceil(performance.now()-started)};if(streaming)res.end(JSON.stringify({type:'receipt',receipt})+'\n');else send(res,200,receipt);}
   }catch{if(!res.destroyed){if(res.headersSent)res.destroy();else send(res,503,{error:'Runtime outcome uncertain; no automatic retry'});}}
 finally{if(proxy){proxy.closeAllConnections();await new Promise(ok=>proxy.close(ok));}active=false;}
});
server.requestTimeout=150000;server.listen(Number(process.env.PORT||8090),'0.0.0.0');
