/** First-party app control: no native mouse, keyboard, arbitrary IPC or config keys. */
import { app } from 'electron';
import { inAppPermissionPending, requestInAppPermission } from './appPermissionPrompt';
import { z } from 'zod';
import { getCloseToTrayEnabled } from '@process/utils/tray';
import {
    SETTINGS_TABS,
  APP_CONTROL_SETTINGS,
  applyAppControlSettings,
  getAppControlSetting,
  getAppControlSettingsCatalog,
  readAppControlSetting,
  resetAppControlSetting,
  resolveAppControlSettingId,
  validateAppControlSettings,
  writeCloseToTraySetting,
} from './tomnyAppControlSettings';
const getApplicationMainWindow = async () => (await import('@process/bridge/applicationBridge')).getApplicationMainWindow();
import { requestAppRestart } from '@process/startup/appTermination';
import { getAppSettingsConsentStore } from '@process/omni-gateway/auth/omniGatewaySecurityStore';
import { ipcBridge } from '@/common';
import { randomUUID } from 'node:crypto';
import type { AccountSessionService } from '@process/services/security/accountSession/accountSessionService';
import { SETTINGS_MANUAL_ACTIONS, findSettingsManualAction, settingsGuideRoute, settingsGuideFallback, settingsRoute, tabGuideTarget, type AppGuide, type GuideReport, type GuideReportState, type GuideValidation } from '@/common/config/settingsGuideRegistry';
export type { AppGuide } from '@/common/config/settingsGuideRegistry';
import { ENTITY_OPERATIONS, appControlEntityRequestSchema, entityNeedsConfirmation, entityConfirmationText, runAppControlEntity } from './tomnyAppControlEntities';

const settingIdSchema = z.string().trim().min(1).max(160);
const legacySettingKeySchema = z.enum(['closeToTray', 'autoPreviewOfficeFiles']);
const definedValueSchema = z.unknown().refine((value) => value !== undefined);

export const appControlSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }).strict(),
  z.object({ action: z.literal('settings_permission_request') }).strict(),
  z.object({ action: z.literal('auth_status') }).strict(),
  z.object({ action: z.literal('settings_catalog'), tab: z.enum(SETTINGS_TABS).optional(), query: z.string().trim().max(120).optional() }).strict(),
  z.object({
    action: z.literal('settings_get'),
    id: settingIdSchema.optional(),
    ids: z.array(settingIdSchema).min(1).max(32).optional(),
    key: legacySettingKeySchema.optional(),
    }).strict(),
  z.object({
    action: z.literal('settings_set'),
    id: settingIdSchema.optional(),
    key: legacySettingKeySchema.optional(),
        value: definedValueSchema,
  }).strict(),
  z.object({
    action: z.literal('settings_batch_set'),
    entries: z.array(z.object({ id: settingIdSchema, value: definedValueSchema }).strict()).min(1).max(32),
  }).strict(),
  z.object({ action: z.literal('settings_reset'), id: settingIdSchema }).strict(),
  z.object({ action: z.literal('hide_to_tray') }).strict(),
  z.object({ action: z.literal('show') }).strict(),
  z.object({ action: z.literal('quit') }).strict(),
    z.object({ action: z.literal('guide_start'), flow: z.enum(['close_to_tray', 'sign_out', 'sign_in']).optional(), targetId:settingIdSchema.optional() }).strict(),
  z.object({ action:z.literal('settings_navigate'), tabId:z.enum(SETTINGS_TABS), childId:settingIdSchema.optional() }).strict(),
  z.object({ action:z.literal('guide_validate'), tabId:z.enum(SETTINGS_TABS) }).strict(),
  z.object({ action:z.literal('settings_actions_catalog') }).strict(),
  z.object({ action:z.literal('settings_action'), actionId:settingIdSchema }).strict(),
  z.object({ action:z.literal('settings_action_status'), actionId:settingIdSchema }).strict(),
    z.object({ action:z.literal('audit_log_get_masked') }).strict(),
  z.object({ action:z.literal('settings_entity_catalog') }).strict(),
  z.object({ action:z.literal('settings_entity'), request:appControlEntityRequestSchema }).strict(),
  z.object({ action: z.literal('guide_status') }).strict(),
  z.object({ action: z.literal('guide_cancel') }).strict(),
  z.object({ action: z.literal('direct_start'), purpose: z.string().trim().min(1).max(80) }).strict(),
]);
export type AppControlInput = z.infer<typeof appControlSchema>;
export type AppControlAccess = {clientId?:string;active:()=>boolean;signal?:AbortSignal;appAllowed?:()=>boolean};
let guide: {value:AppGuide; owner:string; state:'requested'|'cancelled'; rendererReported?:GuideReportState; validation?:GuideValidation; completion?:'auth_signed_out'|'auth_signed_in'; unsubscribe?:()=>void}|undefined;

