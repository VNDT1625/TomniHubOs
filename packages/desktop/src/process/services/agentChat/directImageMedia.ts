import { parseMediaDefaults } from '@/common/config/mediaDefaultsContract';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import { detectMediaGenerationKind } from '@/common/chat/mediaGeneration';
import type { CoreRunInput } from '@process/experimentalCore/adapters/coreAdapter';

export type DirectImageRequest = Readonly<{providerId:string;modelId:string;prompt:string}>;

export function selectDirectImageRequest(input:string,raw:unknown):DirectImageRequest|null{
  if(detectMediaGenerationKind(input)!=='image')return null;
  let ref;
  try{ref=parseMediaDefaults(raw).image;}catch{return null;}
  if(!ref)return null;
  const prompt=input.trim().replace(/^\/image\s+/i,'').trim();
  if(!prompt||prompt==='/image'||prompt.length>16000)throw Error('MEDIA_IMAGE_PROMPT_INVALID');
  return {...ref,prompt};
}
export const DIRECT_IMAGE_TOOL='provider_image_generation';

/** Main only. Consent is checked before any provider call, and no alternative provider is selected. */
export async function runDirectImageMedia(input:{
  request:DirectImageRequest;
  permissionMode:CoreRunInput['permissionMode'];
  permission:Pick<CoreRunInput,'requestPermission'|'preToolUse'>;
  signal:AbortSignal;
  generate:(model:string,prompt:string,signal:AbortSignal)=>Promise<Buffer>;
    publish:(png:Buffer)=>Promise<void>;
  assertActive?:()=>void;
}):Promise<void>{
  const {request,signal}=input;
    signal.throwIfAborted();
  input.assertActive?.();
  if(input.permissionMode==='read-only')throw Error('MEDIA_IMAGE_PERMISSION_DENIED');
  const detail='Generate image with '+JSON.stringify({providerId:request.providerId,modelId:request.modelId})+'; sends this request to the selected provider and saves a generated image in the conversation workspace. Provider usage may incur cost.';
  const verdict=await input.permission.preToolUse?.({tool:DIRECT_IMAGE_TOOL,input:{providerId:request.providerId,modelId:request.modelId}});
  if(verdict?.action==='deny')throw Error('MEDIA_IMAGE_PERMISSION_DENIED');
  if(!await input.permission.requestPermission({tool:DIRECT_IMAGE_TOOL,detail,forceFresh:true,allowByMode:false}))throw Error('MEDIA_IMAGE_PERMISSION_DENIED');
  signal.throwIfAborted();
    input.assertActive?.();
  const png=await input.generate(formatGatewayModelId(request.providerId,request.modelId),request.prompt,signal);
  signal.throwIfAborted();
    input.assertActive?.();
  await input.publish(png);
  signal.throwIfAborted();
}
