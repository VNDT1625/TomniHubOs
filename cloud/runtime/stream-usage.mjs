// Optional provider-reported usage. Never infer zero from missing data.
export function streamUsage(){
 const decoder=new TextDecoder();let pending='',usage=null,done=false,invalid=false;
 function line(s){
  if(!s.startsWith('data:'))return;
  const raw=s.slice(5).trim();
  if(raw==='[DONE]'){done=true;return;}
  try{
   const u=JSON.parse(raw)?.usage;
   if(u==null)return;
   const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
   if(!valid(u.prompt_tokens)||!valid(u.completion_tokens)){invalid=true;return;}
   const next={inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens};
   if(usage&&(usage.inputTokens!==next.inputTokens||usage.outputTokens!==next.outputTokens)){invalid=true;return;}
   usage=next;
  }catch{/* Non-usage SSE lines do not fabricate usage. */}
 }
 return {push(bytes){
  if(invalid)return;
  pending+=decoder.decode(bytes,{stream:true});
  if(pending.length>262144){invalid=true;pending='';return;}
  let n;while((n=pending.indexOf('\n'))>=0){line(pending.slice(0,n).replace(/\r$/,''));pending=pending.slice(n+1);}
 },finish(){
  pending+=decoder.decode();if(pending)line(pending.replace(/\r$/,''));
  return !invalid&&done?usage:null;
 }};
}