const knownGuideTargets = () => [
  ...SETTINGS_TABS.map(tab=>({id:tabGuideTarget(tab)!,route:settingsRoute(tab),fallbackTarget:tabGuideTarget(tab)!})),
  ...APP_CONTROL_SETTINGS.map(d=>({id:d.guideTarget,route:settingsGuideRoute(d.guideTarget,d.tab),fallbackTarget:settingsGuideFallback(d.guideTarget,d.tab)})),
  ...SETTINGS_MANUAL_ACTIONS.map(d=>({id:d.targetId,route:d.route,fallbackTarget:tabGuideTarget(d.tab)!})),
];
const resolveGuideTarget = (id:string) => {
  const descriptor = APP_CONTROL_SETTINGS.find(d=>d.id===id);
  const target = knownGuideTargets().find(d=>d.id===(descriptor?.guideTarget??id));
  if(!target)throw new Error('APP_CONTROL_GUIDE_UNKNOWN_TARGET');
  return target;
};
const safeManualStatus = async (actionId:string) => {
  if(!findSettingsManualAction(actionId))throw new Error('APP_CONTROL_UNKNOWN_ACTION');
  const map:Record<string,string>={'webui.start':'webui.status','webui.stop':'webui.status'};
  const id=map[actionId];
  if(id) {
    const value=await readAppControlSetting(id);
    return {actionId,available:true,status:value,executionVerified:false};
  }
  return {actionId,available:false,executionVerified:false,reason:'Manual action status must be checked in the app; no completion is inferred from guide receipts.'};
};
let accountAuthority:AccountSessionService|undefined;
let accountUnsubscribe:(()=>void)|undefined;
let lastAccountEvent:{reason:string;phase:string;observedAt:string}|undefined;
let lastSignIn:string|undefined;
let lastSignOut:string|undefined;
export const bindAppControlAccountAuthority=(service:AccountSessionService)=>{
  accountUnsubscribe?.();accountAuthority=service;
  accountUnsubscribe=service.subscribe?.(event=>{
    lastAccountEvent={reason:event.reason,phase:event.snapshot.phase,observedAt:new Date().toISOString()};
    if(event.reason==='recorded'&&event.snapshot.phase==='authenticated')lastSignIn=lastAccountEvent.observedAt;
    if(event.reason==='signed_out')lastSignOut=lastAccountEvent.observedAt;
    const activeGuide=getAppGuide();
    if(guide&&activeGuide&&((activeGuide.flow==='sign_out'&&event.reason==='signed_out')||(activeGuide.flow==='sign_in'&&event.reason==='recorded'&&event.snapshot.phase==='authenticated'))){
      guide.completion=activeGuide.flow==='sign_out'?'auth_signed_out':'auth_signed_in';guide.unsubscribe?.();ipcBridge.systemSettings.appGuideChanged.emit(null);
    }
  });
};
const accountStatus=()=>{
  const snapshot=accountAuthority?.snapshot();
  if(!snapshot)return {available:false};
  const deadline=accountAuthority?.onlineExecutionDeadline?.();
  return {available:true,phase:snapshot.phase,verifiedAt:snapshot.verifiedAt??null,onlineVerified:!!deadline&&Date.parse(deadline)>Date.now(),lastEvent:lastAccountEvent??null,lastSignIn:lastSignIn??null,lastSignOut:lastSignOut??null};
};
let pendingApproval = false;
export const appApprovalPending=()=>pendingApproval||inAppPermissionPending();
type ApprovalReceipt = {kind:'settings'|'sensitive';state:'opening'|'awaiting_user'|'approved'|'denied'|'cancelled'|'presentation_failed';requestedAt:string;parentVisible?:boolean;parentMinimized?:boolean;parentFocused?:boolean;expiresAt?:string};
let approvalReceipt:{clientId?:string;receipt:ApprovalReceipt}|undefined;
let tail:Promise<unknown>=Promise.resolve();

