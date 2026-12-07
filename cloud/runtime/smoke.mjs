import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {repoBinaries,runHeadless,verifyBinary} from './runner.mjs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
const repo=fileURLToPath(new URL('../../',import.meta.url));
async function smokeBinaries(){
 const root=process.env.TOMNY_HEADLESS_BINARY_DIR;
 if(!root)return repoBinaries(repo);
 if(process.platform!=='linux'||process.arch!=='x64')throw Error('Staged release smoke requires Linux x64');
 const spec=JSON.parse(await readFile(join(root,'release.json'),'utf8')),targetTriple='x86_64-unknown-linux-gnu';
 return {core:await verifyBinary(join(root,'core'),'tomny-core',{...spec.core,targetTriple}),cli:await verifyBinary(join(root,'cli'),'tomny',{...spec.cli,targetTriple})};
}
const binaries=await smokeBinaries();
let calls=0;
const mock=createServer(async(req,res)=>{
 if(req.method!=='POST'||!req.url.endsWith('/chat/completions')){res.writeHead(404);return res.end();}
 let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>500000){res.writeHead(413);return res.end();}}
 const input=JSON.parse(raw);calls++;
 assert.ok(input.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('tomny-headless-smoke')));
 const base={id:'chatcmpl-smoke',object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model:input.model};
 res.writeHead(200,{'content-type':'text/event-stream'});
 for(const choice of [{delta:{role:'assistant',content:'Headless runtime verified.'},finish_reason:null},{delta:{},finish_reason:'stop'}])res.write('data: '+JSON.stringify({...base,choices:[{index:0,...choice}]})+'\n\n');
 res.end('data: [DONE]\n\n');
});
await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
try{
 const result=await runHeadless({...binaries,prompt:'tomny-headless-smoke',model:'smoke-test',origin:'http://127.0.0.1:'+mock.address().port+'/v1',credential:'local-test-only',loopbackTest:true});
 assert.equal(result.coreHealthy,true);assert.match(result.text,/Headless runtime verified/);assert.equal(calls,1);
 console.log(JSON.stringify({coreHealthy:true,realCliTurn:true,provider:'local mock',modelCalls:calls,deniedTools:result.deniedTools}));
}finally{mock.closeAllConnections();await new Promise(ok=>mock.close(ok));}
