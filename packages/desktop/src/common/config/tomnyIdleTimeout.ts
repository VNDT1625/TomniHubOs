export const TOMNY_IDLE_TIMEOUT_KEY = 'ai.tomnyIdleTimeoutSeconds' as const;
export const DEFAULT_TOMNY_IDLE_SECONDS = 90;
export const isTomnyIdleSeconds = (value:unknown):value is number =>
  typeof value==='number' && Number.isInteger(value) && value>=30 && value<=600;
export const tomnyIdleTimeoutMs = (value:unknown):number =>
  (isTomnyIdleSeconds(value)?value:DEFAULT_TOMNY_IDLE_SECONDS)*1000;
export async function readTomnyIdleTimeoutMs(read?:()=>Promise<unknown>):Promise<number>{
  try{return tomnyIdleTimeoutMs(await read?.());}catch{return tomnyIdleTimeoutMs(undefined);}
}
