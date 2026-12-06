// Muse deployment candidate, not deployed. Only the two broker path families.
const HOST='omni-mcp.xyz', TARGET='mcp.omni-mcp.xyz';
const allowedHeaders=['accept','content-type','authorization','mcp-protocol-version','mcp-session-id','last-event-id'];
const callbackPaths=new Set(['/oauth/callback/hubspot','/v1/oauth-mcp/callback']);
const responseHeaders=['content-type','mcp-protocol-version','mcp-session-id','retry-after','www-authenticate'];
const reply=(status,error)=>Response.json({error},{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}});
export async function forward(request,upstreamFetch=fetch){
 const incoming=new URL(request.url);
 if(incoming.protocol!=='https:'||incoming.hostname!==HOST||incoming.port||incoming.username||incoming.password)return reply(404,'Not found');
 if(!(/^\/oauth\//.test(incoming.pathname)||/^\/v1\/oauth-mcp\//.test(incoming.pathname)||incoming.pathname==='/v1/oauth-mcp'))return reply(404,'Not found');
 if(!['GET','POST','DELETE','HEAD','OPTIONS'].includes(request.method))return reply(405,'Method not allowed');
 // Browser OAuth callback must be GET; no identity credentials are forwarded on callback routes.
 const callback=callbackPaths.has(incoming.pathname);
 if(callback&&request.method!=='GET')return reply(405,'Method not allowed');
 const target=new URL(incoming.href);target.hostname=TARGET;
 const headers=new Headers();
 for(const key of allowedHeaders){
  const value=request.headers.get(key);
  if(value!==null&&(!callback||key==='accept'))headers.set(key,value);
 }
 headers.set('cache-control','no-store');
 try{
  const options={method:request.method,headers,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(65000)};
  if(request.method!=='GET'&&request.method!=='HEAD'&&request.body)options.body=request.body;
  const upstream=await upstreamFetch(target.href,options);
  // Never follow a redirect with a bearer token, and do not forward arbitrary Locations.
  if(upstream.status>=300&&upstream.status<400){await upstream.body?.cancel();return reply(502,'Unexpected broker redirect');}
  const out=new Headers({'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'});
  for(const key of responseHeaders){const value=upstream.headers.get(key);if(value!==null)out.set(key,value);}
  return new Response(upstream.body,{status:upstream.status,headers:out});
 }catch{return reply(502,'Broker upstream unavailable');}
}
export default {fetch:request=>forward(request)};
