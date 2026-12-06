import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { googleWorkspaceReadScopes, googleWorkspaceScopes, type GoogleWorkspaceClient, type GoogleWorkspaceAccess } from '@/common/integrations/connectorCatalog';
import { createServer } from 'node:http';
import { loadOfficialGoogleClient, validateGoogleDesktopClient } from './officialOAuthClient';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, shell, safeStorage } from 'electron';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';

type OAuthRecord = { client?: OAuthClientInformationMixed; google?: GoogleWorkspaceClient; tokens?: OAuthTokens; verifier?: string; issuedAt?: number };
type OAuthRecords = Record<string, OAuthRecord>;
const usableToken = (record: OAuthRecord): string | undefined => {
  if (record.issuedAt !== undefined && record.tokens?.expires_in !== undefined && Date.now() >= record.issuedAt + record.tokens.expires_in * 1000) return undefined;
  return record.tokens?.access_token;
};

const vaultTails = new Map<string, Promise<unknown>>();
export class McpOAuthVault {
  constructor(private readonly filePath: string) {}
  async get(serverUrl: string): Promise<OAuthRecord> {
    return (await this.read())[serverUrl] ?? {};
  }
    private async mutate(change: (records: OAuthRecords) => void): Promise<void> {
    const prior = vaultTails.get(this.filePath) ?? Promise.resolve();
    const next = prior.catch((): undefined => undefined).then(async () => {
      const records = await this.read();
      change(records);
      if (Object.keys(records).length === 0) await rm(this.filePath, { force: true });
      else await this.write(records);
    });
    vaultTails.set(this.filePath, next);
    try { await next; } finally { if (vaultTails.get(this.filePath) === next) vaultTails.delete(this.filePath); }
  }
  async set(serverUrl: string, value: OAuthRecord, signal?: AbortSignal): Promise<void> {
    await this.mutate(records => { if (signal?.aborted) throw new Error('OAUTH_CANCELLED'); records[serverUrl] = value; });
  }
    /** Atomic refresh commit: a logout or a newer login must win over a late refresh. */
  async replaceIfCurrent(serverUrl:string,expected:OAuthRecord,value:OAuthRecord):Promise<boolean>{
    let replaced=false;
    await this.mutate(records=>{
      if(!records[serverUrl]||JSON.stringify(records[serverUrl])!==JSON.stringify(expected))return;
      records[serverUrl]=value;replaced=true;
    });
    return replaced;
  }
  async remove(serverUrl: string): Promise<void> {
    await this.mutate(records => { delete records[serverUrl]; });
  }
  async authenticated(): Promise<string[]> {
    const records = await this.read();
    return Object.entries(records)
      .filter(([, value]) => Boolean(usableToken(value)))
      .map(([url]) => url);
  }
  private async read(): Promise<OAuthRecords> {
    try {
      const encrypted = Buffer.from(await readFile(this.filePath, 'utf8'), 'base64');
      return JSON.parse(safeStorage.decryptString(encrypted)) as OAuthRecords;
    } catch {
      return {};
    }
  }
  private async write(value: OAuthRecords): Promise<void> {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable.');
    await mkdir(path.dirname(this.filePath), { recursive: true });
        const temp = this.filePath + '.' + randomUUID() + '.tmp';
    try { await writeFile(temp, safeStorage.encryptString(JSON.stringify(value)).toString('base64'), {encoding:'utf8',mode:0o600}); await rename(temp,this.filePath); }
    finally { await rm(temp,{force:true}).catch((): undefined => undefined); }
  }
}

const scopeSet=(scope:string)=>new Set(scope.trim().split(/\s+/u).filter(Boolean));
const sameScopes=(scope:string,required:readonly string[])=>{
  const granted=scopeSet(scope);
  return granted.size===new Set(required).size&&required.every(item=>granted.has(item));
};
/** Only advertise complete access modes until per-tool partial-grant support exists. */
const validGoogleGrant=(serverUrl:string,scope:unknown):scope is string=>
  typeof scope==='string'&&(['read','manage'] as const).some(mode=>{
    const required=googleWorkspaceScopes(serverUrl,mode);
    return required!==undefined&&sameScopes(scope,required);
  });
