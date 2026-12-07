import axios from 'axios';
import {hubWithSession,hubIsConnectionError,HubSessionExpired,HubConnectionError} from '../../src/services/hubCloud';
import {downloadHubFile,safeDownloadName} from '../../src/services/hubFiles';
import {hubPushTap,isExpoPushToken} from '../../src/services/hubPush';
const fresh={accessToken:'synthetic-new',expiresAt:Date.now()+3600000};
const old={accessToken:'synthetic-old',expiresAt:Date.now()+3600000};
const unauthorized={isAxiosError:true,response:{status:401}};
describe('session expiry and connection recovery',()=>{
  it('refreshes expired token before sending any request',async()=>{
    const refresh=jest.fn().mockResolvedValue(fresh),update=jest.fn(),run=jest.fn().mockResolvedValue('ok');
    expect(await hubWithSession({...old,expiresAt:0},refresh,update,run)).toBe('ok');
    expect(run).toHaveBeenCalledWith(fresh.accessToken);expect(update).toHaveBeenCalledWith(fresh);
  });
  it('replays a declared safe read once after 401',async()=>{
    const refresh=jest.fn().mockResolvedValue(fresh),update=jest.fn(),run=jest.fn().mockRejectedValueOnce(unauthorized).mockResolvedValue('ok');
    expect(await hubWithSession(old,refresh,update,run,true)).toBe('ok');
    expect(run.mock.calls).toEqual([[old.accessToken],[fresh.accessToken]]);expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('never replays an unclassified write after 401',async()=>{
    const refresh=jest.fn().mockResolvedValue(fresh),update=jest.fn(),run=jest.fn().mockRejectedValue(unauthorized);
    await expect(hubWithSession(old,refresh,update,run)).rejects.toThrow('retry the action explicitly');
    expect(run).toHaveBeenCalledTimes(1);expect(update).toHaveBeenCalledWith(fresh);
  });
  it('does not replay a second 401',async()=>{
    const refresh=jest.fn().mockResolvedValue(fresh),run=jest.fn().mockRejectedValue(unauthorized);
    await expect(hubWithSession(old,refresh,jest.fn(),run,true)).rejects.toEqual(unauthorized);
    expect(refresh).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(2);
  });
  it('invalid refresh requires sign-in without sending request',async()=>{
    const update=jest.fn(),run=jest.fn();
    await expect(hubWithSession({...old,expiresAt:0},async()=>null,update,run)).rejects.toBeInstanceOf(HubSessionExpired);
    expect(update).toHaveBeenCalledWith(null);expect(run).not.toHaveBeenCalled();
  });
  it('network failure preserves session and never sends with expired token',async()=>{
    const update=jest.fn(),run=jest.fn();
    await expect(hubWithSession({...old,expiresAt:0},async()=>{throw new HubConnectionError();},update,run)).rejects.toBeInstanceOf(HubConnectionError);
    expect(update).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled();
    expect(hubIsConnectionError({isAxiosError:true})).toBe(true);
    expect(hubIsConnectionError(unauthorized)).toBe(false);
  });
});
describe('verified direct download',()=>{
  const prior=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
  const item={id:'11111111-1111-4111-8111-111111111111',name:'report.pdf',size:3,state:'ready' as const,sha256:'a'.repeat(64)};
  const bytes=new Uint8Array([1,2,3]);
  const get=jest.fn(),hash=jest.fn(),save=jest.fn();
  beforeEach(()=>{process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';get.mockReset().mockResolvedValue(bytes.buffer);hash.mockReset().mockResolvedValue(item.sha256);save.mockReset().mockResolvedValue(undefined);});
  afterAll(()=>{if(prior===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=prior;});
  it('uses the authenticated binary endpoint and exports verified bytes',async()=>{
    await downloadHubFile('synthetic',item,{get,hash,save});
    expect(get).toHaveBeenCalledWith('https://cloud.example.com/v1/workspace/objects/'+item.id,'synthetic');
    expect(save).toHaveBeenCalledWith('report.pdf',bytes);
  });
  it('rejects mismatched size and checksum before saving',async()=>{
    await expect(downloadHubFile('synthetic',{...item,size:4},{get,hash,save})).rejects.toThrow('size mismatch');
    hash.mockResolvedValueOnce('b'.repeat(64));
    await expect(downloadHubFile('synthetic',item,{get,hash,save})).rejects.toThrow('checksum mismatch');
    expect(save).not.toHaveBeenCalled();
  });
  it('rejects pending, oversized and invalid identifiers before download',async()=>{
    for(const bad of [{...item,state:'pending' as const},{...item,size:16*1024*1024+1},{...item,id:'../other'}])
      await expect(downloadHubFile('synthetic',bad,{get,hash,save})).rejects.toThrow('Invalid file metadata');
    expect(get).not.toHaveBeenCalled();
  });
  it('rejects insecure origin and sanitizes filenames',async()=>{
    process.env.EXPO_PUBLIC_TOMNY_HUB_URL='http://cloud.example.com';
    await expect(downloadHubFile('synthetic',item,{get,hash,save})).rejects.toThrow('HTTPS origin');
    expect(safeDownloadName('../evil.pdf')).toBe('_evil.pdf');
    expect(safeDownloadName('...')).toBe('tomny-file.bin');
    expect(get).not.toHaveBeenCalled();
  });
});
describe('push tap routing',()=>{
  const tap={actionIdentifier:'default',notification:{request:{identifier:'notification-1',content:{title:'Tomny Cloud',body:'You have a new Cloud notification.'}}}};
  it('accepts generic Cloud default tap only',()=>{
    expect(hubPushTap(tap,'default')).toBe('notification-1');
    expect(hubPushTap({...tap,actionIdentifier:'other'},'default')).toBeNull();
    expect(hubPushTap(null,'default')).toBeNull();
  });
  it('does not accept arbitrary deep link content',()=>{
    expect(hubPushTap({...tap,notification:{request:{identifier:'x',content:{title:'Tomny Cloud',body:'https://evil.example'}}}},'default')).toBeNull();
  });
  it('accepts only backend-compatible Expo tokens',()=>{
    expect(isExpoPushToken('ExpoPushToken[synthetic_test_token]')).toBe(true);
    expect(isExpoPushToken('not-a-token')).toBe(false);
    expect(isExpoPushToken('ExponentPushToken[abc]')).toBe(false);
  });
});