export const writeCloseToTray = async (enabled: boolean) => writeCloseToTraySetting(enabled);

const liveWindow=async()=>{
  const w=await getApplicationMainWindow();
  if(!w||w.isDestroyed())throw new Error('APP_CONTROL_WINDOW_UNAVAILABLE');
  return w;
};
const check=(access:AppControlAccess|undefined)=>{
  if(!access?.active())throw new Error('APP_CONTROL_DENIED');
};
const authorize=async(access:AppControlAccess,kind:'settings'|'sensitive',description:string)=>{
  check(access);
  const id=access.clientId;
  const store=getAppSettingsConsentStore();
  if(kind==='settings'&&id&&store.has(id))return;
  const revision=store.revision(),generation=id?store.generation(id):0;
  if(pendingApproval)throw new Error('APP_CONTROL_BUSY');
    pendingApproval=true;
  const receipt:ApprovalReceipt={kind,state:'opening',requestedAt:new Date().toISOString()};
  approvalReceipt={clientId:id,receipt};
  try{
    const options={type:'question' as const,title:'Tomny App Control',message:description,
      detail:kind==='settings'?'Only ordinary allowlisted app settings and window visibility. No account, billing, data deletion or security settings. Disable Desktop permission or revoke the OAuth client to revoke.':'This specific action requires approval every time.',
      buttons:kind==='settings'&&id?['Allow once','Always allow this client','Deny']:['Allow once','Deny'],
      defaultId:kind==='settings'&&id?2:1,cancelId:kind==='settings'&&id?2:1,noLink:true};
            const parent=await liveWindow();
    if(parent.isMinimized())parent.restore();
    if(!parent.isVisible())parent.show();
    parent.focus();
    parent.flashFrame?.(true);
    receipt.parentVisible=parent.isVisible();
    receipt.parentMinimized=parent.isMinimized();
    receipt.parentFocused=parent.isFocused?.()??false;
    if(!receipt.parentVisible||receipt.parentMinimized){
      receipt.state='presentation_failed';
      parent.flashFrame?.(false);
      throw new Error('APP_CONTROL_APPROVAL_PRESENTATION_FAILED');
    }
    // Keep the in-app request tied to its lifetime; never turn a late click into a grant.
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    access.signal?.addEventListener('abort',cancel,{once:true});
    if(access.signal?.aborted)cancel();
        const timeoutMs=45000;
    const timer=setTimeout(cancel,timeoutMs);
    let onAbort:()=>void=()=>{};
    try {
      const aborted=new Promise<never>((_,reject)=>{
        onAbort=()=>reject(new Error('APP_CONTROL_APPROVAL_CANCELLED_OR_TIMEOUT'));
        if(controller.signal.aborted)onAbort();
        else controller.signal.addEventListener('abort',onAbort,{once:true});
      });
            const responsePromise=requestInAppPermission({...options,signal:controller.signal},parent);
      receipt.state='awaiting_user';
      receipt.expiresAt=new Date(Date.now()+timeoutMs).toISOString();
      console.info('[TomnyAppControl] Approval modal requested with visible parent; awaiting user.');
      const response=await Promise.race([responsePromise,aborted]);
      if(controller.signal.aborted)throw new Error('APP_CONTROL_APPROVAL_CANCELLED_OR_TIMEOUT');
      check(access);
    if(store.revision()!==revision||(id&&store.generation(id)!==generation))throw new Error('APP_CONTROL_DENIED');
          if(kind==='settings'&&id&&response.response===1){store.grant(id);receipt.state='approved';return;}
      if(response.response!==0){receipt.state='denied';throw new Error('APP_CONTROL_DENIED');}
      receipt.state='approved';
    } finally { clearTimeout(timer);access.signal?.removeEventListener('abort',cancel);controller.signal.removeEventListener('abort',onAbort);controller.abort(); if(!parent.isDestroyed())parent.flashFrame?.(false); }
  }catch(error){
    if(receipt.state==='awaiting_user')receipt.state='cancelled';
    else if(receipt.state==='opening')receipt.state='presentation_failed';
    console.info('[TomnyAppControl] Approval outcome: '+receipt.state);
    throw error;
  }finally{pendingApproval=false;}
};
// Explicit local consent only. No settings mutation is queued or executed after
// the requesting MCP call returns. A later call must authenticate again.
const requestSettingsPermission=async(access:AppControlAccess)=>{
  check(access);
  const id=access.clientId;
  const allowed=access.appAllowed;
  if(!id||!allowed?.())throw new Error('APP_CONTROL_DENIED');
  const store=getAppSettingsConsentStore();
  if(store.has(id))return {state:'approved',settingsPermission:true};
  if(pendingApproval)throw new Error('APP_CONTROL_BUSY');
  pendingApproval=true;
  const receipt:ApprovalReceipt={kind:'settings',state:'opening',requestedAt:new Date().toISOString()};
  approvalReceipt={clientId:id,receipt};
  const revision=store.revision(),generation=store.generation(id);
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const unsubscribe=store.subscribe(id,cancel);
  let timer:ReturnType<typeof setTimeout>|undefined;
  let parent:Awaited<ReturnType<typeof liveWindow>>|undefined;
  const finish=()=>{
    if(timer)clearTimeout(timer);
    unsubscribe();
    controller.abort();
    if(parent&&!parent.isDestroyed())parent.flashFrame?.(false);
    pendingApproval=false;
    console.info('[TomnyAppControl] Settings consent outcome: '+receipt.state);
  };
  try{
    parent=await liveWindow();
    if(parent.isMinimized())parent.restore();
    if(!parent.isVisible())parent.show();
    parent.focus();parent.flashFrame?.(true);
    receipt.parentVisible=parent.isVisible();
    receipt.parentMinimized=parent.isMinimized();
    receipt.parentFocused=parent.isFocused?.()??false;
    if(!receipt.parentVisible||receipt.parentMinimized)throw new Error('APP_CONTROL_APPROVAL_PRESENTATION_FAILED');
    check(access);
    if(!allowed()||controller.signal.aborted)throw new Error('APP_CONTROL_DENIED');
    const timeoutMs=120000;
    receipt.expiresAt=new Date(Date.now()+timeoutMs).toISOString();
    timer=setTimeout(()=>{receipt.state='cancelled';cancel();},timeoutMs);
    const response=requestInAppPermission({
      title:'Tomny App Control',
      message:'Allow this authenticated client to change ordinary Tomny settings?',
      detail:'Always Allow saves permission for this client only. No setting is changed by this request. It does not allow account, billing, security, deletion or full Desktop control. Revoke in Settings. This request expires in two minutes.',
      buttons:['Always allow this client','Deny'],cancelId:1,signal:controller.signal
    },parent);
    receipt.state='awaiting_user';
    console.info('[TomnyAppControl] Settings permission prompt requested; awaiting local user.');
    void response.then(result=>{
      if(controller.signal.aborted||!allowed()||store.revision()!==revision||store.generation(id)!==generation){receipt.state='cancelled';return;}
      if(result.response!==0){receipt.state='denied';return;}
      store.grant(id);receipt.state='approved';
    }).catch(()=>{receipt.state='cancelled';}).finally(finish);
    return {state:'awaiting_user',settingsPermission:false,approval:{...receipt}};
  }catch(error){receipt.state='presentation_failed';finish();throw error;}
};
const ownerKey=(a:AppControlAccess,session:string)=>a.clientId??session;
export const getAppGuide = ():AppGuide|null => guide&&guide.state==='requested'&&guide.value.expiresAt>Date.now()&&!guide.completion&&!['completed','skipped','validated'].includes(guide.rendererReported??'')?guide.value:null;
// Renderer reports are presentation receipts only, not authorization or authentication evidence.
export const reportAppGuide = (payload:GuideReport)=>{
  if(!guide||!getAppGuide()||payload?.id!==guide.value.id||!['displayed','paused','manual','skipped','completed','target_missing','validated'].includes(payload.state))return;
  if(payload.state==='validated'){
    if(guide.value.flow!=='settings_validate'||!payload.validation||typeof payload.validation.routeMatches!=='boolean'||!Array.isArray(payload.validation.targets))return;
    const expected=guide.value.targetIds??[];
    const submitted=payload.validation.targets;
    if(submitted.length!==expected.length||expected.some((e,i)=>submitted[i]?.targetId!==e.targetId||!Number.isInteger(submitted[i].count)||submitted[i].count<0||submitted[i].count>1000||!Number.isInteger(submitted[i].fallbackCount)||submitted[i].fallbackCount<0||submitted[i].fallbackCount>1000))return;
    guide.validation={routeMatches:payload.validation.routeMatches,targets:submitted.map(({targetId,count,fallbackCount})=>({targetId,count,fallbackCount}))};
  }
  guide.rendererReported=payload.state;
  if(['completed','skipped','validated'].includes(payload.state)){guide.unsubscribe?.();guide.unsubscribe=undefined;}
};

