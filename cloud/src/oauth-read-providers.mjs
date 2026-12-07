// D-067/D-068: official fixed provider endpoints; no credentials or console registration.
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const readDefinitions={
    'google-cloud':{authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',resource:'https://cloudresourcemanager.googleapis.com/v3/',scopes:['https://www.googleapis.com/auth/cloud-platform.read-only'],tools:['search_projects','get_project'],mode:'google-cloud-rest'},
    'microsoft-enterprise':{authorize:'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',resource:'https://graph.microsoft.com/v1.0/',scopes:['Sites.Read.All','Team.ReadBasic.All','Channel.ReadBasic.All','offline_access'],tools:['search_sites','get_site','list_joined_teams','list_channels'],mode:'microsoft-enterprise-rest'},
  box:{authorize:'https://account.box.com/api/oauth2/authorize',token:'https://api.box.com/oauth2/token',resource:'https://api.box.com/2.0/',scopes:['root_readonly'],tools:['list_root_items','get_file_metadata','get_folder_metadata'],mode:'box-rest'},
  outlook:{authorize:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',resource:'https://graph.microsoft.com/v1.0/',scopes:['User.Read','Mail.ReadBasic','offline_access'],tools:['get_me','list_messages'],mode:'outlook-rest'},
 onedrive:{authorize:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',resource:'https://graph.microsoft.com/v1.0/',scopes:['User.Read','Files.Read','offline_access'],tools:['get_me','list_drive_items','get_drive_item'],mode:'onedrive-rest'},
 dropbox:{authorize:'https://www.dropbox.com/oauth2/authorize',token:'https://api.dropboxapi.com/oauth2/token',resource:'https://api.dropboxapi.com/2/',scopes:['account_info.read','files.metadata.read'],tools:['get_me','list_folder'],mode:'dropbox-rest'},
  notion:{authorize:'https://api.notion.com/v1/oauth/authorize',token:'https://api.notion.com/v1/oauth/token',resource:'https://api.notion.com/v1/',scopes:[],tools:['search_pages','get_page','list_blocks'],mode:'notion-rest'},
 zoom:{authorize:'https://zoom.us/oauth/authorize',token:'https://zoom.us/oauth/token',resource:'https://api.zoom.us/v2/',scopes:['user:read:user','meeting:read:list_meetings','meeting:read:meeting'],tools:['get_me','list_meetings','get_meeting'],mode:'zoom-rest'},
 figma:{authorize:'https://www.figma.com/oauth',token:'https://api.figma.com/v1/oauth/token',resource:'https://api.figma.com/v1/',scopes:['current_user:read','file_metadata:read'],tools:['get_me','get_file_metadata'],mode:'figma-rest',refreshUrl:'https://api.figma.com/v1/oauth/refresh'},
  canva:{authorize:'https://www.canva.com/api/oauth/authorize',token:'https://api.canva.com/rest/v1/oauth/token',resource:'https://api.canva.com/rest/v1/',scopes:['profile:read','design:meta:read','folder:read'],tools:['get_me','list_designs','list_folder_items'],mode:'canva-rest'},
 // D-069 Shopify: authorize/token/resource hosts are per-shop and derived
 // from the vault shop domain in oauth-mcp config; never fixed here.
 shopify:{scopes:['read_products'],tools:['get_shop','list_products','get_product'],mode:'shopify-rest'}
};
export const SHOPIFY_API_VERSION='2025-10';
export function validShopDomain(v){return typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/.test(v);}
export function shopifyUrls(shop){return {authorize:'https://'+shop+'/admin/oauth/authorize',token:'https://'+shop+'/admin/oauth/access_token',resource:'https://'+shop+'/admin/api/'+SHOPIFY_API_VERSION+'/'};}
const empty={type:'object',properties:{},additionalProperties:false};
const uuid='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const idSchema=k=>({type:'object',properties:{[k]:{type:'string',pattern:uuid}},required:[k],additionalProperties:false});
const strSchema=(k,max)=>({type:'object',properties:{[k]:{type:'string',maxLength:max}},additionalProperties:false});
const meetingSchema={type:'object',properties:{meeting_id:{type:'string',pattern:'^[0-9]{9,15}$'}},required:['meeting_id'],additionalProperties:false};
const fileKeySchema={type:'object',properties:{file_key:{type:'string',pattern:'^[A-Za-z0-9]{10,64}$'}},required:['file_key'],additionalProperties:false};
const folderSchema={type:'object',properties:{folder_id:{type:'string',pattern:'^(root|[A-Za-z0-9_-]{1,64})$'}},additionalProperties:false};
const productSchema={type:'object',properties:{product_id:{type:'string',pattern:'^[0-9]{1,32}$'}},required:['product_id'],additionalProperties:false};
const driveItemPattern='^[A-Za-z0-9!_-]{1,128}$';
const driveItemSchema={type:'object',properties:{item_id:{type:'string',pattern:driveItemPattern}},required:['item_id'],additionalProperties:false};
const driveListSchema={type:'object',properties:{item_id:{type:'string',pattern:driveItemPattern}},additionalProperties:false};
const googleProjectQuerySchema={type:'object',properties:{query:{type:'string',maxLength:200}},additionalProperties:false};
const googleProjectIdSchema={type:'object',properties:{project_id:{type:'string',pattern:'^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,30})$'}},required:['project_id'],additionalProperties:false};
const microsoftSiteQuerySchema={type:'object',properties:{query:{type:'string',minLength:1,maxLength:200}},required:['query'],additionalProperties:false};
const microsoftSiteIdSchema={type:'object',properties:{site_id:{type:'string',pattern:'^[A-Za-z0-9.-]{1,128},[0-9a-fA-F-]{36},[0-9a-fA-F-]{36}$'}},required:['site_id'],additionalProperties:false};
const microsoftTeamIdSchema={type:'object',properties:{team_id:{type:'string',pattern:uuid}},required:['team_id'],additionalProperties:false};
const boxItemIdSchema={type:'object',properties:{file_id:{type:'string',pattern:'^[0-9]{1,30}$'}},required:['file_id'],additionalProperties:false};
const boxFolderIdSchema={type:'object',properties:{folder_id:{type:'string',pattern:'^[0-9]{1,30}$'}},required:['folder_id'],additionalProperties:false};
export const readTools={
    'outlook-rest':[{name:'get_me',description:'Read basic Microsoft profile (no email)',inputSchema:empty,scope:'User.Read'},{name:'list_messages',description:'Read up to 25 message metadata entries; no body or attachments',inputSchema:empty,scope:'Mail.ReadBasic'}],
    'google-cloud-rest':[{name:'search_projects',description:'Search up to 25 Google Cloud projects the user can view; metadata only',inputSchema:googleProjectQuerySchema,scope:'https://www.googleapis.com/auth/cloud-platform.read-only'},{name:'get_project',description:'Read one Google Cloud project metadata record; no IAM policy or resource changes',inputSchema:googleProjectIdSchema,scope:'https://www.googleapis.com/auth/cloud-platform.read-only'}],
    'microsoft-enterprise-rest':[{name:'search_sites',description:'Search up to 25 SharePoint sites by keyword; metadata only',inputSchema:microsoftSiteQuerySchema,scope:'Sites.Read.All'},{name:'get_site',description:'Read one SharePoint site metadata record; no files or lists',inputSchema:microsoftSiteIdSchema,scope:'Sites.Read.All'},{name:'list_joined_teams',description:'List up to 25 teams the signed-in work account belongs to; metadata only',inputSchema:empty,scope:'Team.ReadBasic.All'},{name:'list_channels',description:'List up to 25 channel metadata entries for one joined team; no messages',inputSchema:microsoftTeamIdSchema,scope:'Channel.ReadBasic.All'}],
  'box-rest':[{name:'list_root_items',description:'List up to 25 Box root-folder item metadata entries; no file content',inputSchema:empty,scope:'root_readonly'},{name:'get_file_metadata',description:'Read metadata for one Box file; never downloads content',inputSchema:boxItemIdSchema,scope:'root_readonly'},{name:'get_folder_metadata',description:'Read metadata for one Box folder; no child enumeration',inputSchema:boxFolderIdSchema,scope:'root_readonly'}],
 'onedrive-rest':[{name:'get_me',description:'Read basic Microsoft profile (no email)',inputSchema:empty,scope:'User.Read'},{name:'list_drive_items',description:'List up to 25 OneDrive item metadata entries in the root or one folder; no file content or download links',inputSchema:driveListSchema,scope:'Files.Read'},{name:'get_drive_item',description:'Read one OneDrive item metadata entry; no file content or download links',inputSchema:driveItemSchema,scope:'Files.Read'}],
 'dropbox-rest':[{name:'get_me',description:'Read Dropbox account ID and display name only',inputSchema:empty,scope:'account_info.read'},{name:'list_folder',description:'Read up to 25 entries in one folder; no file content',inputSchema:strSchema('path',512),scope:'files.metadata.read'}],
  'notion-rest':[{name:'search_pages',description:'Search shared Notion pages by title',inputSchema:strSchema('query',200)},{name:'get_page',description:'Read one shared page title and metadata',inputSchema:idSchema('page_id')},{name:'list_blocks',description:'Read up to 25 immediate text blocks of a shared page or block',inputSchema:idSchema('block_id')}],
 'zoom-rest':[{name:'get_me',description:'Read Zoom user id, display name, type and timezone (no email)',inputSchema:empty,scope:'user:read:user'},{name:'list_meetings',description:'List up to 25 scheduled meetings; no join links or passwords',inputSchema:empty,scope:'meeting:read:list_meetings'},{name:'get_meeting',description:'Read one meeting schedule metadata; no join links or passwords',inputSchema:meetingSchema,scope:'meeting:read:meeting'}],
 'figma-rest':[{name:'get_me',description:'Read Figma user id and handle (no email)',inputSchema:empty,scope:'current_user:read'},{name:'get_file_metadata',description:'Read Figma file name, folder, editor type and timestamps; no content or thumbnails',inputSchema:fileKeySchema,scope:'file_metadata:read'}],
  'canva-rest':[{name:'get_me',description:'Read Canva user and team IDs only',inputSchema:empty,scope:'profile:read'},{name:'list_designs',description:'List up to 25 design metadata entries; no design URLs or thumbnails',inputSchema:strSchema('query',255),scope:'design:meta:read'},{name:'list_folder_items',description:'List up to 25 items in one folder (default root); metadata only',inputSchema:folderSchema,scope:'folder:read'}],
 'shopify-rest':[{name:'get_shop',description:'Read Shopify shop name, domain, currency and plan (no email or address)',inputSchema:empty,scope:'read_products'},{name:'list_products',description:'List up to 25 product metadata entries; no descriptions or images',inputSchema:empty,scope:'read_products'},{name:'get_product',description:'Read one product metadata and up to 5 variant prices; no descriptions or images',inputSchema:productSchema,scope:'read_products'}]
};
const text=(v,max=200)=>typeof v==='string'?v.slice(0,max):null;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const only=(a,k)=>Object.keys(a).length===1&&typeof a[k]==='string'&&new RegExp(uuid).test(a[k]);
const optional=(a,k,max)=>Object.keys(a).every(x=>x===k)&&(a[k]===undefined||typeof a[k]==='string'&&a[k].length<=max&&!/[\x00-\x1f\x7f]/.test(a[k]));
const arr=v=>{if(!Array.isArray(v))fail(503,'Invalid provider read response');return v.slice(0,25).filter(object);};
const record=(v,key='id')=>{if(!object(v)||typeof v[key]!=='string'||!v[key])fail(503,'Invalid provider read response');return v;};
const int=v=>Number.isSafeInteger(v)?v:null;
const onlyPattern=(a,k,re)=>Object.keys(a).length===1&&typeof a[k]==='string'&&re.test(a[k]);
const rich=v=>Array.isArray(v)?v.slice(0,25).map(x=>text(x?.plain_text,1000)??'').join('').slice(0,2000):'';
const page=v=>({id:text(v.id,128),title:rich(Object.values(object(v.properties)?v.properties:{}).find(p=>p?.type==='title')?.title),last_edited_time:text(v.last_edited_time,64)});
export async function readProviderCall(p,access,t,args,request,jsonResponse){
 let route,body,project;
   const none=Object.keys(args).length===0;
      if(p.mode==='box-rest'){
   const itemView=v=>{const r=record(v);return {item_id:text(r.id,64),type:text(r.type,16),name:text(r.name,255),size:Number.isSafeInteger(r.size)&&r.size>=0?r.size:null,created_at:text(r.created_at,64),modified_at:text(r.modified_at,64)};};
   if(t.name==='list_root_items'&&none){route='folders/0/items?limit=25&offset=0&fields=id,type,name,size,created_at,modified_at';project=v=>({items:arr(v?.entries).map(itemView),has_more:Number.isSafeInteger(v?.total_count)&&v.total_count>arr(v?.entries).length});}
   if(t.name==='get_file_metadata'&&onlyPattern(args,'file_id',/^[0-9]{1,30}$/)){route='files/'+args.file_id+'?fields=id,type,name,size,created_at,modified_at';project=itemView;}
   if(t.name==='get_folder_metadata'&&onlyPattern(args,'folder_id',/^[0-9]{1,30}$/)){route='folders/'+args.folder_id+'?fields=id,type,name,created_at,modified_at';project=itemView;}
  }
  if(p.mode==='microsoft-enterprise-rest'){
   const siteView=v=>({site_id:text(v.id,256),display_name:text(v.displayName,200),created_at:text(v.createdDateTime,64),modified_at:text(v.lastModifiedDateTime,64)});
   const teamView=v=>({team_id:text(v.id,64),display_name:text(v.displayName,200),is_archived:v.isArchived===true});
   const channelView=v=>({channel_id:text(v.id,64),display_name:text(v.displayName,200),membership_type:text(v.membershipType,32)});
   if(t.name==='search_sites'&&Object.keys(args).length===1&&typeof args.query==='string'&&args.query.length>=1&&args.query.length<=200){route='sites?search='+encodeURIComponent(args.query);project=v=>({sites:arr(v?.value).map(siteView),has_more:typeof v['@odata.nextLink']==='string'});}
   if(t.name==='get_site'&&onlyPattern(args,'site_id',/^[A-Za-z0-9.-]{1,128},[0-9a-fA-F-]{36},[0-9a-fA-F-]{36}$/)){route='sites/'+args.site_id+'?$select=id,displayName,createdDateTime,lastModifiedDateTime';project=siteView;}
   if(t.name==='list_joined_teams'&&none){route='me/joinedTeams';project=v=>({teams:arr(v?.value).map(teamView),has_more:typeof v['@odata.nextLink']==='string'});}
   if(t.name==='list_channels'&&onlyPattern(args,'team_id',new RegExp(uuid))){route='teams/'+args.team_id+'/channels';project=v=>({channels:arr(v?.value).map(channelView),has_more:typeof v['@odata.nextLink']==='string'});}
  }
  if(p.mode==='google-cloud-rest'){
   const projectView=v=>{const r=record(v,'projectId');return {project_id:text(r.projectId,128),resource_name:text(r.name,128),display_name:text(r.displayName,200),state:text(r.state,32),create_time:text(r.createTime,64),parent:text(r.parent,128)};};
   if(t.name==='search_projects'&&optional(args,'query',200)){route='./projects:search?pageSize=25'+(args.query?'&query='+encodeURIComponent(args.query):'');project=v=>({projects:arr(v?.projects).map(projectView),has_more:typeof v?.nextPageToken==='string'&&v.nextPageToken.length>0});}
   if(t.name==='get_project'&&onlyPattern(args,'project_id',/^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,30})$/)){route='projects/'+args.project_id;project=projectView;}
  }
 if(p.mode==='outlook-rest'){
  if(t.name==='get_me'&&none){route='me?$select=id,displayName';project=v=>({id:text(record(v).id,512),display_name:text(v.displayName)});}
  if(t.name==='list_messages'&&none){route='me/messages?$top=25&$select=id,subject,receivedDateTime,isRead,hasAttachments';project=v=>({messages:arr(v?.value).map(m=>({id:text(m.id,1024),subject:text(m.subject,500),received_at:text(m.receivedDateTime,64),is_read:m.isRead===true,has_attachments:m.hasAttachments===true})),has_more:typeof v['@odata.nextLink']==='string'});}
 }
   if(p.mode==='onedrive-rest'){
   const item=v=>({id:text(v.id,256),name:text(v.name,255),kind:object(v.folder)?'folder':object(v.file)?'file':'item',size:Number.isSafeInteger(v.size)?v.size:null,mime_type:text(v.file?.mimeType,128),child_count:int(v.folder?.childCount),modified_at:text(v.lastModifiedDateTime,64)});
   const validItem=args=>Object.keys(args).every(k=>k==='item_id')&&(args.item_id===undefined||typeof args.item_id==='string'&&/^[A-Za-z0-9!_-]{1,128}$/.test(args.item_id));
   const select='$top=25&$select=id,name,size,file,folder,lastModifiedDateTime';
   if(t.name==='get_me'&&none){route='me?$select=id,displayName';project=v=>({id:text(record(v).id,512),display_name:text(v.displayName)});}
   if(t.name==='list_drive_items'&&validItem(args)){route=(args.item_id?'me/drive/items/'+args.item_id+'/children?':'me/drive/root/children?')+select;project=v=>({items:arr(v?.value).map(item),has_more:typeof v['@odata.nextLink']==='string'});}
   if(t.name==='get_drive_item'&&onlyPattern(args,'item_id',/^[A-Za-z0-9!_-]{1,128}$/)){route='me/drive/items/'+args.item_id+'?$select=id,name,size,file,folder,lastModifiedDateTime,createdDateTime';project=v=>({...item(record(v)),created_at:text(v.createdDateTime,64)});}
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
  if(p.mode==='zoom-rest'){
  if(t.name==='get_me'&&none){route='users/me';project=v=>{const u=record(v);const name=text(u.display_name)??([text(u.first_name,100),text(u.last_name,100)].filter(Boolean).join(' ').slice(0,200)||null);return {id:text(u.id,128),display_name:name,type:int(u.type),timezone:text(u.timezone,64)};};}
  if(t.name==='list_meetings'&&none){route='users/me/meetings?type=scheduled&page_size=25';project=v=>({meetings:arr(v?.meetings).map(m=>({id:int(m.id)??text(m.id,32),topic:text(m.topic,200),type:int(m.type),start_time:text(m.start_time,64),duration:int(m.duration),timezone:text(m.timezone,64)})),has_more:typeof v.next_page_token==='string'&&v.next_page_token.length>0});}
  if(t.name==='get_meeting'&&onlyPattern(args,'meeting_id',/^[0-9]{9,15}$/)){route='meetings/'+args.meeting_id;project=v=>{if(!object(v)||!(int(v.id)!==null||typeof v.id==='string'&&v.id))fail(503,'Invalid provider read response');return {id:int(v.id)??text(v.id,32),topic:text(v.topic,200),type:int(v.type),status:text(v.status,32),start_time:text(v.start_time,64),duration:int(v.duration),timezone:text(v.timezone,64),agenda:text(v.agenda,200)};};}
 }
 if(p.mode==='figma-rest'){
  if(t.name==='get_me'&&none){route='me';project=v=>({id:text(record(v).id,128),handle:text(v.handle,64)});}
  if(t.name==='get_file_metadata'&&onlyPattern(args,'file_key',/^[A-Za-z0-9]{10,64}$/)){route='files/'+args.file_key+'/meta';project=v=>{const f=object(v?.file)?v.file:null;if(!f||typeof f.name!=='string')fail(503,'Invalid provider read response');return {name:text(f.name,200),folder_name:text(f.folder_name,200),last_touched_at:text(f.last_touched_at,64),editor_type:text(f.editorType,32),version:text(f.version,128),role:text(f.role,32),link_access:text(f.link_access,32)};};}
 }
 if(p.mode==='canva-rest'){
  if(t.name==='get_me'&&none){route='users/me';project=v=>{const tu=record(v?.team_user,'user_id');return {user_id:text(tu.user_id,128),team_id:text(tu.team_id,128)};};}
  if(t.name==='list_designs'&&optional(args,'query',255)){route='designs?limit=25'+(args.query?'&query='+encodeURIComponent(args.query):'');project=v=>({designs:arr(v?.items).map(d=>({id:text(d.id,128),title:text(d.title,200),page_count:int(d.page_count),created_at:int(d.created_at),updated_at:int(d.updated_at),design_types:Array.isArray(d.design_types)?d.design_types.slice(0,10).filter(x=>typeof x==='string').map(x=>x.slice(0,32)):[]})),has_more:typeof v.continuation==='string'&&v.continuation.length>0});}
  if(t.name==='list_folder_items'&&Object.keys(args).every(k=>k==='folder_id')&&(args.folder_id===undefined||typeof args.folder_id==='string'&&/^(root|[A-Za-z0-9_-]{1,64})$/.test(args.folder_id))){route='folders/'+(args.folder_id??'root')+'/items?limit=25';project=v=>({items:arr(v?.items).map(i=>{const s=object(i.design)?i.design:object(i.folder)?i.folder:object(i.image)?i.image:object(i.brand_template)?i.brand_template:{};return {type:text(i.type,32),id:text(s.id,128),name:text(s.title??s.name,200),updated_at:int(s.updated_at)};}),has_more:typeof v.continuation==='string'&&v.continuation.length>0});}
 }
  if(p.mode==='shopify-rest'){
  // Fixed GraphQL Admin API queries only; the shop host comes from the
  // vault-derived resource, never from tool arguments.
  let query,variables,projectShop;
  const product=v=>({id:text(v?.id,128),title:text(v?.title,200),status:text(v?.status,32),updated_at:text(v?.updatedAt,64)});
  if(t.name==='get_shop'&&none){query='{shop{name myshopifyDomain currencyCode plan{displayName}}}';projectShop=v=>{const s=object(v?.shop)?v.shop:null;if(!s||typeof s.myshopifyDomain!=='string'||!s.myshopifyDomain)fail(503,'Invalid provider read response');return {name:text(s.name,200),domain:text(s.myshopifyDomain,128),currency:text(s.currencyCode,16),plan:text(s.plan?.displayName,64)};};}
  if(t.name==='list_products'&&none){query='{products(first:25,sortKey:UPDATED_AT,reverse:true){nodes{id title status updatedAt} pageInfo{hasNextPage}}}';projectShop=v=>({products:arr(v?.products?.nodes).map(product),has_more:v?.products?.pageInfo?.hasNextPage===true});}
  if(t.name==='get_product'&&onlyPattern(args,'product_id',/^[0-9]{1,32}$/)){query='query($id:ID!){product(id:$id){id title status updatedAt variants(first:5){nodes{id title price}}}}';variables={id:'gid://shopify/Product/'+args.product_id};projectShop=v=>{if(!object(v?.product))fail(503,'Invalid provider read response');return {...product(v.product),variants:arr(v.product.variants?.nodes).slice(0,5).map(x=>({id:text(x.id,128),title:text(x.title,200),price:text(x.price,32)}))};};}
  if(!query||!projectShop)fail(400,'Invalid REST arguments');
  const shopUrl=new URL('graphql.json',p.resource);
  if(!shopUrl.href.startsWith(p.resource))fail(400,'Invalid REST destination');
  const shopResponse=await request(shopUrl.href,{method:'POST',headers:{'x-shopify-access-token':access,accept:'application/json','content-type':'application/json'},body:JSON.stringify({query,...(variables?{variables}:{})}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(shopResponse.status===429){await shopResponse.body?.cancel();fail(429,'Provider rate limited');}
  if(!shopResponse.ok){await shopResponse.body?.cancel();fail(503,'Provider REST request failed');}
  const shopValue=await jsonResponse(shopResponse);
  if(!object(shopValue)||Array.isArray(shopValue.errors)&&shopValue.errors.length||!object(shopValue.data))fail(503,'Invalid provider read response');
  return {content:[{type:'text',text:JSON.stringify(projectShop(shopValue.data))}]};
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
// Figma access tokens live 90 days, beyond the generic grant bound, and the
// refresh response omits refresh_token because the refresh token is reusable.
// Accept the documented lifetime, keep the local renewal bound at 7 days, and
// let the generic refresh merge retain the stored refresh token.
export function figmaGrant(v){
 const valid=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&!/\s/.test(x);
 if(!valid(v.access_token)||String(v.token_type).toLowerCase()!=='bearer')fail(503,'Invalid Figma grant');
 if(v.refresh_token!==undefined&&!valid(v.refresh_token))fail(503,'Invalid Figma grant');
 if(!Number.isSafeInteger(v.expires_in)||v.expires_in<1||v.expires_in>7776000)fail(503,'Invalid Figma grant lifetime');
 return {access:v.access_token,refresh:valid(v.refresh_token)?v.refresh_token:null,expiresAt:new Date(Date.now()+Math.min(v.expires_in,604800)*1000).toISOString()};
}
// Shopify expiring offline tokens (mandatory for apps created on or after
// 2026-12-01): comma-separated scope string, rotating refresh token with a
// 90-day lifetime, no token_type field. Require the refresh token so a
// non-expiring grant can never be stored silently, attest exactly the
// configured read scopes (any write_* rejects), cap local renewal at 7 days.
export function shopifyGrant(p,v){
 const valid=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&!/\s/.test(x);
 if(!valid(v.access_token)||!valid(v.refresh_token))fail(503,'Invalid Shopify grant');
 if(typeof v.scope!=='string'||!v.scope)fail(503,'Invalid Shopify grant');
 const granted=v.scope.split(',').map(s=>s.trim()).filter(Boolean);
 if(granted.some(s=>s.startsWith('write_')||!p.scopes.includes(s))||p.scopes.some(s=>!granted.includes(s)))fail(503,'Invalid Shopify grant scopes');
 if(!Number.isSafeInteger(v.expires_in)||v.expires_in<1||v.expires_in>7776000)fail(503,'Invalid Shopify grant lifetime');
 if(v.refresh_token_expires_in!==undefined&&(!Number.isSafeInteger(v.refresh_token_expires_in)||v.refresh_token_expires_in<1||v.refresh_token_expires_in>7776000))fail(503,'Invalid Shopify grant lifetime');
 return {access:v.access_token,refresh:v.refresh_token,expiresAt:new Date(Date.now()+Math.min(v.expires_in,604800)*1000).toISOString()};
}
