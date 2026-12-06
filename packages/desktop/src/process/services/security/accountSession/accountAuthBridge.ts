import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  ACCOUNT_SESSION_NATIVE_CHANNELS,
  type AccountDiagnosticsConsentNativeResult,
  type AccountSessionNativeSignInResult,
  type AccountSessionNativeSupabaseSession,
  type AccountSessionNativeSupabaseSessionResult,
} from '@/common/types/platform/electron';
import type { AccountSessionService } from './accountSessionService';
import {parseBrokerConnectorRequest} from '@process/connectors/brokerConnectorService';
import type {BrokerConnectorRequest,BrokerConnectorResponse} from '@/common/types/platform/electron';
import type { CloudDeviceNativeStatus, CloudDeviceAssignment, CloudDeviceDecision, CloudRecordKind, CloudWorkspaceRecord, CloudWorkspaceMutation, CloudWorkspaceDelete, CloudHeadlessRequest, CloudHeadlessResponse } from '@/common/types/platform/electron';

export type AccountAuthBridgeOptions = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
    accountSession: AccountSessionService;
  cloudDevice?: {localAgentEnable?():Promise<CloudDeviceNativeStatus>;localAgentDisable?():Promise<CloudDeviceNativeStatus>;status():Promise<CloudDeviceNativeStatus>;enable():Promise<CloudDeviceNativeStatus>;disable():Promise<CloudDeviceNativeStatus>;inbox?():Promise<CloudDeviceAssignment[]>;decide?(input:CloudDeviceDecision):Promise<{ok:true}>;workspaceList?(kind:CloudRecordKind):Promise<CloudWorkspaceRecord[]>;workspaceSave?(input:CloudWorkspaceMutation):Promise<{id:string;revision:number}>;workspaceDelete?(input:CloudWorkspaceDelete):Promise<{ok:true}>;headless?(input:CloudHeadlessRequest):Promise<CloudHeadlessResponse>};
    brokerConnectors?: (input:BrokerConnectorRequest)=>Promise<BrokerConnectorResponse>;
  verifySender(event: IpcMainInvokeEvent): boolean;
  /** Main-owned, device-local telemetry preference. The renderer cannot supply account identity. */
  diagnosticsConsent: Readonly<{
    get: () => boolean;
    set: (granted: boolean) => void;
  }>;
  /** Main-only OIDC composition. Until configured, sign-in must fail closed. */
  beginSignIn?: () => Promise<AccountSessionNativeSignInResult>;
  /** Main verifies the short-lived Supabase token against its configured project before persistence. */
  admitSupabaseSession?: (
    session: AccountSessionNativeSupabaseSession
  ) => Promise<AccountSessionNativeSupabaseSessionResult>;
}>;

const unavailable: AccountSessionNativeSignInResult = Object.freeze({
  started: false,
  code: 'ACCOUNT_SIGN_IN_NOT_CONFIGURED',
});

const parseDiagnosticsConsentRequest = (value: unknown): boolean | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 1 && Object.hasOwn(record, 'granted') && typeof record.granted === 'boolean'
    ? record.granted
    : undefined;
};

const parseSupabaseSession = (value: unknown): AccountSessionNativeSupabaseSession | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const accessToken = typeof record.accessToken === 'string' ? record.accessToken : '';
  const refreshToken = typeof record.refreshToken === 'string' ? record.refreshToken : undefined;
  if (
    Object.keys(record).some((key) => key !== 'accessToken' && key !== 'refreshToken') ||
    accessToken.length === 0 ||
    accessToken.length > 32_768 ||
    (refreshToken !== undefined && (refreshToken.length === 0 || refreshToken.length > 32_768))
  ) {
    return undefined;
  }
  return refreshToken === undefined ? { accessToken } : { accessToken, refreshToken };
};

/**
 * Narrow account IPC. No renderer payload can supply an account ID, issuer,
 * token, or publisher identity. Diagnostics consent additionally requires a
 * currently online-validated account; all handlers require the trusted top-level UI.
 */
