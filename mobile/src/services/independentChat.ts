import axios from 'axios';
export type IndependentMessage = { role: 'user' | 'assistant'; content: string };
export function modelEndpoint(value: string): string {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error('Use a valid HTTPS model API URL.');
  const path = u.pathname.replace(/\/+$/, '');
  return u.origin + (path || '/v1') + '/chat/completions';
}
export async function independentReply(base: string, apiKey: string, model: string, messages: IndependentMessage[]): Promise<string> {
  if (!apiKey.trim() || !model.trim()) throw new Error('Model and API key are required.');
  const {data} = await axios.post(modelEndpoint(base), {model:model.trim(), messages, stream:false}, {headers:{Authorization:'Bearer '+apiKey.trim()},timeout:60000});
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) throw new Error('No text response from model.');
  return reply;
}
