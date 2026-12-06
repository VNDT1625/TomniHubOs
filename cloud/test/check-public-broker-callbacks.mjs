// Read-only public ingress preflight. Never send OAuth codes, state, cookies or credentials.
const domains=['mcp.omni-mcp.xyz','omni-mcp.xyz'];
const paths=['/oauth/callback/hubspot','/v1/oauth-mcp/callback'];
const expected='OAuth authorization failed; return to Tomny.';
let failed=0;
for(const domain of domains){
 for(const path of paths){
  let status='NETWORK_ERROR',ok=false;
  try{
   const res=await fetch('https://'+domain+path,{method:'GET',headers:{accept:'application/json','cache-control':'no-cache'},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
   status=res.status;
   const type=res.headers.get('content-type')??'';
   const reader=res.body?.getReader();
   if(reader){
    const chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096)throw Error('response too large');chunks.push(value);}}
    finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    if(status===400&&type.includes('application/json')){
     const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));
     ok=v?.error===expected;
    }
   }
  }catch{}
  console.log(domain+path+' HTTP '+status+' '+(ok?'PASS':'FAIL'));
  if(!ok)failed++;
 }
}
console.log(failed?'PUBLIC_CALLBACK_PREFLIGHT_BLOCKED':'PUBLIC_CALLBACK_PREFLIGHT_PASS');
process.exitCode=failed?1:0;
// Passing is necessary, not sufficient: operator must verify origin routing,
// TLS, registered redirect URIs and preserved IDE access before enabling OAuth.