const refreshJobs=new Map<string,Promise<string|undefined>>();
/** Refresh only the previously granted Google scopes, with a bounded request and an atomic commit. */
export async function refreshGoogleMcpToken(vault:McpOAuthVault,serverUrl:string,request:typeof fetch=fetch):Promise<string|undefined>{
  if(!googleWorkspaceReadScopes(serverUrl))return undefined;
    const record=await vault.get(serverUrl);
  if(!validGoogleGrant(serverUrl,record.tokens?.scope))return undefined;
  const current=usableToken(record);
  if(current)return current;
  if(!record.google||!record.tokens?.refresh_token||!record.tokens.scope)return undefined;
  const existing=refreshJobs.get(serverUrl);
  if(existing)return existing;
  const refresh=async()=>{
    try{
      const result=await request('https://oauth2.googleapis.com/token',{
        method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:record.google!.clientId,client_secret:record.google!.clientSecret,refresh_token:record.tokens!.refresh_token!,grant_type:'refresh_token'}),
        redirect:'error',signal:AbortSignal.timeout(15000)
      });
      if(!result.ok)return undefined;
      const raw=await result.text();
      if(raw.length>65536)return undefined;
      const value=JSON.parse(raw) as Partial<OAuthTokens>;
      const scope=value.scope??record.tokens!.scope!;
      const allowed=new Set(record.tokens!.scope!.split(/\s+/u));
      if(typeof value.access_token!=='string'||!value.access_token||value.access_token.length>16384||/[\r\n]/u.test(value.access_token)||typeof value.token_type!=='string'||value.token_type.toLowerCase()!=='bearer'||typeof value.expires_in!=='number'||!Number.isFinite(value.expires_in)||value.expires_in<=0||typeof scope!=='string'||!sameScopes(scope,[...allowed])||(value.refresh_token!==undefined&&(typeof value.refresh_token!=='string'||value.refresh_token.length>16384)))return undefined;
      const next:OAuthRecord={...record,tokens:{access_token:value.access_token,token_type:value.token_type,expires_in:value.expires_in,scope,refresh_token:value.refresh_token??record.tokens!.refresh_token},issuedAt:Date.now()};
      return await vault.replaceIfCurrent(serverUrl,record,next)?value.access_token:undefined;
    }catch{return undefined;}
  };
  const job=refresh();
  refreshJobs.set(serverUrl,job);
  try{return await job;}finally{if(refreshJobs.get(serverUrl)===job)refreshJobs.delete(serverUrl);}
}

