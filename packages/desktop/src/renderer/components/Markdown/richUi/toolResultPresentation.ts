import type { RichUiPart } from './richUiSpec';
type Scalar = string | number | boolean | null;
const scalar = (value: unknown): value is Scalar => value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= 160 && value.trim().length > 0);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const display = (value: Scalar): string => value === null ? 'null' : String(value);
const validKey = (key:string) => key.trim().length > 0 && key.length <= 80 && !/^(?:__proto__|constructor|prototype)$/u.test(key);
export type ToolPresentationMode = 'auto' | 'metrics' | 'table' | 'bar' | 'line';
/** Preserve source values, never interpret a tool result as UI instructions.
 * Only small, fully representable JSON objects/arrays are projected. */
export function projectToolResult(source:string, mode:ToolPresentationMode='auto'): RichUiPart | null {
  if (source.length > 24_000) return null;
  let value:unknown;
  try { value = JSON.parse(source); } catch { return null; }
  if (Array.isArray(value)) {
    if (mode === 'metrics' || value.length < 1 || value.length > 16 || !value.every(record)) return null;
    const keys = Object.keys(value[0]);
    if (keys.length < 2 || keys.length > 6 || !keys.every(validKey)) return null;
    if (!value.every(row => Object.keys(row).length === keys.length && keys.every(k=>Object.hasOwn(row,k) && scalar(row[k])))) return null;
        if (mode === 'bar' || mode === 'line') {
      if (keys.length !== 2 || !value.every(row=>typeof row[keys[0]]==='string' && (row[keys[0]] as string).length<=60 && typeof row[keys[1]]==='number' && Math.abs(row[keys[1]] as number)<=1e12 && (row[keys[1]]===0||Math.abs(row[keys[1]] as number)>=1e-12))) return null;
      return {type:'chart',spec:{type:mode,labels:value.map(row=>row[keys[0]] as string),series:[{name:keys[1],data:value.map(row=>row[keys[1]] as number)}]}};
    }
    return {type:'table',columns:keys,rows:value.map(row=>keys.map(k=>display(row[k] as Scalar)))};
  }
    if (mode === 'bar' || mode === 'line' || !record(value)) return null;
  // Protocol/error envelopes and nested objects remain raw.
  const keys = Object.keys(value);
  if (keys.length < 2 || keys.length > 8 || !keys.every(k=>validKey(k)&&scalar(value[k])) || value.isError === true || value.error != null || value.type === 'error') return null;
  if (mode === 'table') return {type:'table',columns:['Field','Value'],rows:keys.map(k=>[k,display(value[k] as Scalar)])};
  return {type:'metrics',items:keys.map(k=>({label:k,value:display(value[k] as Scalar)}))};
}
