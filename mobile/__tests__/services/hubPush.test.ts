import axios from 'axios';
import {registerIosPush,createHubTapQueue,isHubNotice,hubPushTap} from '../../src/services/hubPush';
import {hubNoticeRoute} from '../../src/services/hubDeepLink';
import {hubDisablePush} from '../../src/services/hubCloud';

describe('iOS push registration',()=>{
  const request=jest.spyOn(axios,'request');
  const prior=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
  const permission=jest.fn(),token=jest.fn();
  const port={requestPermissionsAsync:permission,getExpoPushTokenAsync:token,IosAuthorizationStatus:{PROVISIONAL:3}} as unknown as NonNullable<Parameters<typeof registerIosPush>[3]>;
  const available={data:{available:true,enabled:false}},enabled={data:{available:true,enabled:true}};
  beforeEach(()=>{process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';request.mockReset();permission.mockReset().mockResolvedValue({granted:true});token.mockReset().mockResolvedValue({data:'ExpoPushToken[synthetic_test_token]'});});
  afterAll(()=>{request.mockRestore();if(prior===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=prior;});
    // Device acceptance rehearsal: synthetic Expo token, HTTP responses and tap events only.
  const mockNotice=(identifier:string,data?:unknown)=>({actionIdentifier:'default',notification:{request:{identifier,content:{title:'Tomny Cloud',body:'You have a new Cloud notification.',data}}}});
  it('device rehearsal: register token, receive generic notification, warm/cold tap and navigate exactly once',async()=>{
    request.mockResolvedValueOnce(available).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(enabled);
    const device='11111111-1111-4111-8111-111111111111';
    expect(await registerIosPush('test-access',device,'synthetic-project',port)).toEqual(enabled.data);
    expect(request.mock.calls.map(c=>c[0]?.method)).toEqual(['GET','POST','GET']);
    expect(request.mock.calls[1][0]).toMatchObject({url:'https://cloud.example.com/v1/push/devices/'+device,method:'POST',headers:{Authorization:'Bearer test-access'},data:{token:'ExpoPushToken[synthetic_test_token]',confirm:true}});
    const notice=mockNotice('synthetic-push-1');
    expect(isHubNotice(notice.notification.request.content)).toBe(true);
    // Fresh queue represents a new app process reading the OS last response.
    const queue=createHubTapQueue(),navigate=jest.fn();
    expect(queue.receive(notice,'default')).toBe(true);
    expect(queue.receive(notice,'default')).toBe(false); // live listener + OS last response
    const id=queue.peek()!;
    navigate(hubNoticeRoute(id,queue.section(id)));
    queue.acknowledge(id);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith({pathname:'/hub-cloud',params:{inbox:'synthetic-push-1',section:'inbox'}});
    expect(queue.peek()).toBeNull();
    expect(queue.receive(notice,'default')).toBe(false); // foreground re-inspection
    const warm=mockNotice('synthetic-push-2',{section:'jobs'});
    expect(queue.receive(warm,'default')).toBe(true);
    expect(hubNoticeRoute(queue.peek()!,queue.section(queue.peek()!))).toEqual({pathname:'/hub-cloud',params:{inbox:'synthetic-push-2',section:'jobs'}});
  });
  it('device rehearsal: unsafe link, wrong action and non-Cloud notification cannot navigate externally',()=>{
    const queue=createHubTapQueue(),notice=mockNotice('unsafe',{section:'https://evil.example',url:'https://evil.example',accountId:'other'});
    expect(queue.receive({...notice,actionIdentifier:'dismiss'},'default')).toBe(false);
    expect(hubPushTap({actionIdentifier:'default',notification:{request:{identifier:'wrong',content:{title:'Other',body:'You have a new Cloud notification.'}}}},'default')).toBeNull();
    expect(queue.receive(notice,'default')).toBe(true);
    expect(hubNoticeRoute(queue.peek()!,queue.section(queue.peek()!))).toEqual({pathname:'/hub-cloud',params:{inbox:'unsafe',section:'inbox'}});
  });
  it('device rehearsal: backend not deployed or push unavailable blocks token registration',async()=>{
    request.mockResolvedValueOnce({data:{available:false,enabled:false}});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('Cloud push unavailable');
    expect(permission).not.toHaveBeenCalled();expect(token).not.toHaveBeenCalled();
    expect(request.mock.calls.map(c=>c[0]?.method)).toEqual(['GET']);
  });
  it('requests permission, registers then checks server confirmation',async()=>{
    request.mockResolvedValueOnce(available).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(enabled);
    expect(await registerIosPush('test-access','device','project',port)).toEqual(enabled.data);
    expect(token).toHaveBeenCalledWith({projectId:'project'});
    expect(request.mock.calls[1][0]).toMatchObject({url:'https://cloud.example.com/v1/push/devices/device',method:'POST',data:{token:'ExpoPushToken[synthetic_test_token]',confirm:true}});
  });
  it('does not fetch token when denied',async()=>{
    request.mockResolvedValueOnce(available);permission.mockResolvedValueOnce({granted:false,ios:{status:1}});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('permission denied');
    expect(token).not.toHaveBeenCalled();expect(request).toHaveBeenCalledTimes(1);
  });
  it('accepts provisional iOS authorization',async()=>{
    request.mockResolvedValueOnce(available).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(enabled);
    permission.mockResolvedValueOnce({granted:false,ios:{status:3}});
    expect((await registerIosPush('test-access','device','project',port)).enabled).toBe(true);
  });
  it('fails before native prompt when project missing',async()=>{
    await expect(registerIosPush('test-access','device',undefined,port)).rejects.toThrow('EAS project');
    expect(request).not.toHaveBeenCalled();expect(permission).not.toHaveBeenCalled();
  });
  it('does not request permission if server unavailable',async()=>{
    request.mockResolvedValueOnce({data:{available:false,enabled:false}});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('unavailable');
    expect(permission).not.toHaveBeenCalled();
  });
  it('does not register twice if already enabled',async()=>{
    request.mockResolvedValueOnce(enabled);
    expect(await registerIosPush('test-access','device','project',port)).toEqual(enabled.data);
    expect(permission).not.toHaveBeenCalled();
  });
    it('renews an already enabled registration with the current Expo token',async()=>{
    request.mockResolvedValueOnce(enabled).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(enabled);
    expect(await registerIosPush('test-access','device','project',port,true)).toEqual(enabled.data);
    expect(request.mock.calls[1][0]).toMatchObject({method:'POST',data:{token:'ExpoPushToken[synthetic_test_token]',confirm:true}});
  });
  it('token rotation never silently re-enables a disabled registration',async()=>{
    request.mockResolvedValueOnce(available);
    expect(await registerIosPush('test-access','device','project',port,true)).toEqual(available.data);
    expect(permission).not.toHaveBeenCalled();expect(request).toHaveBeenCalledTimes(1);
  });
  it('does not report success unless server confirms',async()=>{
    request.mockResolvedValueOnce(available).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(available);
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('not confirmed');
  });
  it('does not post an empty token',async()=>{
    request.mockResolvedValueOnce(available);token.mockResolvedValueOnce({data:''});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('Invalid push token');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('disables registration at the authenticated device endpoint',async()=>{
    request.mockResolvedValueOnce({data:{}});
    await hubDisablePush('test-access','device');
    expect(request.mock.calls[0][0]).toMatchObject({method:'DELETE',url:'https://cloud.example.com/v1/push/devices/device',headers:{Authorization:'Bearer test-access'}});
  });
});