/** Main-only launch credential; never return it through a renderer IPC. */
export const readNativeMcpAccessToken = async (serverUrl: string): Promise<string | undefined> => {
  const url = new URL(serverUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return undefined;
    const vault=new McpOAuthVault(path.join(app.getPath('userData'),'tomny-core','mcp-oauth.enc'));
  const record=await vault.get(serverUrl);
    if(googleWorkspaceReadScopes(serverUrl))return refreshGoogleMcpToken(vault,serverUrl);
  return usableToken(record);
};

class DesktopOAuthProvider implements OAuthClientProvider {
  private record: OAuthRecord = {};
  constructor(
    private readonly serverUrl: string,
    readonly redirectUrl: URL,
    private readonly oauthState: string,
    private readonly vault: McpOAuthVault,
        private readonly open: (url: string) => Promise<void>,
    private readonly signal?: AbortSignal
  ) {}
  state(): string {
    return this.oauthState;
  }
  readonly clientMetadata = {
    client_name: 'Tomny Agentic',
    redirect_uris: [this.redirectUrl.toString()],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
  async load(): Promise<void> {
    this.record = await this.vault.get(this.serverUrl);
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.record.client;
  }
  async saveClientInformation(client: OAuthClientInformationMixed): Promise<void> {
    this.record.client = client;
    await this.persist();
  }
  tokens(): OAuthTokens | undefined {
        return usableToken(this.record) ? this.record.tokens : this.record.tokens?.refresh_token ? {...this.record.tokens, access_token:'', expires_in:0} : undefined;
  }
  async saveTokens(tokens: OAuthTokens): Promise<void> {
        this.record.tokens = tokens;
    this.record.issuedAt = Date.now();
    await this.persist();
  }
  async redirectToAuthorization(url: URL): Promise<void> {
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid OAuth authorization endpoint.');
        this.signal?.throwIfAborted();
    await this.open(url.toString());
  }
  async saveCodeVerifier(verifier: string): Promise<void> {
    this.record.verifier = verifier;
    await this.persist();
  }
  codeVerifier(): string {
    if (!this.record.verifier) throw new Error('OAuth verifier is missing.');
    return this.record.verifier;
  }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (scope === 'all') this.record = {};
    else if (scope === 'client') delete this.record.client;
    else if (scope === 'tokens') delete this.record.tokens;
    else if (scope === 'verifier') delete this.record.verifier;
    await this.persist();
  }
  private persist(): Promise<void> {
        return this.vault.set(this.serverUrl, this.record, this.signal);
  }
}

const callbackListener = async (): Promise<{
  redirectUrl: URL;
  state: string;
  code: Promise<string>;
  close: () => void;
}> => {
  const state = randomBytes(24).toString('base64url');
  let resolveCode!: (value: string) => void;
  let rejectCode!: (reason: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
    void code.catch((): undefined => undefined);
  const server = createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
        if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
      response.writeHead(400).end('Invalid OAuth state.');
      return;
    }
    const value = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    if (!value) {
      response.writeHead(400).end('Authorization failed.');
      rejectCode(new Error(error || 'OAuth authorization code is missing.'));
      return;
    }
    response
      .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      .end('Authorization complete. You can return to Tomny.');
    resolveCode(value);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('OAuth callback listener failed.');
  return {
    redirectUrl: new URL(`http://127.0.0.1:${address.port}/callback`),
    state,
    code,
    close: () => server.close(),
  };
};

export class NativeMcpOAuthService {
  private readonly challenges=new Map<string,{scope?:string;resourceMetadataUrl?:URL;expires:number}>();
  rememberChallenge(serverUrl:string,challenge:{scope?:string;resourceMetadataUrl?:URL}){
    const url=challenge.resourceMetadataUrl;
    const validUrl=url&&url.protocol==='https:'&&!url.username&&!url.password&&!url.hash?url:undefined;
    const scope=typeof challenge.scope==='string'&&challenge.scope.length<=4096&&!/[\r\n]/u.test(challenge.scope)?challenge.scope:undefined;
    this.challenges.set(serverUrl,{scope,resourceMetadataUrl:validUrl,expires:Date.now()+120000});
    while(this.challenges.size>64)this.challenges.delete(this.challenges.keys().next().value!);
  }
  private readonly googleJobs = new Map<string, AbortController>();
  constructor(
    private readonly vault: McpOAuthVault,
    private readonly open = (url: string): Promise<void> => shell.openExternal(url).then((): void => undefined),
    private readonly timeoutMs = 180_000,
    private readonly request: typeof fetch = fetch

  ) {}
  async status(serverUrl: string): Promise<{ authenticated: boolean }> {
        if(googleWorkspaceReadScopes(serverUrl))return {authenticated:Boolean(await refreshGoogleMcpToken(this.vault,serverUrl,this.request))};
    return { authenticated: (await this.vault.authenticated()).includes(serverUrl) };
  }
  authenticated(): Promise<string[]> {
    return this.vault.authenticated();
  }
    cancel(serverUrl:string):boolean {
    const job=this.googleJobs.get(serverUrl);
    if(!job)return false;
    job.abort();
    return true;
  }
  async logout(serverUrl: string): Promise<void> {
    this.cancel(serverUrl);
    await this.vault.remove(serverUrl);
  }
  private async loginGoogle(serverUrl: string, scopes: readonly string[], client?: GoogleWorkspaceClient): Promise<{ success: boolean; error?: string }> {
    if (this.googleJobs.has(serverUrl)) return {success:false,error:'OAUTH_BUSY'};
    const controller = new AbortController();
    this.googleJobs.set(serverUrl, controller);
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let callback: Awaited<ReturnType<typeof callbackListener>> | undefined;
    try {
            // A Tomny-owned registered desktop client can be provisioned by the release environment.
      // Never reuse another application's client ID or invent a Google credential.
            const official=await loadOfficialGoogleClient();
      if(client===undefined&&official.state==='invalid')return {success:false,error:'GOOGLE_OFFICIAL_CLIENT_INVALID'};
      const credentials=validateGoogleDesktopClient(client??(official.state==='configured'?official.client:(await this.vault.get(serverUrl)).google));
      if (!credentials || typeof credentials.clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(credentials.clientId)
        || typeof credentials.clientSecret !== 'string' || !/^[a-zA-Z0-9_-]{1,512}$/.test(credentials.clientSecret)) {
        return {success:false,error:'GOOGLE_DESKTOP_CLIENT_REQUIRED'};
      }
            callback = await callbackListener();
      controller.signal.throwIfAborted();
      const verifier = randomBytes(48).toString('base64url');
      const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authorize.search = new URLSearchParams({
        client_id: credentials.clientId, redirect_uri: callback.redirectUrl.toString(), response_type:'code',
        scope:scopes.join(' '), state:callback.state, code_challenge_method:'S256',
        code_challenge:createHash('sha256').update(verifier).digest('base64url'), access_type:'offline', prompt:'consent'
      }).toString();
      const cancelled = new Promise<never>((_,reject) => {
        if(controller.signal.aborted) reject(new Error('OAUTH_CANCELLED'));
        else controller.signal.addEventListener('abort',()=>reject(new Error('OAUTH_CANCELLED')),{once:true});
      });
            try{await Promise.race([this.open(authorize.toString()), cancelled]);}catch{return {success:false,error:controller.signal.aborted?'OAUTH_TIMEOUT_OR_CANCELLED':'OAUTH_BROWSER_OPEN_FAILED'};}
            let code:string;
      try{code=await Promise.race([callback.code,cancelled]);}catch{return {success:false,error:controller.signal.aborted?'OAUTH_TIMEOUT_OR_CANCELLED':'OAUTH_USER_DENIED'};}
      const response = await this.request('https://oauth2.googleapis.com/token',{
        method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:credentials.clientId,client_secret:credentials.clientSecret,
          code,code_verifier:verifier,redirect_uri:callback.redirectUrl.toString(),grant_type:'authorization_code'}),
        redirect:'error',signal:controller.signal,
      });
      if (!response.ok) return {success:false,error:'GOOGLE_TOKEN_EXCHANGE_FAILED'};
      const raw = await response.text();
      if(raw.length>65536) return {success:false,error:'GOOGLE_TOKEN_INVALID'};
      const data = JSON.parse(raw) as Partial<OAuthTokens>;
      if(typeof data.access_token !== 'string' || !data.access_token || data.access_token.length>16384 || /\s/u.test(data.access_token) ||
        typeof data.token_type !== 'string' || data.token_type.toLowerCase()!=='bearer' ||
        typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in<=0 ||
        typeof data.scope !== 'string' || [...scopeSet(data.scope)].some(scope=>!scopes.includes(scope)) ||
        (data.refresh_token!==undefined && (typeof data.refresh_token!=='string'||data.refresh_token.length>16384))) {
        return {success:false,error:'GOOGLE_TOKEN_INVALID'};
      }
            if(!sameScopes(data.scope,scopes))return {success:false,error:'GOOGLE_SCOPE_INCOMPLETE'};
      const tokens:OAuthTokens={access_token:data.access_token, token_type:data.token_type, expires_in:data.expires_in,scope:data.scope,refresh_token:data.refresh_token};
      await this.vault.set(serverUrl,{google:{clientId:credentials.clientId,clientSecret:credentials.clientSecret},tokens,issuedAt:Date.now()},controller.signal);
            controller.signal.throwIfAborted();
      return {success:true};
    } catch { return {success:false,error:controller.signal.aborted?'OAUTH_TIMEOUT_OR_CANCELLED':'GOOGLE_OAUTH_FAILED'}; }
    finally { clearTimeout(timer); callback?.close(); this.googleJobs.delete(serverUrl); }
  }
    async login(serverUrl: string, googleClient?: GoogleWorkspaceClient, googleAccess?:GoogleWorkspaceAccess): Promise<{ success: boolean; error?: string }> {
    const scopes = googleWorkspaceReadScopes(serverUrl);
        if(scopes){
      const access=googleAccess??googleClient?.access??'read';
      const granted=googleWorkspaceScopes(serverUrl,access);
      if(!granted)return {success:false,error:'GOOGLE_SCOPE_MODE_UNSUPPORTED'};
      return this.loginGoogle(serverUrl,granted,googleClient);
    }
        if(googleClient !== undefined||googleAccess!==undefined) return {success:false,error:'GOOGLE_ENDPOINT_REQUIRED'};
        let address: URL;
    try { address = new URL(serverUrl); } catch { return {success:false,error:'Invalid OAuth endpoint'}; }
    if (address.protocol !== 'https:' || address.username || address.password || address.hash) return {success:false,error:'OAuth requires a secure HTTPS endpoint'};
        if (this.googleJobs.has(serverUrl)) return {success:false,error:'OAUTH_BUSY'};
    const controller=new AbortController();
    this.googleJobs.set(serverUrl,controller);
    const deadline=setTimeout(()=>controller.abort(),this.timeoutMs);
    let callback:Awaited<ReturnType<typeof callbackListener>>|undefined;
    const cancelled=new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new Error('OAUTH_TIMEOUT_OR_CANCELLED')),{once:true}));
    void cancelled.catch(():undefined=>undefined);
    try {
      callback=await callbackListener();
      controller.signal.throwIfAborted();
      const provider=new DesktopOAuthProvider(serverUrl,callback.redirectUrl,callback.state,this.vault,this.open,controller.signal);
            const fetchFn=(url:string|URL,init?:RequestInit)=>{
        const target=new URL(url);
        if(target.protocol!=='https:'||target.username||target.password||target.hash)throw new Error('OAUTH_INSECURE_ENDPOINT');
        return this.request(target,{...init,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000),...(init?.signal?[init.signal]:[])])});
      };
      await provider.load();
            const challenge=this.challenges.get(serverUrl);
      this.challenges.delete(serverUrl);
      const options={serverUrl,fetchFn,...(challenge&&challenge.expires>Date.now()?{scope:challenge.scope,resourceMetadataUrl:challenge.resourceMetadataUrl}:{})};
      const result=await Promise.race([auth(provider,options),cancelled]);
      if(result==='AUTHORIZED')return {success:true};
      const authorizationCode=await Promise.race([callback.code,cancelled]);
      const completed=await Promise.race([auth(provider,{...options,authorizationCode}),cancelled]);
      return completed==='AUTHORIZED'?{success:true}:{success:false,error:'OAuth authorization did not complete'};
    }catch{return {success:false,error:controller.signal.aborted?'OAUTH_TIMEOUT_OR_CANCELLED':'OAUTH_LOGIN_FAILED'};}
    finally{clearTimeout(deadline);callback?.close();this.googleJobs.delete(serverUrl);}
    
  }
}
