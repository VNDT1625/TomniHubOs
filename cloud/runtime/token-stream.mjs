// Only visible assistant content, never reasoning, tool arguments or raw provider metadata.
export function providerText(onText){
 const decoder=new TextDecoder();let pending='',text='',done=false;
 function line(s){
  if(done||!s.startsWith('data:'))return;
  const raw=s.slice(5).trim();if(raw==='[DONE]'){done=true;return;}
  let v;try{v=JSON.parse(raw);}catch{return;}
  const choice=Array.isArray(v?.choices)?v.choices.find(c=>c?.index===0)??(v.choices.length===1&&v.choices[0]?.index===undefined?v.choices[0]:null):null;
  const delta=choice?.delta?.content;
  if(typeof delta!=='string'||!delta||text.length+delta.length>32000)return;
  text+=delta;onText(text);
 }
 return {push(bytes){pending+=decoder.decode(bytes,{stream:true});if(pending.length>262144)throw Error('Provider frame limit');let n;while((n=pending.indexOf('\n'))>=0){line(pending.slice(0,n).replace(/\r$/,''));pending=pending.slice(n+1);}}};
}
export async function readRuntimeStream(body,onPartial){
 const reader=body.getReader(),decoder=new TextDecoder();let pending='',total=0,last='',receipt;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>8388608)throw Error('Runtime stream limit');
   pending+=decoder.decode(value,{stream:true});let n;
   while((n=pending.indexOf('\n'))>=0){
    const line=pending.slice(0,n);pending=pending.slice(n+1);if(!line)continue;
    if(line.length>262144||receipt)throw Error('Invalid runtime stream');
    const v=JSON.parse(line);
    if(v.type==='partial'){
     if(typeof v.text!=='string'||v.text.length>32000||!v.text.startsWith(last))throw Error('Invalid runtime partial');
     if(v.text!==last){last=v.text;await onPartial(last);}
    }else if(v.type==='receipt'){receipt=v.receipt;}
    else throw Error('Invalid runtime event');
   }
   if(pending.length>262144)throw Error('Runtime frame limit');
  }
  if(pending||!receipt)throw Error('Incomplete runtime receipt');return receipt;
 }catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
}
