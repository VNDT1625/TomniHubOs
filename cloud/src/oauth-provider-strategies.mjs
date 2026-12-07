// Provider-specific read-only pilot. Registration credentials remain server-side.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {readDefinitions,readTools,readProviderCall,validShopDomain,shopifyUrls} from './oauth-read-providers.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const definitions={
 ...readDefinitions,
 'hubspot-mcp':{authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',audience:'https://mcp.hubspot.com',scopes:[],tools:['get_user_details'],mode:'hubspot-mcp'},
 hubspot:{authorize:'https://app.hubspot.com/oauth/authorize',token:'https://api.hubapi.com/oauth/2026-03/token',resource:'https://api.hubapi.com/',scopes:['oauth',...['contacts','companies','deals','tickets'].flatMap(o=>['read','write'].map(a=>'crm.objects.'+o+'.'+a))],tools:[],mode:'hubspot-rest'},
 asana:{authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token',resource:'https://mcp.asana.com/v2/mcp',audience:'https://mcp.asana.com/v2',scopes:['default'],tools:['get_me','get_my_tasks','get_task','get_projects','get_project','get_tasks'],mode:'asana-mcp'},
 'asana-api':{authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token',resource:'https://app.asana.com/api/1.0/',scopes:['users:read','tasks:read','projects:read','workspaces:read'],tools:['get_me','get_task','list_projects','list_tasks'],mode:'asana-rest'},
  slack:{authorize:'https://slack.com/oauth/v2/authorize',token:'https://slack.com/api/oauth.v2.access',resource:'https://slack.com/api/',scopes:['channels:read','channels:history'],tools:['auth_test','list_channels','read_channel_history'],mode:'slack-rest'},
 discord:{authorize:'https://discord.com/oauth2/authorize',token:'https://discord.com/api/oauth2/token',resource:'https://discord.com/api/v10/',scopes:['identify','guilds','guilds.members.read','connections'],tools:['get_me','list_guilds','get_guild_member','list_connections'],mode:'discord-rest'},
 trello:{authorize:'https://auth.atlassian.com/authorize',token:'https://auth.atlassian.com/oauth/token',resource:'https://trello.com/1/',scopes:['read:member:trello','read:board:trello','read:organization:trello','offline_access'],tools:['get_me','list_boards','list_lists','list_cards','list_workspaces'],mode:'trello-rest'},
 telegram:{resource:'https://api.telegram.org/',scopes:[],tools:['get_me','get_chat','get_chat_member_count','get_chat_administrators'],mode:'telegram-bot'}
};
export function validBotToken(token){return typeof token==='string'&&token.length<=256&&/^[0-9]{5,16}:[A-Za-z0-9_-]{30,}$/.test(token);}
export function providerStrategy(p){
 const d=Object.hasOwn(definitions,p.id)?definitions[p.id]:null;
 if(!d)return {};
  if(d.mode==='telegram-bot'){
  if(p.resource!==d.resource||p.scopes.length||!p.tools.length||p.tools.some(x=>!d.tools.includes(x))||!validBotToken(p.botToken))throw Error('Invalid provider-specific configuration');
  return {mode:d.mode};
 }
 if(d.mode==='shopify-rest'){
  // Per-shop hosts derive only from the vault shop domain; any other
  // authorize/token/resource value is a substitution attempt.
  const derived=validShopDomain(p.shopDomain)?shopifyUrls(p.shopDomain):null;
  if(!derived||!p.clientSecret||p.authorize!==derived.authorize||p.token!==derived.token||p.resource!==derived.resource||!p.scopes.length||p.scopes.some(x=>!d.scopes.includes(x))||!p.tools.length||p.tools.some(x=>!d.tools.includes(x)))throw Error('Invalid provider-specific configuration');
  return {mode:d.mode};
 }
 if(!p.clientSecret||p.authorize!==d.authorize||p.token!==d.token||p.resource!==d.resource||p.scopes.some(x=>!d.scopes.includes(x))||p.tools.some(x=>!d.tools.includes(x))||(!p.tools.length&&d.mode!=='hubspot-rest'))throw Error('Invalid provider-specific configuration');
 if(!['asana-mcp','hubspot-mcp','notion-rest'].includes(d.mode)&&!p.scopes.length)throw Error('Explicit REST scopes required');
  return {mode:d.mode,...(d.audience?{audience:d.audience}:{}),...(d.refreshUrl?{refreshUrl:d.refreshUrl}:{})};
}
export function providerAuthParams(p,params){
 if(!p.mode)params.set('resource',p.resource);
 else if(p.audience)params.set('resource',p.audience);
   if(['hubspot-rest','slack-rest','box-rest'].includes(p.mode)){params.delete('code_challenge');params.delete('code_challenge_method');}
 if(['asana-mcp','hubspot-mcp'].includes(p.mode))params.delete('scope');
    else params.set('scope',p.scopes.join(['slack-rest','shopify-rest'].includes(p.mode)?',':' '));
   if(p.mode==='slack-rest'){params.delete('scope');params.set('user_scope',p.scopes.join(','));}
  if(p.mode==='trello-rest')params.set('prompt','consent');
   if(p.mode==='google-cloud-rest'){params.set('access_type','offline');params.set('prompt','consent');}
  if(['outlook-rest','onedrive-rest'].includes(p.mode))params.set('response_mode','query');
 if(p.mode==='dropbox-rest')params.set('token_access_type','offline');
  if(p.mode==='notion-rest'){params.delete('scope');params.delete('code_challenge');params.delete('code_challenge_method');params.set('owner','user');}
  if(p.mode==='zoom-rest'){params.delete('scope');params.delete('code_challenge');params.delete('code_challenge_method');}
 if(p.mode==='shopify-rest'){params.delete('code_challenge');params.delete('code_challenge_method');}
 return params;
}
export function providerTokenParams(p,params,headers){
 if(!p.mode)params.set('resource',p.resource);
  if(['hubspot-rest','box-rest'].includes(p.mode))params.delete('code_verifier');
 if(p.mode==='notion-rest'){
  params.delete('code_verifier');params.delete('client_id');
  headers.authorization='Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64');
  headers['Notion-Version']='2025-09-03';return;
 }
  if(p.mode==='figma-rest'){
  params.delete('client_id');if(params.get('grant_type')==='refresh_token')params.delete('grant_type');
  headers.authorization='Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64');return;
 }
 if(['zoom-rest','canva-rest'].includes(p.mode)){
  params.delete('client_id');if(p.mode==='zoom-rest')params.delete('code_verifier');
  headers.authorization='Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64');return;
 }
  if(p.mode==='shopify-rest'){
  // Shopify token endpoint takes client_id/client_secret/code in the body;
  // expiring=1 requests the mandatory expiring offline token pair.
  params.delete('code_verifier');params.delete('redirect_uri');
  if(params.get('grant_type')==='authorization_code'){params.delete('grant_type');params.set('expiring','1');}
  params.set('client_secret',p.clientSecret);return;
 }
 if(p.mode==='slack-rest'){params.delete('code_verifier');
  params.delete('client_id');
  headers.authorization='Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64');
 }else if(p.clientSecret)params.set('client_secret',p.clientSecret);
}
export function slackGrant(p,v){
  const user=(v.authed_user&&typeof v.authed_user==='object')?v.authed_user:null;
 const userToken=user?.access_token;
 const access=typeof userToken==='string'&&userToken?userToken:(v.token_type==='user'?v.access_token:undefined);
 const granted=String(user?.scope??(v.token_type==='user'?v.scope:'')??'').split(/[,\s]+/).filter(Boolean);
 // grantReason is a fixed internal code naming which shape check failed; it
 // never carries provider text or token material, so diagnostics may log it.
 const reject=grantReason=>{throw Object.assign(Error('Unsupported Slack user grant'),{status:503,grantReason});};
  if(v.ok!==true)reject('not_ok');
  // A bot token without an authed_user token means the Slack app returned a
  // bot install: its User Token Scopes are missing or the app was not
  // reinstalled after a scope change. Name it so the fix is unambiguous.
  const botOnly=!userToken&&v.token_type!=='user'&&typeof v.access_token==='string'&&!!v.access_token;
  if(typeof access!=='string'||!access||access.length>8192||/\s/.test(access))reject(botOnly?'bot_token_only':'token_type');
 if(granted.some(x=>!p.scopes.includes(x))||p.scopes.some(x=>!granted.includes(x)))reject('scope_mismatch');
  const expiresIn=user?.expires_in??v.expires_in;
 const refreshToken=user?.refresh_token??v.refresh_token;
 if(refreshToken!==undefined)v.refresh_token=refreshToken;
 const seconds=expiresIn===undefined?2592000:expiresIn;
 if(!Number.isSafeInteger(seconds)||seconds<1||seconds>2592000||expiresIn!==undefined&&!(typeof v.refresh_token==='string'&&v.refresh_token.length>0&&v.refresh_token.length<=8192))reject('rotation');
 return {access,refresh:typeof v.refresh_token==='string'&&v.refresh_token.length<=8192?v.refresh_token:null,expiresAt:new Date(Date.now()+seconds*1000).toISOString()};
}
// Shopify callback validation: shop must equal the vault shop domain and
// hmac must match HMAC-SHA256(client secret) over the remaining query
// parameters sorted alphabetically with Shopify %/&/= escaping.
export function shopifyCallbackValid(p,url){
 if(!validShopDomain(p.shopDomain)||url.searchParams.get('shop')!==p.shopDomain)return false;
 const provided=url.searchParams.get('hmac');
 if(!provided||!/^[0-9a-f]{64}$/.test(provided))return false;
 const esc=s=>s.replace(/%/g,'%25').replace(/&/g,'%26').replace(/=/g,'%3D');
 const pairs=[...url.searchParams.entries()].filter(([k])=>k!=='hmac').sort(([a],[b])=>a<b?-1:a>b?1:0);
 const message=pairs.map(([k,v])=>esc(k)+'='+esc(v)).join('&');
 const expected=createHmac('sha256',p.clientSecret).update(message).digest();
 const given=Buffer.from(provided,'hex');
 return given.length===expected.length&&timingSafeEqual(given,expected);
}
const empty={type:'object',properties:{},additionalProperties:false};
const gidSchema=key=>({type:'object',properties:{[key]:{type:'string',pattern:'^[0-9]{1,32}$'}},required:[key],additionalProperties:false});
const boardSchema={type:'object',properties:{board_id:{type:'string',pattern:'^[0-9a-zA-Z]{8,32}$'}},required:['board_id'],additionalProperties:false};
const validBoard=args=>Object.keys(args).length===1&&typeof args.board_id==='string'&&/^[0-9a-zA-Z]{8,32}$/.test(args.board_id);
const validGid=(args,key)=>Object.keys(args).length===1&&typeof args[key]==='string'&&/^[0-9]{1,32}$/.test(args[key]);
const chatSchema={type:'object',properties:{chat_id:{type:'string',pattern:'^-?[0-9]{1,20}$|^@[A-Za-z0-9_]{5,32}$'}},required:['chat_id'],additionalProperties:false};
const validChat=args=>Object.keys(args).length===1&&typeof args.chat_id==='string'&&(/^-?[0-9]{1,20}$/.test(args.chat_id)||/^@[A-Za-z0-9_]{5,32}$/.test(args.chat_id));
// Conservative process-wide pilot limit: no more than one Slack history call/minute.
// Distributed broker instances still need a shared workspace/app rate limiter.
let lastSlackHistoryAt=0;
const tools={
 ...readTools,
 'asana-rest':[{name:'get_me',description:'Read authenticated Asana user',inputSchema:empty,scope:'users:read'},{name:'get_task',description:'Read a task by GID',inputSchema:{type:'object',properties:{task_gid:{type:'string',pattern:'^[0-9]{1,32}$'}},required:['task_gid'],additionalProperties:false},scope:'tasks:read'},{name:'list_projects',description:'List up to ten projects in one workspace.',inputSchema:gidSchema('workspace_gid'),scope:'projects:read'},{name:'list_tasks',description:'List up to ten tasks in one project.',inputSchema:gidSchema('project_gid'),scope:'tasks:read'}],
  'slack-rest':[{name:'auth_test',description:'Check Slack authenticated user',inputSchema:empty},{name:'list_channels',description:'List public channels, max 15',inputSchema:{type:'object',properties:{cursor:{type:'string',maxLength:512}},additionalProperties:false},scope:'channels:read'},{name:'read_channel_history',description:'Read up to five recent messages from one authorized public channel.',inputSchema:{type:'object',properties:{channel:{type:'string',pattern:'^C[A-Z0-9]{1,39}$'}},required:['channel'],additionalProperties:false},scope:'channels:history'}],
 'discord-rest':[{name:'get_me',description:'Read authenticated Discord user (no email)',inputSchema:empty,scope:'identify'},{name:'list_guilds',description:'List up to 25 guilds the user belongs to',inputSchema:empty,scope:'guilds'},{name:'get_guild_member',description:'Read the user membership in one guild',inputSchema:gidSchema('guild_id'),scope:'guilds.members.read'},{name:'list_connections',description:'List up to 25 linked third-party accounts',inputSchema:empty,scope:'connections'}],
  'trello-rest':[{name:'get_me',description:'Read authenticated Trello member (no email)',inputSchema:empty,scope:'read:member:trello'},{name:'list_boards',description:'List up to 25 open boards',inputSchema:empty,scope:'read:board:trello'},{name:'list_lists',description:'List up to 25 lists in one board',inputSchema:boardSchema,scope:'read:board:trello'},{name:'list_cards',description:'List up to 25 cards in one board',inputSchema:boardSchema,scope:'read:board:trello'},{name:'list_workspaces',description:'List up to 25 workspaces',inputSchema:empty,scope:'read:organization:trello'}],
 'telegram-bot':[{name:'get_me',description:'Read the Telegram bot identity',inputSchema:empty},{name:'get_chat',description:'Read public info about one chat the bot can access',inputSchema:chatSchema},{name:'get_chat_member_count',description:'Count members of one chat',inputSchema:chatSchema},{name:'get_chat_administrators',description:'List up to 25 administrators of one chat (ids only)',inputSchema:chatSchema}]
};
export async function restSession(p,access,action,input,request,jsonResponse){
 const allowed=(tools[p.mode]??[]).filter(t=>p.tools.includes(t.name)&&(!t.scope||p.scopes.includes(t.scope)));
 if(action==='list')return {tools:allowed.map(({scope,...t})=>t)};
 const t=allowed.find(x=>x.name===input.name),args=input.arguments;
 if(action!=='call'||!t||input.confirm!==true||!args||typeof args!=='object'||Array.isArray(args))fail(400,'Tool not allowed or explicit consent missing');
  if(Object.hasOwn(readTools,p.mode))return readProviderCall(p,access,t,args,request,jsonResponse);
 let url;
 if(p.mode==='asana-rest'&&t.name==='get_me'&&Object.keys(args).length===0)url=new URL('users/me?opt_fields=gid,name,workspaces.gid',p.resource);
 if(p.mode==='asana-rest'&&t.name==='get_task'&&Object.keys(args).length===1&&typeof args.task_gid==='string'&&/^[0-9]{1,32}$/.test(args.task_gid))url=new URL('tasks/'+args.task_gid+'?opt_fields=gid,name,completed,due_on',p.resource);
 if(p.mode==='asana-rest'&&t.name==='list_projects'&&validGid(args,'workspace_gid'))url=new URL('workspaces/'+args.workspace_gid+'/projects?limit=10&opt_fields=gid,name,archived',p.resource);
 if(p.mode==='asana-rest'&&t.name==='list_tasks'&&validGid(args,'project_gid'))url=new URL('projects/'+args.project_gid+'/tasks?limit=10&opt_fields=gid,name,completed,due_on',p.resource);
 if(p.mode==='slack-rest'&&t.name==='auth_test'&&Object.keys(args).length===0)url=new URL('auth.test',p.resource);
 if(p.mode==='slack-rest'&&t.name==='list_channels'&&Object.keys(args).every(k=>k==='cursor')&&(args.cursor===undefined||typeof args.cursor==='string'&&args.cursor.length<=512)){
  url=new URL('conversations.list',p.resource);url.search=new URLSearchParams({limit:'15',types:'public_channel',exclude_archived:'true',...(args.cursor?{cursor:args.cursor}:{})});
 }
 if(p.mode==='slack-rest'&&t.name==='read_channel_history'&&Object.keys(args).length===1&&typeof args.channel==='string'&&/^C[A-Z0-9]{1,39}$/.test(args.channel)){
  url=new URL('conversations.history',p.resource);url.search=new URLSearchParams({channel:args.channel,limit:'5'});
  const now=Date.now();if(now-lastSlackHistoryAt<60000)fail(429,'Slack history pilot rate limit');lastSlackHistoryAt=now;
 }
  if(p.mode==='discord-rest'&&t.name==='get_me'&&Object.keys(args).length===0)url=new URL('users/@me',p.resource);
 if(p.mode==='discord-rest'&&t.name==='list_guilds'&&Object.keys(args).length===0)url=new URL('users/@me/guilds',p.resource);
 if(p.mode==='discord-rest'&&t.name==='get_guild_member'&&validGid(args,'guild_id'))url=new URL('users/@me/guilds/'+args.guild_id+'/member',p.resource);
 if(p.mode==='discord-rest'&&t.name==='list_connections'&&Object.keys(args).length===0)url=new URL('users/@me/connections',p.resource);
  if(p.mode==='trello-rest'&&t.name==='get_me'&&Object.keys(args).length===0)url=new URL('members/me?fields=id,username,fullName',p.resource);
  if(p.mode==='trello-rest'&&t.name==='list_boards'&&Object.keys(args).length===0)url=new URL('members/me/boards?fields=id,name,closed&filter=open',p.resource);
  if(p.mode==='trello-rest'&&t.name==='list_lists'&&validBoard(args))url=new URL('boards/'+args.board_id+'/lists?fields=id,name,closed',p.resource);
  if(p.mode==='trello-rest'&&t.name==='list_cards'&&validBoard(args))url=new URL('boards/'+args.board_id+'/cards?fields=id,name,idList,due,dueComplete,closed',p.resource);
  if(p.mode==='trello-rest'&&t.name==='list_workspaces'&&Object.keys(args).length===0)url=new URL('members/me/organizations?fields=id,name,displayName',p.resource);
 if(!url||!url.href.startsWith(p.resource))fail(400,'Invalid REST arguments');
 const response=await request(url.href,{method:'GET',headers:{authorization:'Bearer '+access,accept:'application/json',...(p.mode==='discord-rest'?{'user-agent':'TomnyHubOS/1.0 (+https://omni-mcp.xyz)'}:{})},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(response.status===429){await response.body?.cancel();fail(429,'Provider rate limited');}
 const v=await jsonResponse(response);
  if(p.mode==='slack-rest'&&v.ok!==true||p.mode==='asana-rest'&&(!v.data||typeof v.data!=='object'))fail(503,'Provider REST request failed');
 if(p.mode==='discord-rest'){
  const list=['list_guilds','list_connections'].includes(t.name);
  if(list?!Array.isArray(v):(!v||typeof v!=='object'||Array.isArray(v)||typeof v.id!=='string'&&t.name==='get_me'))fail(503,'Provider REST request failed');
 }
 if(p.mode==='trello-rest'){
   const list=t.name!=='get_me';
   if(list?!Array.isArray(v):(!v||typeof v!=='object'||Array.isArray(v)||typeof v.id!=='string'))fail(503,'Provider REST request failed');
  }
  const discordData=()=>{
  if(t.name==='get_me')return {id:v.id,username:typeof v.username==='string'?v.username.slice(0,64):'',global_name:typeof v.global_name==='string'?v.global_name.slice(0,64):null};
  if(t.name==='list_guilds')return {guilds:v.slice(0,25).map(g=>({id:g.id,name:typeof g.name==='string'?g.name.slice(0,100):'',owner:g.owner===true}))};
  if(t.name==='get_guild_member')return {nick:typeof v.nick==='string'?v.nick.slice(0,64):null,joined_at:typeof v.joined_at==='string'?v.joined_at:null,roles:Array.isArray(v.roles)?v.roles.slice(0,25).filter(r=>typeof r==='string'&&/^[0-9]{1,32}$/.test(r)):[]};
  return {connections:v.slice(0,25).map(c=>({type:typeof c.type==='string'?c.type.slice(0,32):'',id:c.id,name:typeof c.name==='string'?c.name.slice(0,100):'',verified:c.verified===true}))};
 };
 const trelloData=()=>{
   if(t.name==='get_me')return {id:v.id,username:typeof v.username==='string'?v.username.slice(0,64):'',full_name:typeof v.fullName==='string'?v.fullName.slice(0,100):null};
   if(t.name==='list_boards')return {boards:v.slice(0,25).map(b=>({id:b.id,name:typeof b.name==='string'?b.name.slice(0,100):'',closed:b.closed===true}))};
   if(t.name==='list_lists')return {lists:v.slice(0,25).map(l=>({id:l.id,name:typeof l.name==='string'?l.name.slice(0,100):'',closed:l.closed===true}))};
   if(t.name==='list_cards')return {cards:v.slice(0,25).map(c=>({id:c.id,name:typeof c.name==='string'?c.name.slice(0,200):'',list_id:typeof c.idList==='string'?c.idList:null,due:typeof c.due==='string'?c.due:null,due_complete:c.dueComplete===true,closed:c.closed===true}))};
   return {workspaces:v.slice(0,25).map(w=>({id:w.id,name:typeof w.name==='string'?w.name.slice(0,100):'',display_name:typeof w.displayName==='string'?w.displayName.slice(0,100):null}))};
  };
  const data=p.mode==='trello-rest'?trelloData():p.mode==='discord-rest'?discordData():p.mode==='asana-rest'?v.data:t.name==='auth_test'?{user_id:v.user_id,team_id:v.team_id}:t.name==='read_channel_history'?{messages:Array.isArray(v.messages)?v.messages.slice(0,5).map(m=>({ts:m.ts,text:typeof m.text==='string'?m.text.slice(0,2000):''})):[]}:{channels:Array.isArray(v.channels)?v.channels.slice(0,15).map(x=>({id:x.id,name:x.name})):[],cursor:v.response_metadata?.next_cursor??''};
  return {content:[{type:'text',text:JSON.stringify(data)}]};
}
// Telegram bot-token mode: the token rides in the Bot API URL path, so URLs are
// built server-side only and never logged or echoed in errors.
let lastTelegramAt=0;
async function telegramCall(p,access,method,params,request,jsonResponse){
 if(!validBotToken(access))fail(503,'Telegram grant rejected');
 const wait=lastTelegramAt+250-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));lastTelegramAt=Date.now();
  const url=new URL('/bot'+access+'/'+method,p.resource);
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
 if(!url.href.startsWith(p.resource+'bot'))fail(400,'Invalid Telegram request');
 let response;
 try{response=await request(url.href,{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});}
 catch{fail(503,'Telegram request unavailable');}
 if(response.status===429){await response.body?.cancel();fail(429,'Provider rate limited');}
 let v;try{v=await jsonResponse(response,262144,true);}catch{fail(503,'Telegram request unavailable');}
 if(!v||typeof v!=='object'||v.ok!==true||!('result' in v))fail(v?.error_code===429?429:503,v?.error_code===429?'Provider rate limited':'Telegram grant rejected');
 return v.result;
}
export async function telegramValidate(p,request,jsonResponse){
 const me=await telegramCall(p,p.botToken,'getMe',{},request,jsonResponse);
 if(!me||typeof me!=='object'||typeof me.id!=='number'||me.is_bot!==true)fail(503,'Telegram grant rejected');
 return {access:p.botToken,expiresAt:new Date(Date.now()+365*86400000).toISOString()};
}
export async function telegramSession(p,access,action,input,request,jsonResponse){
 const allowed=(tools[p.mode]??[]).filter(t=>p.tools.includes(t.name));
 if(action==='list')return {tools:allowed.map(({scope,...t})=>t)};
 const t=allowed.find(x=>x.name===input.name),args=input.arguments;
 if(action!=='call'||!t||input.confirm!==true||!args||typeof args!=='object'||Array.isArray(args))fail(400,'Tool not allowed or explicit consent missing');
 let method,params={};
 if(t.name==='get_me'&&Object.keys(args).length===0)method='getMe';
 if(t.name==='get_chat'&&validChat(args)){method='getChat';params={chat_id:args.chat_id};}
 if(t.name==='get_chat_member_count'&&validChat(args)){method='getChatMemberCount';params={chat_id:args.chat_id};}
 if(t.name==='get_chat_administrators'&&validChat(args)){method='getChatAdministrators';params={chat_id:args.chat_id};}
 if(!method)fail(400,'Invalid Telegram arguments');
 const r=await telegramCall(p,access,method,params,request,jsonResponse);
 let data;
 if(t.name==='get_me'){if(!r||typeof r!=='object'||typeof r.id!=='number')fail(503,'Telegram request failed');data={id:r.id,username:typeof r.username==='string'?r.username.slice(0,64):null,first_name:typeof r.first_name==='string'?r.first_name.slice(0,64):'',can_join_groups:r.can_join_groups===true,can_read_all_group_messages:r.can_read_all_group_messages===true};}
 else if(t.name==='get_chat'){if(!r||typeof r!=='object'||typeof r.id!=='number'||typeof r.type!=='string')fail(503,'Telegram request failed');data={id:r.id,type:r.type.slice(0,32),title:typeof r.title==='string'?r.title.slice(0,128):null,username:typeof r.username==='string'?r.username.slice(0,64):null,description:typeof r.description==='string'?r.description.slice(0,200):null};}
 else if(t.name==='get_chat_member_count'){if(!Number.isSafeInteger(r)||r<0)fail(503,'Telegram request failed');data={count:r};}
 else{if(!Array.isArray(r))fail(503,'Telegram request failed');data={administrators:r.slice(0,25).filter(m=>m&&typeof m==='object'&&typeof m.user?.id==='number'&&typeof m.status==='string').map(m=>({user_id:m.user.id,status:m.status.slice(0,32),is_bot:m.user.is_bot===true}))};}
 return {content:[{type:'text',text:JSON.stringify(data)}]};
}
export async function rpcResponse(res,id,jsonResponse){
 if(!res.ok||!res.body)fail(503,'MCP response unavailable');
 if(!res.headers.get('content-type')?.includes('text/event-stream'))return jsonResponse(res);
 const reader=res.body.getReader(),decoder=new TextDecoder();let size=0,buffer='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>262144)fail(503,'MCP response too large');
   buffer+=decoder.decode(value,{stream:true});
   let boundary;
   while((boundary=/\r?\n\r?\n/.exec(buffer))){
    const block=buffer.slice(0,boundary.index);buffer=buffer.slice(boundary.index+boundary[0].length);
    const payload=block.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).replace(/^ /,'')).join('\n');
    if(!payload)continue;
    let v;try{v=JSON.parse(payload);}catch{continue;}
    if(v?.id===id)return v;
   }
  }
  fail(503,'MCP response missing');
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
