// D-067: official fixed provider endpoints; no credentials or console registration.
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const readDefinitions={
 outlook:{authorize:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',resource:'https://graph.microsoft.com/v1.0/',scopes:['User.Read','Mail.ReadBasic','offline_access'],tools:['get_me','list_messages'],mode:'outlook-rest'},
 dropbox:{authorize:'https://www.dropbox.com/oauth2/authorize',token:'https://api.dropboxapi.com/oauth2/token',resource:'https://api.dropboxapi.com/2/',scopes:['account_info.read','files.metadata.read'],tools:['get_me','list_folder'],mode:'dropbox-rest'},
 notion:{authorize:'https://api.notion.com/v1/oauth/authorize',token:'https://api.notion.com/v1/oauth/token',resource:'https://api.notion.com/v1/',scopes:[],tools:['search_pages','get_page','list_blocks'],mode:'notion-rest'}
};
const empty={type:'object',properties:{},additionalProperties:false};
const uuid='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const idSchema=k=>({type:'object',properties:{[k]:{type:'string',pattern:uuid}},required:[k],additionalProperties:false});
const strSchema=(k,max)=>({type:'object',properties:{[k]:{type:'string',maxLength:max}},additionalProperties:false});
export const readTools={
 'outlook-rest':[{name:'get_me',description:'Read basic Microsoft profile (no email)',inputSchema:empty,scope:'User.Read'},{name:'list_messages',description:'Read up to 25 message metadata entries; no body or attachments',inputSchema:empty,scope:'Mail.ReadBasic'}],
 'dropbox-rest':[{name:'get_me',description:'Read Dropbox account ID and display name only',inputSchema:empty,scope:'account_info.read'},{name:'list_folder',description:'Read up to 25 entries in one folder; no file content',inputSchema:strSchema('path',512),scope:'files.metadata.read'}],
 'notion-rest':[{name:'search_pages',description:'Search shared Notion pages by title',inputSchema:strSchema('query',200)},{name:'get_page',description:'Read one shared page title and metadata',inputSchema:idSchema('page_id')},{name:'list_blocks',description:'Read up to 25 immediate text blocks of a shared page or block',inputSchema:idSchema('block_id')}]
};
const text=(v,max=200)=>typeof v==='string'?v.slice(0,max):null;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const only=(a,k)=>Object.keys(a).length===1&&typeof a[k]==='string'&&new RegExp(uuid).test(a[k]);
const optional=(a,k,max)=>Object.keys(a).every(x=>x===k)&&(a[k]===undefined||typeof a[k]==='string'&&a[k].length<=max&&!/[\x00-\x1f\x7f]/.test(a[k]));
const arr=v=>{if(!Array.isArray(v))fail(503,'Invalid provider read response');return v.slice(0,25).filter(object);};
const record=(v,key='id')=>{if(!object(v)||typeof v[key]!=='string'||!v[key])fail(503,'Invalid provider read response');return v;};
const rich=v=>Array.isArray(v)?v.slice(0,25).map(x=>text(x?.plain_text,1000)??'').join('').slice(0,2000):'';
const page=v=>({id:text(v.id,128),title:rich(Object.values(object(v.properties)?v.properties:{}).find(p=>p?.type==='title')?.title),last_edited_time:text(v.last_edited_time,64)});
export async function readProviderCall(p,access,t,args,request,jsonResponse){
 let route,body,project;
 const none=Object.keys(args).length===0;
 if(p.mode==='outlook-rest'){
  if(t.name==='get_me'&&none){route='me?$select=id,displayName';project=v=>({id:text(record(v).id,512),display_name:text(v.displayName)});}
  if(t.name==='list_messages'&&none){route='me/messages?$top=25&$select=id,subject,receivedDateTime,isRead,hasAttachments';project=v=>({messages:arr(v?.value).map(m=>({id:text(m.id,1024),subject:text(m.subject,500),received_at:text(m.receivedDateTime,64),is_read:m.isRead===true,has_attachments:m.hasAttachments===true})),has_more:typeof v['@odata.nextLink']==='string'});}
 }
 if(p.mode==='dropbox-rest'){
  if(t.name==='get_me'&&none){route='users/get_current_account';body=null;project=v=>({id:text(record(v,'account_id').account_id,128),display_name:text(v.name?.display_name)});}
  if(t.name==='list_folder'&&optional(args,'path',512)&&(!args.path||args.path.startsWith('/')&&!args.path.split('/').some(x=>x==='.'||x==='..'))){route='files/list_folder';body={path:args.path??'',recursive:false,include_deleted:false,limit:25};project=v=>({entries:arr(v?.entries).map(e=>({id:text(e.id,128),kind:text(e['.tag'],32),name:text(e.name,255),path:text(e.path_display,512),size:Number.isSafeInteger(e.size)?e.size:null})),has_more:v.has_more===true});}
 }
 if(p.mode==='notion-rest'){
  if(t.name==='search_pages'&&optional(args,'query',200)){route='search';body={page_size:25,filter:{property:'object',value:'page'},...(args.query?{query:args.query}:{})};project=v=>({pages:arr(v?.results).map(page),has_more:v.has_more===true});}
  if(t.name==='get_page'&&only(args,'page_id')){route='pages/'+args.page_id;project=v=>page(record(v));}
  if(t.name==='list_blocks'&&only(args,'block_id')){route='blocks/'+args.block_id+'/children?page_size=25';project=v=>({blocks:arr(v?.results).map(b=>({id:text(b.id,128),type:text(b.type,64),has_children:b.has_children===true,text:rich(b[b.type]?.rich_text)})),has_more:v.has_more===true});}
 }
 if(!route||!project)fail(400,'Invalid REST arguments');
 const url=new URL(route,p.resource);
 if(!url.href.startsWith(p.resource))fail(400,'Invalid REST destination');
 const headers={authorization:'Bearer '+access,accept:'application/json',...(p.mode==='notion-rest'?{'Notion-Version':'2025-09-03'}:{})};
 const post=body!==undefined;
 if(post)headers['content-type']='application/json';
 const response=await request(url.href,{method:post?'POST':'GET',headers,...(post?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(response.status===429){await response.body?.cancel();fail(429,'Provider rate limited');}
 if(!response.ok){await response.body?.cancel();fail(503,'Provider REST request failed');}
 const v=await jsonResponse(response);
 return {content:[{type:'text',text:JSON.stringify(project(v))}]};
}
// Notion public connections have capability-based permissions, not OAuth scope
// strings. Use the documented Basic/JSON exchange; a local renewal interval
// is not a statement about provider token expiry.
export function notionGrant(v){
 const valid=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&!/\s/.test(x);
 // Official token schema types refresh_token as string|null (required key).
 // A null refresh is a non-rotating grant: keep the bounded local renewal
 // interval and let the refresh guard demand reconnect instead of rejecting
 // the connection outright. A missing key or non-string garbage still fails.
 if(!valid(v.access_token)||!(v.refresh_token===null||valid(v.refresh_token))||String(v.token_type).toLowerCase()!=='bearer'||v.scope!==undefined&&v.scope!=='')fail(503,'Unsupported Notion grant');
 const seconds=v.expires_in??3600;
 if(!Number.isSafeInteger(seconds)||seconds<1||seconds>2592000)fail(503,'Invalid Notion grant lifetime');
 return {access:v.access_token,refresh:v.refresh_token,expiresAt:new Date(Date.now()+Math.min(seconds,3600)*1000).toISOString()};
}
