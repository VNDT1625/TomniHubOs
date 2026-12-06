import { describe,it,expect,vi } from 'vitest';
import { createIFlowOAuthClient } from '@process/services/security/providerExecution/iflowOAuthClient';
import type { ProviderOAuthTokenSet, ProviderOAuthTransport } from '@process/services/security/providerExecution/providerOAuthClient';

const fixture=()=>{
  let saved:ProviderOAuthTokenSet|undefined;
  let actor='actor-1',clock=1000000;
  const vault={load:vi.fn(async()=>saved),save:vi.fn(async(v:ProviderOAuthTokenSet)=>{saved=v;}),remove:vi.fn(async()=>{saved=undefined;})};
  const request=vi.fn(async(url:URL|RequestInfo,_init?:RequestInit)=>{
    if(String(url)==='https://iflow.cn/oauth/token')return new Response(JSON.stringify({access_token:'test-account-access'}));
    return new Response(JSON.stringify({success:true,data:{apiKey:'test-inference-key',email:'one@example.test'}}));
  });
  const transport:ProviderOAuthTransport={openExternal:vi.fn(async()=>{}),waitForCallback:vi.fn(async(input)=>{input.onListening?.();return {state:input.state,code:'test-code'};}),fetch:request,now:()=>clock};
  const client=createIFlowOAuthClient('iflow-oauth:one','tomny-client','test-secret',vault,transport,()=>actor);
  return {client,vault,transport,request,saved:()=>saved,advance:()=>{clock+=7*86400000;},switchActor:()=>{actor='actor-2';}};
};

describe('iFlow app-approved browser sign-in',()=>{
  it('exchanges code for a separate inference credential and expires after seven days',async()=>{
    const f=fixture();
    expect(await f.client.status()).toBe('missing');
    await f.client.beginAuthorization();
    expect(f.saved()).toMatchObject({providerId:'iflow-oauth:one',accessToken:'test-inference-key',scope:'inference:key'});
    expect(JSON.stringify(f.saved())).not.toContain('test-account-access');
    expect(JSON.stringify(f.saved())).not.toContain('one@example.test');
    expect(await f.client.getAccessToken()).toBe('test-inference-key');
    const url=new URL(vi.mocked(f.transport.openExternal).mock.calls[0][0]);
    expect(url.origin).toBe('https://iflow.cn');
    expect(url.searchParams.get('client_id')).toBe('tomny-client');
    expect(url.searchParams.has('client_secret')).toBe(false);
    expect(f.request.mock.calls[0][1]).toMatchObject({method:'POST',redirect:'error'});
    expect(new URL(String(f.request.mock.calls[1][0])).pathname).toBe('/api/oauth/getUserInfo');
    f.advance();
    expect(await f.client.status()).toBe('expired');
    await expect(f.client.getAccessToken()).rejects.toThrow('PROVIDER_OAUTH_REAUTH_REQUIRED');
    expect(await f.client.disconnect()).toEqual({remoteRevoked:false});
    expect(await f.client.status()).toBe('missing');
  });
  it('does not save credentials when the callback state is invalid or the actor changes',async()=>{
    const f=fixture();
    vi.mocked(f.transport.waitForCallback).mockImplementationOnce(async(input)=>{input.onListening?.();return {state:'wrong',code:'test-code'};});
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    expect(f.request).not.toHaveBeenCalled();
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async()=>{f.switchActor();});
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('rejects unsuccessful user-info responses and cancellation',async()=>{
    const f=fixture();
    f.request.mockResolvedValueOnce(new Response(JSON.stringify({access_token:'test-account-access'})));
    f.request.mockResolvedValueOnce(new Response(JSON.stringify({success:false,data:{apiKey:'test-inference-key',email:'one@example.test'}})));
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_TOKEN_INVALID');
    const abort=new AbortController();
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async()=>{abort.abort(new Error('PROVIDER_OAUTH_CANCELLED'));});
    await expect(f.client.beginAuthorization(abort.signal)).rejects.toThrow('PROVIDER_OAUTH_CANCELLED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
});
