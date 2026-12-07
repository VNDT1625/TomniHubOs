import axios from 'axios';
import {registerIosPush,createHubTapQueue,isHubNotice,hubPushTap,routeQueuedHubTap,clearRoutedHubResponse} from '../../src/services/hubPush';
import {hubNoticeRoute,canOpenHubNotice} from '../../src/services/hubDeepLink';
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
    it('holds multiple incoming taps until navigation is ready and never dispatches a stale queue head',()=>{
    const queue=createHubTapQueue(),navigate=jest.fn();
    queue.receive(mockNotice('cold','ignored'),'default');
    queue.receive(mockNotice('next',{section:'reminders'}),'default');
    expect(routeQueuedHubTap(queue,'cold',false,navigate)).toEqual({routed:false,next:'cold'});
    expect(navigate).not.toHaveBeenCalled();
    expect(routeQueuedHubTap(queue,'cold',true,navigate)).toEqual({routed:true,next:'next'});
    expect(routeQueuedHubTap(queue,'cold',true,navigate)).toEqual({routed:false,next:'next'});
    expect(routeQueuedHubTap(queue,'next',true,navigate)).toEqual({routed:true,next:null});
    expect(navigate.mock.calls).toEqual([[{pathname:'/hub-cloud',params:{inbox:'cold',section:'inbox'}}],[{pathname:'/hub-cloud',params:{inbox:'next',section:'reminders'}}]]);
  });
  it('preserves pending response when navigation throws and can route it on the next attempt',()=>{
    const queue=createHubTapQueue(),navigate=jest.fn().mockImplementationOnce(()=>{throw Error('navigator not ready');});
    queue.receive(mockNotice('pending'),'default');
    expect(()=>routeQueuedHubTap(queue,'pending',true,navigate)).toThrow('navigator not ready');
    expect(queue.peek()).toBe('pending');
    expect(routeQueuedHubTap(queue,'pending',true,navigate)).toEqual({routed:true,next:null});
  });
  it('clears the OS last response only if it still matches the routed notice',async()=>{
    const native={DEFAULT_ACTION_IDENTIFIER:'default',getLastNotificationResponseAsync:jest.fn().mockResolvedValueOnce(mockNotice('newer')).mockResolvedValueOnce(mockNotice('old')).mockResolvedValueOnce(null),clearLastNotificationResponseAsync:jest.fn().mockResolvedValue(undefined)};
    expect(await clearRoutedHubResponse('old',native)).toBe(false);
    expect(native.clearLastNotificationResponseAsync).not.toHaveBeenCalled();
    expect(await clearRoutedHubResponse('old',native)).toBe(true);
    expect(native.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
    expect(await clearRoutedHubResponse('old',native)).toBe(false);
    expect(native.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
  });
    it('rotates to a genuinely different token and verifies the new registration',async()=>{
    request.mockResolvedValueOnce(enabled).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce(enabled);
    token.mockResolvedValueOnce({data:'ExpoPushToken[synthetic_rotated_token]'});
    await expect(registerIosPush('test-access','device','project',port,true)).resolves.toEqual(enabled.data);
    expect(request.mock.calls[1][0]?.data).toEqual({token:'ExpoPushToken[synthetic_rotated_token]',confirm:true});
  });
  it('does not report registration success if service is revoked between POST and confirmation',async()=>{
    request.mockResolvedValueOnce(available).mockResolvedValueOnce({data:{}}).mockResolvedValueOnce({data:{available:false,enabled:true}});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('not confirmed');
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('fails closed on malformed push status, even if enabled is truthy',async()=>{
    request.mockResolvedValueOnce({data:{available:true,enabled:'true'}});
    await expect(registerIosPush('test-access','device','project',port)).rejects.toThrow('Invalid push status');
    expect(permission).not.toHaveBeenCalled();expect(token).not.toHaveBeenCalled();
  });
  it('rejects missing notification title, body or identifier without poisoning the queue',()=>{
    const q=createHubTapQueue();
    const valid=mockNotice('later-valid');
    for(const content of [{title:'Tomny Cloud'},{body:'You have a new Cloud notification.'},null]){
      const malformed={...valid,notification:{request:{identifier:'later-valid',content}}};
      expect(q.receive(malformed as never,'default')).toBe(false);
    }
    expect(q.receive({...valid,notification:{request:{...valid.notification.request,identifier:''}}},'default')).toBe(false);
    expect(q.peek()).toBeNull();expect(q.receive(valid,'default')).toBe(true);
  });
  it('defers notification destination reads until a live authenticated owner is available',()=>{
    expect(canOpenHubNotice('','',false,false,true)).toBe(false);
    expect(canOpenHubNotice('','cached-owner',false,false,true)).toBe(false);
    expect(canOpenHubNotice('synthetic','',false,false,true)).toBe(false);
    expect(canOpenHubNotice('synthetic','owner',true,false,true)).toBe(false);
    expect(canOpenHubNotice('synthetic','owner',false,true,true)).toBe(false);
    expect(canOpenHubNotice('synthetic','owner',false,false,false)).toBe(false);
    expect(canOpenHubNotice('synthetic','owner',false,false,true)).toBe(true);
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
