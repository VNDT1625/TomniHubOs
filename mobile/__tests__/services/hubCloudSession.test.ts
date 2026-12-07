import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {hubLogin,hubRestoreSession,hubSignOut,hubSessionNeedsRefresh} from '../../src/services/hubCloud';

describe('secure Hub Cloud session',()=>{
  const saved=new Map<string,string>();
  const post=jest.spyOn(axios,'post');
  const read=jest.spyOn(SecureStore,'getItemAsync'),write=jest.spyOn(SecureStore,'setItemAsync'),remove=jest.spyOn(SecureStore,'deleteItemAsync');
  const keys=['EXPO_PUBLIC_TOMNY_HUB_URL','EXPO_PUBLIC_TOMNY_SUPABASE_URL','EXPO_PUBLIC_TOMNY_SUPABASE_ANON_KEY'] as const;
  const prior=keys.map(k=>process.env[k]);
  const response=(n:number)=>({data:{access_token:'test-access-'+n,refresh_token:'test-refresh-'+n,expires_in:3600}});
  beforeEach(()=>{
    process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';
    process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL='https://auth.example.com';
    process.env.EXPO_PUBLIC_TOMNY_SUPABASE_ANON_KEY='public-test-key';
    saved.clear();post.mockReset();
    read.mockReset().mockImplementation(async k=>saved.get(k)??null);
    write.mockReset().mockImplementation(async(k,v)=>{saved.set(k,v);});
    remove.mockReset().mockImplementation(async k=>{saved.delete(k);});
  });
  afterAll(()=>{for(const m of [post,read,write,remove])m.mockRestore();keys.forEach((k,i)=>{if(prior[i]===undefined)delete process.env[k];else process.env[k]=prior[i];});});
  it('stores only refresh credential in secure storage; restores and rotates it',async()=>{
    post.mockResolvedValueOnce(response(1)).mockResolvedValueOnce(response(2));
    const initial=await hubLogin('test@example.com','synthetic-password');
    expect(initial.accessToken).toBe('test-access-1');
    expect([...saved.values()]).toEqual(['test-refresh-1']);
    const restored=await hubRestoreSession();
    expect(restored?.accessToken).toBe('test-access-2');
    expect(post.mock.calls[1].slice(0,2)).toEqual(['https://auth.example.com/auth/v1/token?grant_type=refresh_token',{refresh_token:'test-refresh-1'}]);
    expect([...saved.values()]).toEqual(['test-refresh-2']);
  });
  it('does not request network when no saved session exists',async()=>{
    expect(await hubRestoreSession()).toBeNull();expect(post).not.toHaveBeenCalled();
  });
  it('isolates origin pairs',async()=>{
    post.mockResolvedValueOnce(response(1));await hubLogin('test@example.com','fake');
    process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://other.example.com';
    expect(await hubRestoreSession()).toBeNull();expect(post).toHaveBeenCalledTimes(1);
  });
  it('keeps saved credential on transient network failure',async()=>{
    post.mockResolvedValueOnce(response(1)).mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(response(2));
    await hubLogin('test@example.com','fake');
    await expect(hubRestoreSession()).rejects.toThrow('Account service unavailable');
    expect([...saved.values()]).toEqual(['test-refresh-1']);
    expect((await hubRestoreSession())?.accessToken).toBe('test-access-2');
  });
  it('clears a definitively rejected refresh credential',async()=>{
    post.mockResolvedValueOnce(response(1)).mockRejectedValueOnce({isAxiosError:true,response:{status:400,data:{error_code:'refresh_token_not_found'}}});
    await hubLogin('test@example.com','fake');
    expect(await hubRestoreSession()).toBeNull();expect(saved.size).toBe(0);
  });
  it('does not return a session if secure storage fails',async()=>{
    post.mockResolvedValueOnce(response(1));write.mockRejectedValueOnce(Error('keychain unavailable'));
    await expect(hubLogin('test@example.com','fake')).rejects.toThrow();expect(saved.size).toBe(0);
  });
  it('rejects incomplete auth response',async()=>{
    post.mockResolvedValueOnce({data:{access_token:'test-access'}});
    await expect(hubLogin('test@example.com','fake')).rejects.toThrow('Invalid account response');expect(write).not.toHaveBeenCalled();
  });
  it('serializes simultaneous refreshes with rotated credentials',async()=>{
    post.mockResolvedValueOnce(response(1)).mockResolvedValueOnce(response(2)).mockResolvedValueOnce(response(3));
    await hubLogin('test@example.com','fake');
    await Promise.all([hubRestoreSession(),hubRestoreSession()]);
    expect(post.mock.calls[2][1]).toEqual({refresh_token:'test-refresh-2'});
    expect([...saved.values()]).toEqual(['test-refresh-3']);
  });
  it('signs out locally even if server revocation fails',async()=>{
    post.mockResolvedValueOnce(response(1)).mockRejectedValueOnce(Error('offline'));
    const initial=await hubLogin('test@example.com','fake');
    expect(await hubSignOut(initial.accessToken)).toBe(false);
    expect(saved.size).toBe(0);expect(await hubRestoreSession()).toBeNull();
  });
  it('confirms local-scope server sign-out',async()=>{
    post.mockResolvedValueOnce(response(1)).mockResolvedValueOnce({});
    const initial=await hubLogin('test@example.com','fake');
    expect(await hubSignOut(initial.accessToken)).toBe(true);
    expect(post.mock.calls[1][0]).toContain('logout?scope=local');expect(saved.size).toBe(0);
  });
  it('refreshes before expiration',()=>{
    expect(hubSessionNeedsRefresh({accessToken:'fake',expiresAt:200000},80000)).toBe(true);
    expect(hubSessionNeedsRefresh({accessToken:'fake',expiresAt:200000},79000)).toBe(false);
  });
});
