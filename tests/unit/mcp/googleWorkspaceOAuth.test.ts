import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
vi.mock('electron',()=>({app:{getPath:()=>tmpdir()},shell:{openExternal:async()=>undefined},safeStorage:{isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s),decryptString:(b:Buffer)=>b.toString()}}));
vi.mock('@process/resources/nativePlatform/officialOAuthClient',async(importOriginal)=>({...await importOriginal<typeof import('@process/resources/nativePlatform/officialOAuthClient')>(),loadOfficialGoogleClient:async()=>({state:'missing'})}));
import { McpOAuthVault, NativeMcpOAuthService } from '@process/resources/nativePlatform/oauthDriver';
import { CONNECTOR_CATALOG, canConfigureConnector, googleWorkspaceReadScopes, googleWorkspaceScopes } from '@/common/integrations/connectorCatalog';

const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
const endpoint='https://gmailmcp.googleapis.com/mcp/v1';
const scope='https://www.googleapis.com/auth/gmail.readonly';
const googleClient={clientId:'example-desktop.apps.googleusercontent.com',clientSecret:'fixture-secret'};
async function fixture(returnScope=scope) {
  const dir=await mkdtemp(path.join(tmpdir(),'tomny-google-oauth-'));dirs.push(dir);
  const vault=new McpOAuthVault(path.join(dir,'vault.enc'));
  let challenge='';
  const open=vi.fn(async (url:string)=>{
    const auth=new URL(url);
    expect(auth.origin).toBe('https://accounts.google.com');
    expect(auth.searchParams.get('scope')).toBe(scope);
    expect(auth.searchParams.has('client_secret')).toBe(false);
    challenge=auth.searchParams.get('code_challenge')!;
    const callback=new URL(auth.searchParams.get('redirect_uri')!);
    expect(callback.hostname).toBe('127.0.0.1');
    callback.searchParams.set('state',auth.searchParams.get('state')!);
    callback.searchParams.set('code','fixture-code');
    expect((await fetch(callback)).ok).toBe(true);
  });
  const request=vi.fn(async (url:RequestInfo|URL,init?:RequestInit)=>{
    expect(String(url)).toBe('https://oauth2.googleapis.com/token');
    expect(init?.redirect).toBe('error');
    const body=init?.body as URLSearchParams;
    expect(body.get('client_secret')).toBe(googleClient.clientSecret);
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(challenge);
    return new Response(JSON.stringify({access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:3600,scope:returnScope}),{status:200});
  });
  const service=new NativeMcpOAuthService(vault,open,3000,request);
  return {vault,service,open,request};
}

describe('Google Workspace OAuth',()=>{
  it('allows only five exact Workspace endpoints in addition to remote presets',()=>{
    expect(CONNECTOR_CATALOG.filter(canConfigureConnector)).toHaveLength(29);
    expect(CONNECTOR_CATALOG.filter(p=>p.url&&googleWorkspaceReadScopes(p.url))).toHaveLength(5);
    expect(googleWorkspaceReadScopes(endpoint)).toEqual([scope]);
    expect(googleWorkspaceReadScopes(endpoint+'?other=true')).toBeUndefined();
    expect(googleWorkspaceReadScopes('https://evil.example/mcp/v1')).toBeUndefined();
  });
  it('uses the exact read-only scopes for all five Google Workspace endpoints',()=>{
     const expected:[string,readonly string[]][]=[
       ['https://drivemcp.googleapis.com/mcp/v1',['https://www.googleapis.com/auth/drive.readonly']],
       ['https://gmailmcp.googleapis.com/mcp/v1',['https://www.googleapis.com/auth/gmail.readonly']],
       ['https://calendarmcp.googleapis.com/mcp/v1',['https://www.googleapis.com/auth/calendar.calendarlist.readonly','https://www.googleapis.com/auth/calendar.events.readonly','https://www.googleapis.com/auth/calendar.events.freebusy']],
       ['https://people.googleapis.com/mcp/v1',['https://www.googleapis.com/auth/contacts.readonly','https://www.googleapis.com/auth/userinfo.profile']],
       ['https://sheetsmcp.googleapis.com/mcp/v1',['https://www.googleapis.com/auth/drive.readonly','https://www.googleapis.com/auth/spreadsheets.readonly']],
     ];
     for(const [url,scopes] of expected){
       expect(googleWorkspaceReadScopes(url)).toEqual(scopes);
       expect(googleWorkspaceScopes(url,'read')).toEqual(scopes);
     }
     expect(googleWorkspaceScopes('https://people.googleapis.com/mcp/v1','manage')).toBeUndefined();
   });
   it('requires a registered Desktop client and never forwards Google credentials to another server',async()=>{
    const {service,open,request}=await fixture();
    expect(await service.login(endpoint)).toMatchObject({success:false,error:'GOOGLE_DESKTOP_CLIENT_REQUIRED'});
    expect(await service.login('https://evil.example/mcp',googleClient)).toMatchObject({success:false,error:'GOOGLE_ENDPOINT_REQUIRED'});
    expect(open).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it('exchanges an approved PKCE code at Google and stores a token only after consent',async()=>{
    const {service,vault}=await fixture();
    expect((await service.status(endpoint)).authenticated).toBe(false);
    expect(await service.login(endpoint,googleClient)).toEqual({success:true});
    expect((await service.status(endpoint)).authenticated).toBe(true);
    expect((await vault.get(endpoint)).tokens?.access_token).toBe('fixture-access');
    await service.logout(endpoint);
    expect((await service.status(endpoint)).authenticated).toBe(false);
  });
  it('rejects a grant that contains permissions outside the read-only allowlist',async()=>{
    const {service,vault}=await fixture(scope+' https://www.googleapis.com/auth/gmail.modify');
    expect(await service.login(endpoint,googleClient)).toMatchObject({success:false,error:'GOOGLE_TOKEN_INVALID'});
    expect((await vault.get(endpoint)).tokens).toBeUndefined();
   });
   it('keeps the Gmail grant when refresh fails; only explicit logout removes it',async()=>{
     const {service,vault,open}=await fixture();
     expect(await service.login(endpoint,googleClient)).toEqual({success:true});
     const saved=await vault.get(endpoint);
     expect(saved.tokens?.refresh_token).toBe('fixture-refresh');
     await vault.set(endpoint,{...saved,issuedAt:1});
     const remove=vi.spyOn(vault,'remove');
     const refreshService=new NativeMcpOAuthService(vault,open,3000,vi.fn(async()=>new Response('unavailable',{status:503})));
     expect(await refreshService.status(endpoint)).toEqual({authenticated:false});
     expect(remove).not.toHaveBeenCalled();
     expect((await vault.get(endpoint)).tokens?.refresh_token).toBe('fixture-refresh');
     await refreshService.logout(endpoint);
     expect(remove).toHaveBeenCalledOnce();
   });
  });
