import axios from 'axios';
import {hubHeadlessStatus,hubNewHeadlessIdentity,hubSubmitJob,hubHeadlessJobs} from '../../src/services/hubCloud';

describe('headless Cloud contract',()=>{
  const request=jest.spyOn(axios,'request');
  const prior=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
  const requestId='11111111-1111-4111-8111-111111111111',conversationId='22222222-2222-4222-8222-222222222222';
  beforeEach(()=>{process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';request.mockReset();});
  afterAll(()=>{request.mockRestore();if(prior===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=prior;});
  it('allocates stable identity and retries the exact body without another ID request',async()=>{
    request.mockResolvedValueOnce({data:{id:requestId}}).mockResolvedValueOnce({data:{id:conversationId}});
    const identity=await hubNewHeadlessIdentity('synthetic');
    request.mockRejectedValueOnce(new Error('uncertain')).mockResolvedValueOnce({data:{id:requestId,state:'queued'}});
    await expect(hubSubmitJob('synthetic','headless',' draft ',undefined,undefined,identity)).rejects.toThrow();
    await hubSubmitJob('synthetic','headless',' draft ',undefined,undefined,identity);
    const [first,retry]=request.mock.calls.slice(2);
    expect(first[0]).toEqual(retry[0]);expect(first[0]?.data).toEqual({requestId,conversationId,kind:'headless',prompt:'draft',confirmEgress:true});
    expect(request).toHaveBeenCalledTimes(4);
  });
  it('rejects missing identity, context and schedule without network',async()=>{
    await expect(hubSubmitJob('synthetic','headless','x')).rejects.toThrow();
    await expect(hubSubmitJob('synthetic','headless','x','2026-12-07',undefined,{requestId,conversationId})).rejects.toThrow();
    await expect(hubSubmitJob('synthetic','headless','x',undefined,[{kind:'note',id:requestId,revision:1}],{requestId,conversationId})).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('checks availability and retrieves conversation jobs',async()=>{
    request.mockResolvedValueOnce({data:{configured:true,mode:'text-only'}}).mockResolvedValueOnce({data:{items:[]}});
    expect(await hubHeadlessStatus('synthetic')).toBe(true);expect(await hubHeadlessJobs('synthetic',conversationId)).toEqual([]);
    expect(request.mock.calls[1][0]?.url).toBe('https://cloud.example.com/v1/headless/jobs/'+conversationId);
  });
});
