/** Applies only to the direct OpenAI-compatible loopback adapter, not CLI/remote agents. */
export const LOCAL_INFERENCE_KEY = 'ai.localInference' as const;
export type LocalInference = Readonly<{
  temperature: number | null;
  topP: number | null;
    maxInputBytes: number | null;
  maxContextTokens: number | null;
  fallbackModel: string | null;
}>;
export const DEFAULT_LOCAL_INFERENCE: LocalInference = {
    temperature: null, topP: null, maxInputBytes: null, maxContextTokens: null, fallbackModel: null,
};
const modelId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 160 && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(v);
export function parseLocalInference(value: unknown): LocalInference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
    // Existing four-field preferences migrate without enabling a new constraint.
  if (Object.keys(v).some(k => !Object.hasOwn(DEFAULT_LOCAL_INFERENCE,k)) || !['temperature','topP','maxInputBytes','fallbackModel'].every(k=>Object.hasOwn(v,k))) return null;
  const range = (n: unknown, min: number, max: number): n is number => typeof n==='number' && Number.isFinite(n) && n>=min && n<=max;
  if (v.temperature!==null && !range(v.temperature,0,2)) return null;
  if (v.topP!==null && !range(v.topP,0,1)) return null;
  if (v.maxInputBytes!==null && (!range(v.maxInputBytes,1024,512000) || !Number.isInteger(v.maxInputBytes))) return null;
    if (v.fallbackModel!==null && !modelId(v.fallbackModel)) return null;
  const maxContextTokens=Object.hasOwn(v,'maxContextTokens') ? v.maxContextTokens : null;
  if(maxContextTokens!==null && (!range(maxContextTokens,128,262144)||!Number.isInteger(maxContextTokens))) return null;
  return {temperature:v.temperature,topP:v.topP,maxInputBytes:v.maxInputBytes,maxContextTokens,fallbackModel:v.fallbackModel} as LocalInference;
}
export function localInferenceRequestFields(settings: LocalInference) {
  return {...(settings.temperature===null?{}:{temperature:settings.temperature}),...(settings.topP===null?{}:{top_p:settings.topP})};
}
export function assertLocalInputBudget(messages: readonly {role:string;content:string}[], settings: LocalInference): void {
  if (settings.maxInputBytes!==null && new TextEncoder().encode(JSON.stringify(messages)).length>settings.maxInputBytes)
    throw new Error('LOCAL_INFERENCE_INPUT_BUDGET_EXCEEDED');
}
export function resolveLocalModel(requested: string | undefined, available: readonly string[], fallback: string | null): string {
  if (requested && available.includes(requested)) return requested;
  if (fallback && available.includes(fallback)) return fallback;
  if (!requested && available.length) return available[0];
  throw new Error('LOCAL_INFERENCE_MODEL_UNAVAILABLE');
}