export const registerAccountAuthBridge = (options: AccountAuthBridgeOptions): (() => void) => {
  const requireTrustedSender = (event: IpcMainInvokeEvent): void => {
    if (!options.verifySender(event)) throw new Error('ACCOUNT_SESSION_SENDER_UNTRUSTED');
  };
  const diagnosticsUnauthorized = (event: IpcMainInvokeEvent): AccountDiagnosticsConsentNativeResult =>
    options.verifySender(event)
      ? { ok: false, code: 'ACCOUNT_DIAGNOSTICS_CONSENT_ACCOUNT_REQUIRED' }
      : { ok: false, code: 'ACCOUNT_DIAGNOSTICS_CONSENT_SENDER_UNTRUSTED' };
  const hasTrustedOnlineSession = (event: IpcMainInvokeEvent): boolean => {
    if (!options.verifySender(event)) return false;
    try {
      options.accountSession.requireOnlineSession();
      return true;
    } catch {
      return false;
    }
  };

      if(options.brokerConnectors)options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.brokerConnectors,async(event,raw:unknown)=>{
    requireTrustedSender(event);
    return options.brokerConnectors!(parseBrokerConnectorRequest(raw));
  });
    if(options.cloudDevice){
    for(const method of ['localAgentEnable','localAgentDisable'] as const){
      if(options.cloudDevice?.[method])options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS[method],async event=>{
        requireTrustedSender(event);return options.cloudDevice![method]!();
      });
    }
    for(const [channel,method] of [[ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceStatus,'status'],[ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceEnable,'enable'],[ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceDisable,'disable']] as const){
      options.ipcMain.handle(channel,async event=>{requireTrustedSender(event);return options.cloudDevice![method]();});
    }
  }
    if(options.cloudDevice?.inbox&&options.cloudDevice?.decide){
    options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceInbox,async event=>{requireTrustedSender(event);return options.cloudDevice!.inbox!();});
    options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceDecide,async(event,input:unknown)=>{
      requireTrustedSender(event);
      if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid assignment decision');
      const v=input as Record<string,unknown>;
      if(typeof v.id!=='string'||!['accept','decline','complete'].includes(String(v.action))||Object.keys(v).some(k=>!['id','action','result'].includes(k)))throw Error('Invalid assignment decision');
      if(v.action==='complete'&&(typeof v.result!=='string'||!v.result.trim()||v.result.length>4000))throw Error('Invalid assignment result');
      return options.cloudDevice!.decide!({id:v.id,action:v.action as CloudDeviceDecision['action'],...(v.action==='complete'?{result:v.result as string}:{})});
    });
  }
    if(options.cloudDevice?.workspaceList&&options.cloudDevice.workspaceSave&&options.cloudDevice.workspaceDelete){
    options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceList,async(event,kind:unknown)=>{
      requireTrustedSender(event);
      if(typeof kind!=='string'||!['note','memory','knowledge','chat','settings','harness','skill'].includes(kind))throw Error('Invalid workspace kind');
      return options.cloudDevice!.workspaceList!(kind as CloudRecordKind);
    });
    for(const [channel,method] of [[ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceSave,'workspaceSave'],[ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceDelete,'workspaceDelete']] as const){
      options.ipcMain.handle(channel,async(event,raw:unknown)=>{
        requireTrustedSender(event);
        if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid workspace request');
        const v=raw as Record<string,unknown>;
        if(typeof v.kind!=='string'||!['note','memory','knowledge','chat','settings','harness','skill'].includes(v.kind)||typeof v.revision!=='number'||!Number.isSafeInteger(v.revision)||v.revision<0||v.id!==undefined&&typeof v.id!=='string')throw Error('Invalid workspace request');
        if(method==='workspaceSave'){
          if(Object.keys(v).some(k=>!['kind','revision','id','content'].includes(k))||typeof v.content!=='string'||v.content.length>10000)throw Error('Invalid workspace save');
          return options.cloudDevice!.workspaceSave!({kind:v.kind as CloudRecordKind,id:v.id as string|undefined,revision:v.revision,content:v.content});
        }
        if(Object.keys(v).some(k=>!['kind','revision','id'].includes(k))||typeof v.id!=='string')throw Error('Invalid workspace delete');
        return options.cloudDevice!.workspaceDelete!({kind:v.kind as CloudRecordKind,id:v.id,revision:v.revision});
      });
    }
  }
    if(options.cloudDevice?.headless)options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudHeadless,async(event,raw:unknown)=>{
    requireTrustedSender(event);
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid headless request');
    const v=raw as Record<string,unknown>,conversationId=v.conversationId;
    if(typeof conversationId!=='string'||!(/^[0-9a-f-]{36}$/i).test(conversationId))throw Error('Invalid conversation');
    if(v.action==='status'||v.action==='list')return options.cloudDevice!.headless!({action:v.action,conversationId});
    if(v.action==='submit'&&typeof v.requestId==='string'&&typeof v.prompt==='string'&&v.confirm===true)return options.cloudDevice!.headless!({action:'submit',conversationId,requestId:v.requestId,prompt:v.prompt,confirm:true});
    if(v.action==='cancel'&&typeof v.jobId==='string')return options.cloudDevice!.headless!({action:'cancel',conversationId,jobId:v.jobId});
    throw Error('Invalid headless request');
  });
  options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.getStatus, async (event) => {
    requireTrustedSender(event);
    return options.accountSession.restore();
  });
  options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.beginSignIn, async (event) => {
    requireTrustedSender(event);
    return options.beginSignIn === undefined ? unavailable : options.beginSignIn();
  });
  options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.admitSupabaseSession, async (event, raw: unknown) => {
    requireTrustedSender(event);
    if (options.admitSupabaseSession === undefined) {
      return { ok: false, code: 'ACCOUNT_SUPABASE_NOT_CONFIGURED', message: 'Supabase account is not configured.' };
    }
    const session = parseSupabaseSession(raw);
    if (session === undefined) {
      return { ok: false, code: 'ACCOUNT_SUPABASE_SESSION_INVALID', message: 'Supabase session is invalid.' };
    }
    try {
      return await options.admitSupabaseSession(session);
    } catch {
      return {
        ok: false,
        code: 'ACCOUNT_SUPABASE_SESSION_INVALID',
        message: 'Supabase session could not be verified.',
      };
    }
  });
  options.ipcMain.handle(ACCOUNT_SESSION_NATIVE_CHANNELS.signOut, async (event) => {
    requireTrustedSender(event);
    await options.accountSession.signOut();
  });
  options.ipcMain.handle(
    ACCOUNT_SESSION_NATIVE_CHANNELS.getDiagnosticsConsent,
    async (event): Promise<AccountDiagnosticsConsentNativeResult> => {
      if (!hasTrustedOnlineSession(event)) return diagnosticsUnauthorized(event);
      try {
        return { ok: true, granted: options.diagnosticsConsent.get() };
      } catch {
        return { ok: false, code: 'ACCOUNT_DIAGNOSTICS_CONSENT_UNAVAILABLE' };
      }
    }
  );
  options.ipcMain.handle(
    ACCOUNT_SESSION_NATIVE_CHANNELS.setDiagnosticsConsent,
    async (event, raw: unknown): Promise<AccountDiagnosticsConsentNativeResult> => {
      if (!hasTrustedOnlineSession(event)) return diagnosticsUnauthorized(event);
      const granted = parseDiagnosticsConsentRequest(raw);
      if (granted === undefined) return { ok: false, code: 'ACCOUNT_DIAGNOSTICS_CONSENT_REQUEST_INVALID' };
      try {
        options.diagnosticsConsent.set(granted);
        return { ok: true, granted };
      } catch {
        return { ok: false, code: 'ACCOUNT_DIAGNOSTICS_CONSENT_UNAVAILABLE' };
      }
    }
  );

    return () => {
    if(options.brokerConnectors)options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.brokerConnectors);
        if(options.cloudDevice)for(const channel of [ACCOUNT_SESSION_NATIVE_CHANNELS.localAgentEnable,ACCOUNT_SESSION_NATIVE_CHANNELS.localAgentDisable,ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceStatus,ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceEnable,ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceDisable])options.ipcMain.removeHandler(channel);
        if(options.cloudDevice?.inbox&&options.cloudDevice?.decide){options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceInbox);options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudDeviceDecide);}
        if(options.cloudDevice?.workspaceList&&options.cloudDevice.workspaceSave&&options.cloudDevice.workspaceDelete)for(const channel of [ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceList,ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceSave,ACCOUNT_SESSION_NATIVE_CHANNELS.cloudWorkspaceDelete])options.ipcMain.removeHandler(channel);
        if(options.cloudDevice?.headless)options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.cloudHeadless);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.getStatus);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.beginSignIn);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.admitSupabaseSession);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.signOut);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.getDiagnosticsConsent);
    options.ipcMain.removeHandler(ACCOUNT_SESSION_NATIVE_CHANNELS.setDiagnosticsConsent);
  };
};
