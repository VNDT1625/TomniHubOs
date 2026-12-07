import {describe,it,expect,vi} from 'vitest';
import {selectDirectImageRequest,runDirectImageMedia} from '@process/services/agentChat/directImageMedia';
import {formatGatewayModelId} from '@/common/models/gatewayModelId';
const request={providerId:'fixture-provider',modelId:'fixture-model',prompt:'a mountain'};
const fixture=()=>({request,permissionMode:'workspace-write' as const,signal:new AbortController().signal,permission:{requestPermission:vi.fn(async()=>true),preToolUse:vi.fn(async()=>({action:'none' as const}))},generate:vi.fn(async()=>Buffer.from([1,2])),publish:vi.fn(async()=>{})});
describe('direct preferred image',()=>{
 it('uses only the current image preference and raw user input',()=>{
  expect(selectDirectImageRequest('/image a mountain',{image:{providerId:request.providerId,modelId:request.modelId}})).toEqual(request);
  expect(selectDirectImageRequest('ordinary chat',{image:request})).toBeNull();
  expect(selectDirectImageRequest('/video a mountain',{image:{providerId:request.providerId,modelId:request.modelId}})).toBeNull();
 });
 it('calls the exact provider after fresh permission and publishes only returned bytes',async()=>{
  const f=fixture();await runDirectImageMedia(f);
  expect(f.permission.requestPermission).toHaveBeenCalledWith(expect.objectContaining({forceFresh:true,allowByMode:false}));
  expect(f.generate).toHaveBeenCalledWith(formatGatewayModelId(request.providerId,request.modelId),request.prompt,f.signal);
  expect(f.publish).toHaveBeenCalledWith(Buffer.from([1,2]));
 });
 it('denies read-only, rejected consent and hook denial without calling provider',async()=>{
  const f=fixture();await expect(runDirectImageMedia({...f,permissionMode:'read-only'})).rejects.toThrow('MEDIA_IMAGE_PERMISSION_DENIED');
  f.permission.requestPermission.mockResolvedValueOnce(false);
  await expect(runDirectImageMedia(f)).rejects.toThrow('MEDIA_IMAGE_PERMISSION_DENIED');
  await expect(runDirectImageMedia({...f,permission:{...f.permission,preToolUse:async()=>({action:'deny',reason:'fixture'})}})).rejects.toThrow('MEDIA_IMAGE_PERMISSION_DENIED');
  expect(f.generate).not.toHaveBeenCalled();expect(f.publish).not.toHaveBeenCalled();
 });
  it('checks account identity again after permission before dispatch',async()=>{
  const f=fixture();let active=true;
  f.permission.requestPermission.mockImplementationOnce(async()=>{active=false;return true;});
  await expect(runDirectImageMedia({...f,assertActive:()=>{if(!active)throw Error('account changed');}})).rejects.toThrow('account changed');
  expect(f.generate).not.toHaveBeenCalled();
 });
 it('does not publish or substitute when provider fails or cancellation arrives',async()=>{
  const f=fixture();f.generate.mockRejectedValueOnce(Error('provider failure'));
  await expect(runDirectImageMedia(f)).rejects.toThrow('provider failure');
  expect(f.publish).not.toHaveBeenCalled();
  const abort=new AbortController();f.generate.mockImplementationOnce(async()=>{abort.abort();return Buffer.from([1]);});
  await expect(runDirectImageMedia({...f,signal:abort.signal})).rejects.toThrow();
  expect(f.publish).not.toHaveBeenCalled();
 });
});
