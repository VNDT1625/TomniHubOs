type Message = { role: string; content: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Use the selected local engine's own chat template and tokenizer, not an unrelated tokenizer. */
export async function countLocalChatTokens(endpoint: URL, model: string, messages: Message[], fetchImpl: Fetch, signal: AbortSignal): Promise<number> {
  const post = async (route: string, body: unknown) => {
    try {
      const response = await fetchImpl(new URL(route, endpoint).toString(), {
        method: 'POST', headers: {'content-type':'application/json'}, body:JSON.stringify(body),
        signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]), redirect:'error',
      });
      if (!response.ok) throw Error('tokenizer unavailable');
      return await response.json();
    } catch {
      if (signal.aborted) throw signal.reason;
      throw Error('LOCAL_CONTEXT_TOKENIZER_UNAVAILABLE');
    }
  };
  // llama.cpp-compatible API. OpenAI chat endpoints alone do not guarantee tokenizer support.
  const template = await post('/apply-template',{model,messages,add_generation_prompt:true});
  if (typeof template?.prompt !== 'string' || template.prompt.length > 4_000_000) throw Error('LOCAL_CONTEXT_TOKENIZER_UNAVAILABLE');
  const result = await post('/tokenize',{model,content:template.prompt,add_special:true,parse_special:true});
  if (!Array.isArray(result?.tokens) || result.tokens.length > 4_000_000 || !result.tokens.every((token: unknown)=>typeof token==='number' && Number.isSafeInteger(token) && token>=0)) throw Error('LOCAL_CONTEXT_TOKENIZER_UNAVAILABLE');
  return result.tokens.length;
}

/** Never slice the current request, pinned facts, system instructions or surrogate pairs.
 * Optional context is an entire Main-owned block. If it cannot fit, omit it and recount. */
export async function fitLocalChatContext(required: Message[], optional: string | undefined, limit: number | null,
  count: (messages: Message[])=>Promise<number>): Promise<{messages: Message[]; omitted: boolean}> {
  const withContext = optional ? required.map((message,index)=>index===required.length-1 ? {...message,content:optional+'\n\n'+message.content} : message) : required;
  if (limit===null || await count(withContext)<=limit) return {messages:withContext,omitted:false};
  if (optional && await count(required)<=limit) return {messages:required,omitted:true};
  throw Error('LOCAL_CONTEXT_TOKEN_LIMIT_EXCEEDED');
}
