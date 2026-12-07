import { describe,it,expect,vi } from 'vitest';
import { CONNECTOR_CATALOG,canConfigureConnector,googleWorkspaceScopes } from '@/common/integrations/connectorCatalog';
import { McpOAuthVault,refreshGoogleMcpToken,NativeMcpOAuthService } from '@process/resources/nativePlatform/oauthDriver';

const url='https://gmailmcp.googleapis.com/mcp/v1';
const record={google:{clientId:'test.apps.googleusercontent.com',clientSecret:'fixture'},tokens:{access_token:'expired',refresh_token:'fixture-refresh',token_type:'Bearer',scope:'https://www.googleapis.com/auth/gmail.readonly',expires_in:1},issuedAt:1};
describe('connector capability coverage',()=>{
  it('keeps 50 unique identities and separates directly configurable endpoints from adapters',()=>{
    expect(CONNECTOR_CATALOG).toHaveLength(55);
    expect(new Set(CONNECTOR_CATALOG.map(item=>item.id)).size).toBe(50);
    for(const item of CONNECTOR_CATALOG){
      expect(canConfigureConnector(item)).toBe(Boolean(item.url?.startsWith('https://')&&['remote','registered-oauth'].includes(item.setup)));
    }
    expect(CONNECTOR_CATALOG.filter(canConfigureConnector).length).toBeGreaterThan(21);
  });
  it('requires explicit expanded Google access without inventing unsupported People API writes',()=>{
    expect(googleWorkspaceScopes(url)).toEqual(['https://www.googleapis.com/auth/gmail.readonly']);
    expect(googleWorkspaceScopes(url,'manage')).toContain('https://www.googleapis.com/auth/gmail.send');
    expect(googleWorkspaceScopes('https://people.googleapis.com/mcp/v1','manage')).toBeUndefined();
    expect(googleWorkspaceScopes('https://example.test/mcp','manage')).toBeUndefined();
  });
  it('refreshes expired credentials once per endpoint and only commits against the original record',async()=>{
    const replace=vi.fn(async()=>true);
    const vault={get:vi.fn(async()=>record),replaceIfCurrent:replace} as unknown as McpOAuthVault;
    const request=vi.fn(async()=>new Response(JSON.stringify({access_token:'new-fixture-value',token_type:'Bearer',expires_in:3600}),{status:200})) as unknown as typeof fetch;
    const [first,second]=await Promise.all([refreshGoogleMcpToken(vault,url,request),refreshGoogleMcpToken(vault,url,request)]);
    expect(first).toBe('new-fixture-value');expect(second).toBe(first);
    expect(request).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(url,record,expect.objectContaining({tokens:expect.objectContaining({scope:record.tokens.scope,refresh_token:record.tokens.refresh_token})}));
    replace.mockResolvedValue(false);
    expect(await refreshGoogleMcpToken(vault,url,request)).toBeUndefined();
  });
    it('opens the Google authorization URL and completes the real local callback before exchanging the code',async()=>{
    const save=vi.fn(async()=>undefined);
    const vault={get:vi.fn(async()=>({})),set:save} as unknown as McpOAuthVault;
    const open=vi.fn(async(address:string)=>{
      const auth=new URL(address);
      expect(auth.origin).toBe('https://accounts.google.com');
      expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
      expect(auth.searchParams.get('client_id')).toBe(record.google.clientId);
      const callback=new URL(auth.searchParams.get('redirect_uri')!);
      expect(callback.hostname).toBe('127.0.0.1');
      callback.searchParams.set('state',auth.searchParams.get('state')!);
      callback.searchParams.set('code','fixture-code');
      const response=await fetch(callback);
      expect(response.ok).toBe(true);
      await response.text();
    });
    const request=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      expect(String(init?.body)).toContain('code=fixture-code');
      return new Response(JSON.stringify({access_token:'fixture-value',token_type:'Bearer',expires_in:3600,scope:record.tokens.scope}),{status:200});
    }) as unknown as typeof fetch;
    expect(await new NativeMcpOAuthService(vault,open,5000,request).login(url,record.google)).toEqual({success:true});
    expect(open).toHaveBeenCalledOnce();expect(save).toHaveBeenCalledOnce();
  });
  it('distinguishes browser launch failure from Google token exchange failure',async()=>{
    const vault={get:vi.fn(async()=>({}))} as unknown as McpOAuthVault;
    const open=vi.fn(async()=>{throw new Error('fixture browser failure');});
    const request=vi.fn() as unknown as typeof fetch;
    expect(await new NativeMcpOAuthService(vault,open,5000,request).login(url,record.google)).toEqual({success:false,error:'OAUTH_BROWSER_OPEN_FAILED'});
    expect(request).not.toHaveBeenCalled();
  });
    it('refuses stale partial grants and refreshes that silently lose rights',async()=>{
    const calendar='https://calendarmcp.googleapis.com/mcp/v1';
    const replace=vi.fn(async()=>true);
    const required=googleWorkspaceScopes(calendar)!;
    const partial={...record,tokens:{...record.tokens,scope:required[0],expires_in:3600},issuedAt:Date.now()};
    const get=vi.fn(async()=>partial);
    const vault={get,replaceIfCurrent:replace} as unknown as McpOAuthVault;
    const request=vi.fn(async()=>new Response(JSON.stringify({access_token:'fixture',token_type:'Bearer',expires_in:3600,scope:required[0]}),{status:200})) as unknown as typeof fetch;
    expect(await refreshGoogleMcpToken(vault,calendar,request)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    get.mockResolvedValue({...record,tokens:{...record.tokens,scope:required.join(' ')}});
    expect(await refreshGoogleMcpToken(vault,calendar,request)).toBeUndefined();
    expect(request).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  });
  it('refuses a refresh response that adds scopes',async()=>{
    const replace=vi.fn(async()=>true);
    const vault={get:vi.fn(async()=>record),replaceIfCurrent:replace} as unknown as McpOAuthVault;
    const request=vi.fn(async()=>new Response(JSON.stringify({access_token:'new-fixture-value',token_type:'Bearer',expires_in:3600,scope:'https://www.googleapis.com/auth/gmail.modify'}),{status:200})) as unknown as typeof fetch;
    expect(await refreshGoogleMcpToken(vault,url,request)).toBeUndefined();
    expect(replace).not.toHaveBeenCalled();
  });
});
