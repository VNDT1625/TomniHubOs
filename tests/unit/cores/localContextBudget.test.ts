import { describe, expect, it, vi } from 'vitest';
import { LoopbackOpenAiAdapter } from '@process/experimentalCore/adapters/loopbackOpenAiAdapter';
import { fitLocalChatContext } from '@process/experimentalCore/adapters/localContextBudget';
import { DEFAULT_LOCAL_INFERENCE, parseLocalInference } from '@/common/config/localInference';
const target = {id:'local-openai',name:'Local',protocol:'loopback-openai' as const,candidates:[],args:[],detail:'',detected:true,available:true,runnable:true};
const input = {sessionId:'fixture',target,prompt:'Keep my request nguyên vẹn 👋',workspace:process.cwd(),modelKey:'fixture-model',permissionMode:'read-only' as const,signal:new AbortController().signal,emit:vi.fn(),requestPermission:async()=>false};
describe('local context token limit',()=>{
  it('migrates old settings and rejects fractional and out-of-range limits',()=>{
    expect(parseLocalInference({temperature:null,topP:null,maxInputBytes:null,fallbackModel:null})).toEqual(DEFAULT_LOCAL_INFERENCE);
    for(const value of [0,127,128.5,262145]) expect(parseLocalInference({...DEFAULT_LOCAL_INFERENCE,maxContextTokens:value})).toBeNull();
  });
  it('drops only the whole optional context and preserves all required messages',async()=>{
    const required=[{role:'system',content:'Keep policy'},{role:'user',content:input.prompt}];
    const count=vi.fn(async messages=>messages[1].content===input.prompt?60:160);
    expect(await fitLocalChatContext(required,'old history',128,count)).toEqual({messages:required,omitted:true});
    expect(count).toHaveBeenCalledTimes(2);
    await expect(fitLocalChatContext(required,undefined,128,async()=>129)).rejects.toThrow('LOCAL_CONTEXT_TOKEN_LIMIT_EXCEEDED');
  });
  it('counts the actual rendered chat template via local tokenizer, removes optional history before the completion',async()=>{
    const requests: Array<{route:string;body:any;redirect?:RequestRedirect}>=[];
    const fetchImpl=vi.fn(async(url:string,init?:RequestInit)=>{
      const route=new URL(url).pathname; const body=JSON.parse(String(init?.body));
      requests.push({route,body,redirect:init?.redirect});
      if(route==='/apply-template') return Response.json({prompt:JSON.stringify(body.messages)});
      if(route==='/tokenize') return Response.json({tokens:Array(body.content.includes('OLD HISTORY')?200:64).fill(1)});
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n');
    });
    const adapter=new LoopbackOpenAiAdapter({fetchImpl,readInference:async()=>({...DEFAULT_LOCAL_INFERENCE,maxContextTokens:128})});
    await adapter.run({...input,localOptionalContext:'OLD HISTORY'});
    expect(requests.map(r=>r.route)).toEqual(['/apply-template','/tokenize','/apply-template','/tokenize','/v1/chat/completions']);
    expect(requests.every(r=>r.redirect==='error')).toBe(true);
    expect(requests.at(-1)?.body.messages[1].content).toBe(input.prompt);
    expect(requests.at(-1)?.body.model).toBe('fixture-model');
    expect(requests[2].body.messages).toEqual(requests.at(-1)?.body.messages);
  });
    it('never sends optional data beyond the byte safety limit to the tokenizer',async()=>{
    const requests:string[]=[];
    const fetchImpl=vi.fn(async(url:string,init?:RequestInit)=>{
      requests.push(String(init?.body));
      if(new URL(url).pathname==='/apply-template') return Response.json({prompt:'fixture'});
      if(new URL(url).pathname==='/tokenize') return Response.json({tokens:Array(64).fill(1)});
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n');
    });
    await new LoopbackOpenAiAdapter({fetchImpl,readInference:async()=>({...DEFAULT_LOCAL_INFERENCE,maxContextTokens:128,maxInputBytes:1024})}).run({...input,localOptionalContext:'OLD'.repeat(1000)});
    expect(requests).toHaveLength(3);
    expect(requests.every(body=>!body.includes('OLD'))).toBe(true);
  });
  it('fails closed before completion when tokenizer is unavailable or required input exceeds limit',async()=>{
    const unavailable=vi.fn(async()=>new Response('{}',{status:404}));
    const adapter=new LoopbackOpenAiAdapter({fetchImpl:unavailable,readInference:async()=>({...DEFAULT_LOCAL_INFERENCE,maxContextTokens:128})});
    await expect(adapter.run(input)).rejects.toThrow('LOCAL_CONTEXT_TOKENIZER_UNAVAILABLE');
    expect(unavailable).toHaveBeenCalledTimes(1);
    const oversized=vi.fn(async(url:string)=>new URL(url).pathname==='/apply-template'?Response.json({prompt:'fixture'}):Response.json({tokens:Array(129).fill(1)}));
    await expect(new LoopbackOpenAiAdapter({fetchImpl:oversized,readInference:async()=>({...DEFAULT_LOCAL_INFERENCE,maxContextTokens:128})}).run(input)).rejects.toThrow('LOCAL_CONTEXT_TOKEN_LIMIT_EXCEEDED');
    expect(oversized).toHaveBeenCalledTimes(2);
  });
});