export const runTomnyAppControl = (input:AppControlInput,access:AppControlAccess|undefined,session:string,directStart:(purpose:string)=>Promise<unknown>)=>{
    const execute=async()=>{
    check(access);
    const a=access!;
    const owner=ownerKey(a,session);
    if(input.action==='status'){
      const w=await getApplicationMainWindow();
      return {pid:process.pid,packaged:app.isPackaged,visible:!!w&&!w.isDestroyed()&&w.isVisible(),minimized:!!w&&!w.isDestroyed()&&w.isMinimized(),closeToTray:getCloseToTrayEnabled(),settingsPermission:!!a.clientId&&getAppSettingsConsentStore().has(a.clientId),approval: a.clientId&&approvalReceipt?.clientId===a.clientId?approvalReceipt.receipt:null};
    }
        if(input.action==='settings_permission_request')return requestSettingsPermission(a);
        if(input.action==='auth_status')return accountStatus();
        if(input.action==='settings_catalog')return getAppControlSettingsCatalog(input.tab, input.query);
        if(input.action==='settings_actions_catalog')return {count:SETTINGS_MANUAL_ACTIONS.length,items:SETTINGS_MANUAL_ACTIONS};
    if(input.action==='settings_entity_catalog')return {count:ENTITY_OPERATIONS.length,items:ENTITY_OPERATIONS};
    if(input.action==='settings_entity'){
      if(entityNeedsConfirmation(input.request))await authorize(a,'sensitive','Allow this exact service operation? '+entityConfirmationText(input.request));
      check(a);
      return runAppControlEntity(input.request,a.active);
    }
    if(input.action==='settings_action_status')return safeManualStatus(input.actionId);
    if(input.action==='audit_log_get_masked'){
      const {readSemanticEgressSummary}=await import('@process/services/security/readSemanticEgressSummary');
      const path=await import('node:path');
      return readSemanticEgressSummary(path.join(app.getPath('userData'),'tomny-security','semantic-egress-audit.jsonl'));
    }
        if(input.action==='settings_get'){
      if(Number(!!input.id)+Number(!!input.ids)+Number(!!input.key)!==1)throw new Error('APP_CONTROL_SETTINGS_ID_REQUIRED');
      if(input.key){
        const id=resolveAppControlSettingId(undefined,input.key);
        const result=await readAppControlSetting(id);
        return {key:input.key,value:result.value,persisted:result.persisted};
      }
      if(input.id)return readAppControlSetting(input.id);
      const items=await Promise.all(input.ids!.map(id=>readAppControlSetting(id)));
      return {count:items.length,items};
    }
        if(input.action==='settings_set'){
      if(Number(!!input.id)+Number(!!input.key)!==1)throw new Error('APP_CONTROL_SETTINGS_ID_REQUIRED');
      const id=resolveAppControlSettingId(input.id,input.key);
      const descriptor=getAppControlSetting(id);
      if(descriptor.sensitivity==='inapp_manual')throw new Error('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
      if(descriptor.readOnly||(!descriptor.adapter.write&&!descriptor.standalone))throw new Error('APP_CONTROL_SETTINGS_READ_ONLY');
      const validated=validateAppControlSettings([{id,value:input.value}]);
      await authorize(a,descriptor.sensitivity==='confirm'?'sensitive':'settings',
                'Allow this client to change the Tomny setting '+descriptor.labelKey+(descriptor.standalone && descriptor.readPublic ? ' to '+JSON.stringify(validated[0].value) : '')+'?');
      check(a);
      if(id==='system.closeToTray'&&input.value===false){
        const w=await getApplicationMainWindow();
        if(w&&!w.isDestroyed()&&!w.isVisible())throw new Error('APP_CONTROL_SHOW_BEFORE_DISABLING_TRAY');
      }
      const [result]=await applyAppControlSettings([{id,value:validated[0].value}]);
      return input.key?{key:input.key,value:result.after}:{...result};
    }
    if(input.action==='settings_batch_set'){
            const entries = input.entries.map(entry => {
        if (!entry.id || entry.value === undefined) throw new Error('APP_CONTROL_SETTINGS_VALIDATION_FAILED');
        return { id: entry.id, value: entry.value };
      });
            const validated=validateAppControlSettings(entries);
      if(validated.some(({descriptor})=>!!descriptor.standalone))throw new Error('APP_CONTROL_SETTINGS_BATCH_UNSUPPORTED');
      const requiresConfirmation=validated.some(({descriptor})=>descriptor.sensitivity==='confirm');
      const summary=validated.map(({descriptor})=>descriptor.labelKey).join(', ');
      await authorize(a,requiresConfirmation?'sensitive':'settings',
        'Allow this client to change these Tomny settings: '+summary+'?');
            check(a);
      if (entries.some(entry => entry.id === 'system.closeToTray' && entry.value === false)) {
        const w=await getApplicationMainWindow();
        if(w&&!w.isDestroyed()&&!w.isVisible())throw new Error('APP_CONTROL_SHOW_BEFORE_DISABLING_TRAY');
      }
      const results=await applyAppControlSettings(entries);
      return {count:results.length,verified:results.every(item=>item.verified===true),items:results};
    }
    if(input.action==='settings_reset'){
      const descriptor=getAppControlSetting(input.id);
      if(descriptor.sensitivity==='inapp_manual')throw new Error('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
      if(descriptor.standalone)throw new Error('APP_CONTROL_SETTINGS_RESET_UNSUPPORTED');
      if(descriptor.readOnly||!descriptor.adapter.reset)throw new Error('APP_CONTROL_SETTINGS_READ_ONLY');
      await authorize(a,descriptor.sensitivity==='confirm'?'sensitive':'settings',
        'Allow this client to reset the Tomny setting '+descriptor.labelKey+'?');
      check(a);
      if(input.id==='system.closeToTray'){
        const w=await getApplicationMainWindow();
        if(w&&!w.isDestroyed()&&!w.isVisible())throw new Error('APP_CONTROL_SHOW_BEFORE_DISABLING_TRAY');
      }
      return resetAppControlSetting(input.id);
    }
    if(input.action==='guide_status'){
      if(!guide||guide.owner!==owner)return {state:'none'};
            const v=guide.value;
      const state=guide.state==='cancelled'?'cancelled':guide.completion??(guide.rendererReported==='validated'?'validated':guide.rendererReported==='skipped'?'skipped':guide.rendererReported==='completed'?(v.flow==='close_to_tray'&&getCloseToTrayEnabled()?'setting_enabled':v.flow.startsWith('settings_')?'guide_completed':'requested'):v.expiresAt<=Date.now()?'expired':'requested');
      return {id:v.id,flow:v.flow,state,rendererReported:guide.rendererReported??null,closeToTray:getCloseToTrayEnabled(),...(v.flow==='sign_in'||v.flow==='sign_out'?{auth:accountStatus()}:{}),...(v.route?{route:v.route,targetId:v.targetId??null}:{}),...(guide.validation?{validation:guide.validation}:{}),...(v.actionId?{actionId:v.actionId,executionVerified:false}: {})};
    }
    if(input.action==='guide_cancel'){
      if(guide?.owner===owner){guide.state='cancelled';guide.unsubscribe?.();ipcBridge.systemSettings.appGuideChanged.emit(null);}
      return {cancelled:true};
    }
        if(input.action==='guide_start'||input.action==='settings_navigate'||input.action==='guide_validate'||input.action==='settings_action'){
      if(getAppGuide())throw new Error('APP_CONTROL_GUIDE_BUSY');
      let details:Omit<AppGuide,'id'|'expiresAt'>;
      if(input.action==='settings_action'){
        const action=findSettingsManualAction(input.actionId);
        if(!action)throw new Error('APP_CONTROL_UNKNOWN_ACTION');
        await authorize(a,'sensitive','Open this manual workflow in Tomny? '+action.description);
        details={flow:'settings_action',route:action.route,targetId:action.targetId,fallbackTarget:tabGuideTarget(action.tab),instruction:action.description,actionId:action.id};
      }else if(input.action==='guide_validate'){
        const route=settingsRoute(input.tabId);
        const targets=knownGuideTargets().filter(t=>t.route===route);
        const targetIds=[...new Map(targets.map(t=>[t.id,{targetId:t.id,fallbackTarget:t.fallbackTarget}])).values()];
        details={flow:'settings_validate',route,targetIds};
      }else if(input.action==='settings_navigate'||input.targetId){
        if(input.action==='guide_start'&&input.flow)throw new Error('APP_CONTROL_INVALID_INPUT');
        const id=input.action==='settings_navigate'?(input.childId?(input.childId.includes('.')?input.childId:'settings.'+input.tabId+'.'+input.childId):tabGuideTarget(input.tabId)!):input.targetId!;
        const target=resolveGuideTarget(id);
        if(input.action==='settings_navigate'&&target.route!==settingsRoute(input.tabId)&&!target.id.startsWith('settings.'+input.tabId+'.'))throw new Error('APP_CONTROL_GUIDE_TAB_MISMATCH');
        details={flow:'settings_target',route:target.route,targetId:target.id,fallbackTarget:target.fallbackTarget};
      }else{
        if(!input.flow)throw new Error('APP_CONTROL_INVALID_INPUT');
        if(input.flow==='sign_out')await authorize(a,'sensitive','Start a guide for signing out of Tomny?');
        details={flow:input.flow};
      }
      check(a);
      const w=await liveWindow();
      const value:AppGuide={id:randomUUID(),...details,expiresAt:Date.now()+5*60_000};
      guide?.unsubscribe?.();
      guide={value,owner,state:'requested'};
      if(a.clientId)guide.unsubscribe=getAppSettingsConsentStore().subscribe(a.clientId,()=>{if(guide?.value.id===value.id){guide.state='cancelled';ipcBridge.systemSettings.appGuideChanged.emit(null);}});
      if(w.isMinimized())w.restore();w.show();w.focus();
      ipcBridge.systemSettings.appGuideChanged.emit(value);
            return {id:value.id,flow:value.flow,state:'requested',expiresAt:value.expiresAt,...(value.route?{route:value.route,targetId:value.targetId??null}:{}),...(value.actionId?{actionId:value.actionId,executionVerified:false}:{})};
    }
    if(input.action==='quit'){
      // Ordinary authorized app-control may restart Tomny; never mark the supervisor stopped.
      const allowed=()=>!!a.clientId&&a.active()&&(a.appAllowed?.()===true||getAppSettingsConsentStore().has(a.clientId));
      if(!allowed())throw new Error('APP_CONTROL_DENIED');
      const timer=setTimeout(()=>{if(allowed())requestAppRestart();},500);
      timer.unref?.();
      return {quitScheduled:true,restartScheduled:true};
    }
    if(input.action==='direct_start'){
            // The desktop controller enforces the existing exact window/scope grant.
      if(!a.clientId||!(a.appAllowed?.()===true||getAppSettingsConsentStore().has(a.clientId)))throw new Error('APP_CONTROL_DENIED');
      check(a);return directStart(input.purpose);
    }
        await authorize(a,'settings','Allow this client to change ordinary Tomny preferences and window visibility?');
    check(a);
    const w=await liveWindow();
    if(input.action==='hide_to_tray'){
      if(!getCloseToTrayEnabled())throw new Error('APP_CONTROL_TRAY_DISABLED');
      w.hide();return {visible:w.isVisible()};
    }
    if(w.isMinimized())w.restore();w.show();w.focus();return {visible:w.isVisible()};
    };
  // Read-only snapshots do not acquire the mutation/approval queue.
    if(['status','auth_status','settings_catalog','settings_get','guide_status','settings_actions_catalog','settings_action_status','audit_log_get_masked','settings_entity_catalog'].includes(input.action))return execute();
  if(appApprovalPending())return Promise.reject(new Error('APP_CONTROL_BUSY'));
  const run=tail.then(execute);tail=run.catch(():undefined=>undefined);return run;
};
