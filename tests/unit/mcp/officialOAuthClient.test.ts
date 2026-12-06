import {describe,it,expect,afterEach,vi} from 'vitest';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {loadOfficialGoogleClient,parseGoogleDesktopDownload} from '@process/resources/nativePlatform/officialOAuthClient';
import {googleWorkspaceScopes} from '@/common/integrations/connectorCatalog';
import {NativeMcpOAuthService,type McpOAuthVault} from '@process/resources/nativePlatform/oauthDriver';
const {provisionDesktopOAuth,provisionLocalPublisherOAuth}=createRequire(import.meta.url)('../../../scripts/provisionDesktopOAuth.js') as {provisionDesktopOAuth:(dir:string,env:NodeJS.ProcessEnv)=>boolean;provisionLocalPublisherOAuth:(file:string,env:NodeJS.ProcessEnv)=>boolean};
const fixture={installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-native-value',auth_uri:'https://accounts.google.com/o/oauth2/auth',token_uri:'https://oauth2.googleapis.com/token'}};
const dirs:string[]=[];
async function setup(){const dir=await mkdtemp(path.join(os.tmpdir(),'tomny-oauth-'));dirs.push(dir);const file=path.join(dir,'client.json');await writeFile(file,JSON.stringify(fixture));return {dir,file};}
afterEach(async()=>{vi.unstubAllEnvs();await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
describe('official native OAuth release provisioning',()=>{
  it('accepts only the downloaded Desktop client and fixed Google endpoints',()=>{
    expect(parseGoogleDesktopDownload(fixture)).toEqual({clientId:fixture.installed.client_id,clientSecret:fixture.installed.client_secret});
    expect(parseGoogleDesktopDownload({web:fixture.installed})).toBeUndefined();
    expect(parseGoogleDesktopDownload({installed:{...fixture.installed,token_uri:'https://example.test/token'}})).toBeUndefined();
  });
  it('loads the same registered client for an installed release without runtime environment variables',async()=>{
    const {dir,file}=await setup();
    expect(provisionDesktopOAuth(dir,{TOMNY_GOOGLE_DESKTOP_CLIENT_FILE:file})).toBe(true);
    expect(JSON.parse(await readFile(path.join(dir,'tomny-oauth-desktop.json'),'utf8'))).toEqual({version:1,google:{clientId:fixture.installed.client_id,clientSecret:fixture.installed.client_secret}});
    const result=await loadOfficialGoogleClient({packaged:true,resourcesPath:dir,env:{}});
    expect(result).toMatchObject({state:'configured',source:'release',client:{clientId:fixture.installed.client_id}});
    expect(provisionDesktopOAuth(dir,{})).toBe(false);
    expect(await loadOfficialGoogleClient({packaged:true,resourcesPath:dir,env:{}})).toEqual({state:'missing'});
  });
    it('does not borrow the model provider Google client for connector authentication',async()=>{
    expect(await loadOfficialGoogleClient({packaged:false,env:{TOMNY_GOOGLE_OAUTH_CLIENT_ID:fixture.installed.client_id,TOMNY_GOOGLE_OAUTH_CLIENT_SECRET:fixture.installed.client_secret}})).toEqual({state:'missing'});
  });
    it('loads a local publisher configuration without a newly inherited OAuth environment variable',async()=>{
    const {dir,file}=await setup();
    const env={LOCALAPPDATA:dir};
    expect(provisionLocalPublisherOAuth(file,env)).toBe(true);
    expect(await loadOfficialGoogleClient({packaged:false,env})).toMatchObject({state:'configured',source:'development',client:{clientId:fixture.installed.client_id}});
    expect(provisionDesktopOAuth(dir,env)).toBe(true);
    expect(await loadOfficialGoogleClient({packaged:true,resourcesPath:dir,env:{}})).toMatchObject({state:'configured',source:'release',client:{clientId:fixture.installed.client_id}});
  });
  it('rejects invalid and missing production configuration instead of publishing a broken OAuth release',async()=>{
    const {dir,file}=await setup();
    expect(()=>provisionDesktopOAuth(dir,{TOMNY_REQUIRE_OFFICIAL_GOOGLE_OAUTH:'1'})).toThrow('not provisioned');
    await writeFile(file,JSON.stringify({web:fixture.installed}));
    expect(()=>provisionDesktopOAuth(dir,{TOMNY_GOOGLE_DESKTOP_CLIENT_FILE:file})).toThrow('Desktop OAuth client');
    expect(await loadOfficialGoogleClient({packaged:false,env:{TOMNY_GOOGLE_DESKTOP_CLIENT_FILE:file}})).toEqual({state:'invalid'});
  });
  it('uses the publisher client automatically, allows explicit scope change, and rejects stale personal client precedence',async()=>{
    const {file}=await setup();
    vi.stubEnv('TOMNY_GOOGLE_DESKTOP_CLIENT_FILE',file);
    const vault={get:vi.fn(async()=>({google:{clientId:'personal.apps.googleusercontent.com',clientSecret:'old'}})),set:vi.fn(async()=>undefined)} as unknown as McpOAuthVault;
    const open=vi.fn(async(address:string)=>{
      const url=new URL(address);
      expect(url.searchParams.get('client_id')).toBe(fixture.installed.client_id);
      expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/gmail.send');
      const callback=new URL(url.searchParams.get('redirect_uri')!);
      callback.searchParams.set('state',url.searchParams.get('state')!);callback.searchParams.set('code','fixture-code');
      const reply=await fetch(callback);expect(reply.ok).toBe(true);await reply.text();
    });
    const request=vi.fn(async()=>new Response(JSON.stringify({access_token:'fixture-token',token_type:'Bearer',expires_in:3600,scope:googleWorkspaceScopes('https://gmailmcp.googleapis.com/mcp/v1','manage')!.join(' ')}),{status:200})) as unknown as typeof fetch;
    const service=new NativeMcpOAuthService(vault,open,5000,request);
    expect(await service.login('https://gmailmcp.googleapis.com/mcp/v1',undefined,'manage')).toEqual({success:true});
        expect(open).toHaveBeenCalledOnce();
    const partial=vi.fn(async()=>new Response(JSON.stringify({access_token:'fixture-token',token_type:'Bearer',expires_in:3600,scope:'https://www.googleapis.com/auth/gmail.send'}),{status:200})) as unknown as typeof fetch;
    vi.mocked(vault.set).mockClear();
    expect(await new NativeMcpOAuthService(vault,open,5000,partial).login('https://gmailmcp.googleapis.com/mcp/v1',undefined,'manage')).toEqual({success:false,error:'GOOGLE_SCOPE_INCOMPLETE'});
    expect(vault.set).not.toHaveBeenCalled();
  });
});
