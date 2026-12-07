import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const origin='https://api.github.com';
export function connectorConfig(env=process.env){
 if(env.TOMNY_GITHUB_CONNECTOR_ENABLED!=='true')return null;
 const raw=env.TOMNY_CONNECTOR_ENCRYPTION_KEY||'',key=Buffer.from(raw,'base64');
 if(key.length!==32||key.toString('base64')!==raw)throw Error('Connector requires a dedicated 32-byte encryption key');
 return {key};
}
export function encryptCredential(key,owner,token){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from('tomny-connector:v1:github:'+owner));
 const bytes=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
 return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),bytes.toString('base64url')].join('.');
}
export function decryptCredential(key,owner,value){
 const [version,iv,tag,bytes,...extra]=value.split('.');
 if(version!=='v1'||extra.length||!iv||!tag||!bytes||value.length>4096)throw Error('Invalid encrypted credential');
 const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));
 cipher.setAAD(Buffer.from('tomny-connector:v1:github:'+owner));cipher.setAuthTag(Buffer.from(tag,'base64url'));
 return Buffer.concat([cipher.update(Buffer.from(bytes,'base64url')),cipher.final()]).toString('utf8');
}
export function validToken(value){
 return typeof value==='string'&&/^github_pat_[A-Za-z0-9_]{20,250}$/.test(value);
}
export async function githubRead(token,resource,request=fetch){
 const routes={identity:'/user',repos:'/user/repos?per_page=50&sort=updated&direction=desc'};
 if(!Object.hasOwn(routes,resource)||!validToken(token))fail(400,'Invalid connector request');
 const response=await request(origin+routes[resource],{method:'GET',headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','user-agent':'Tomny-Cloud','x-github-api-version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(12000)});
 if(response.status===401||response.status===403)fail(403,'GitHub denied access; check token permissions or expiry');
 if(!response.ok||!response.body)fail(503,'GitHub unavailable');
 let length=0;const chunks=[];
 const reader=response.body.getReader();
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>1024*1024)fail(503,'GitHub response too large');chunks.push(Buffer.from(value));}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(resource==='identity'){
  if(typeof value.login!=='string'||!(/^[A-Za-z0-9-]{1,100}$/).test(value.login))fail(503,'Invalid GitHub identity');
  return {login:value.login};
 }
 if(!Array.isArray(value))fail(503,'Invalid GitHub response');
 return value.slice(0,50).filter(r=>typeof r.full_name==='string'&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r.full_name)).map(r=>({name:r.full_name,private:r.private===true,language:typeof r.language==='string'?r.language.slice(0,80):null,updatedAt:typeof r.updated_at==='string'?r.updated_at:null,url:'https://github.com/'+r.full_name}));
}
export async function connectorsRoute({path,method,owner,db,req,res,body,send,transaction,config,request=fetch}){
 if(path!=='/v1/connectors'&&!path.startsWith('/v1/connectors/'))return false;
 if(path==='/v1/connectors'&&method==='GET'){
  const q=await db.query("SELECT account_login,connected_at FROM hub_connectors WHERE owner_id=$1 AND provider='github'",[owner]);
  send(res,200,{items:[{provider:'github',available:Boolean(config),connected:Boolean(q.rowCount),login:q.rows[0]?.account_login??null,connectedAt:q.rows[0]?.connected_at??null,permissions:['identity:read','repository-metadata:read']}]});return true;
 }
 if(path==='/v1/connectors/github'&&method==='DELETE'){
  await transaction(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);await c.query("DELETE FROM hub_connectors WHERE owner_id=$1 AND provider='github'",[owner]);});
  send(res,200,{ok:true});return true;
 }
 if(!config)fail(503,'GitHub connector not configured');
 if(path==='/v1/connectors/github'&&method==='POST'){
  const i=await body(req);
  if(i.confirm!==true||!validToken(i.token))fail(400,'Explicit consent and a GitHub personal access token required');
  const identity=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const identity=await githubRead(i.token,'identity',request);
   await c.query("INSERT INTO hub_connectors(owner_id,provider,encrypted_credential,account_login) VALUES($1,'github',$2,$3) ON CONFLICT(owner_id,provider) DO UPDATE SET encrypted_credential=excluded.encrypted_credential,account_login=excluded.account_login,connected_at=now()",[owner,encryptCredential(config.key,owner,i.token),identity.login]);
   return identity;
  });
  send(res,200,{provider:'github',connected:true,login:identity.login});return true;
 }
 if(path==='/v1/connectors/github/repos'&&method==='GET'){
  const items=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const q=await c.query("SELECT encrypted_credential FROM hub_connectors WHERE owner_id=$1 AND provider='github'",[owner]);
   if(!q.rowCount)fail(404,'Connect GitHub first');
   return githubRead(decryptCredential(config.key,owner,q.rows[0].encrypted_credential),'repos',request);
  });
  send(res,200,{items});return true;
 }
 fail(404,'Connector action unavailable');
}
