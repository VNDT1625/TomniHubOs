// Isolated startup check: real local DPAPI, no provider requests, no DB, no production listener.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {oauthMcpConfig} from '../src/oauth-mcp.mjs';
import {brokerMcpFacade} from '../src/broker-mcp-facade.mjs';
import {loadLocalConnectorVault,validClient} from '../src/local-connector-vault.mjs';
try{
 const rows=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
 rows.push({id:'hubspot-mcp',credentialRef:'hubspot-mcp',authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',scopes:[],tools:['get_user_details']});
  const vault=loadLocalConnectorVault();
 const configured=rows.filter(row=>row.credentialRef===undefined||validClient(vault[row.credentialRef]));
 const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(configured)});
 if(cfg.providers.size<4||cfg.providers.get('asana').clientId===cfg.providers.get('asana-api').clientId)throw Error('invalid startup config');
 const host=createServer(async(req,res)=>{
  const send=(_,status,value)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
  if(req.headers.authorization!=='Bearer local-fixture-only'){send(res,401,{});return;}
  if(req.url==='/health/credential-count'){send(res,200,{count:cfg.providers.size});return;}
  const body=async()=>{let raw='';for await(const c of req)raw+=c;return JSON.parse(raw);};
  try{if(!await brokerMcpFacade({path:req.url,method:req.method,owner:'fixture',cfg,req,res,body,send,transaction:()=>{throw Error('database prohibited');},request:()=>{throw Error('provider prohibited');}}))send(res,404,{});}
  catch{send(res,503,{});}
 });
 await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
 try{
  const root='http://127.0.0.1:'+host.address().port,headers={authorization:'Bearer local-fixture-only','content-type':'application/json'};
  const result=await fetch(root+'/health/credential-count',{headers}).then(r=>r.json());
    if(result.count!==cfg.providers.size)throw Error('startup count');
  const handshakeIds=['asana','asana-api','slack','discord','trello','google-cloud','microsoft-enterprise','box'].filter(id=>cfg.providers.has(id));
  for(const id of handshakeIds){
   const r=await fetch(root+'/v1/oauth-mcp/'+id+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}})});
   const data=await r.json();if(!r.ok||!data.result?.capabilities?.tools)throw Error('handshake');
  }
    console.log('isolated broker startup: PASS; live process vault config: '+cfg.providers.size+'/'+rows.length+'; MCP initialize: '+handshakeIds.length+'/'+handshakeIds.length+'; provider calls: 0');
 }finally{await new Promise(resolve=>host.close(resolve));}
}catch{console.log('isolated broker startup: FAIL');process.exitCode=1;}
