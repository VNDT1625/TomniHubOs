/** Main-owned service settings. Standalone operations are explicitly non-transactional. */
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type { AppControlSettingDescriptor, SettingSnapshot, StandaloneSettingResult } from './tomnyAppControlSettings';
import type { ResourceState, ResourceBudget } from '@process/resource/leaseTypes';
import type { NotificationRules } from '@/common/types/platform/notificationHub';

const verifyEventually = async (read: () => Promise<unknown>, expected: unknown): Promise<unknown> => {
  for (let attempt = 0; attempt < 12; attempt++) {
    const actual = await read();
    if (isDeepStrictEqual(actual, expected)) return actual;
    if (attempt < 11) await delay(100);
  }
  throw new Error('APP_CONTROL_SETTINGS_WRITE_UNVERIFIED');
};

const serviceSetting = (options: {
  id: string; tab: 'resource'|'notification'; schema: z.ZodTypeAny;
  schemaJson: Record<string, unknown>; read: () => Promise<SettingSnapshot>;
  execute: (value: unknown) => Promise<StandaloneSettingResult>;
  sideEffect: string;
}): AppControlSettingDescriptor => ({
  ...options, labelKey: 'settings.' + options.id, guideTarget: 'settings.' + options.id,
  sensitivity: 'confirm', readPublic: true, adapter: { read: options.read },
  readback: options.read, standalone: options.execute,
});

const coordinator = async () => {
  const { getResourceCoordinator } = await import('@process/resource/resourceCoordinator');
  const service = getResourceCoordinator();
  if (service.getState().machine.totalMemMB <= 0) throw new Error('APP_CONTROL_RESOURCE_UNAVAILABLE');
  return service;
};
const readPersistedResource = async (): Promise<ResourceState | undefined> => {
  const { loadResourceState } = await import('@process/resource/resourceState');
  return loadResourceState();
};
const resourceField = <K extends 'mode'|'preset'|'budget'>(
  field: K, schema: z.ZodTypeAny, schemaJson: Record<string, unknown>,
  mutate: (service: Awaited<ReturnType<typeof coordinator>>, value: unknown) => void
): AppControlSettingDescriptor => {
  const read = async (): Promise<SettingSnapshot> => {
    const service = await coordinator();
    return { value: service.getState()[field], persisted: (await readPersistedResource())?.[field] ?? null };
  };
  return serviceSetting({
    id: 'resource.' + field, tab: 'resource', schema, schemaJson, read,
    sideEffect: 'Changes resource policy and can admit queued tasks; requires confirmation and cannot be included in a rollback batch.',
    execute: async (value) => {
      const service = await coordinator();
      const before = service.getState()[field];
      mutate(service, value);
            const project = (state: ResourceState) => ({mode:state.mode,preset:state.preset,budget:state.budget});
      const afterState = service.getState();
      const after = afterState[field];
      if (!isDeepStrictEqual(after, value)) throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
      const afterPolicy=project(afterState);
      await verifyEventually(async () => { const state=await readPersistedResource(); return state ? project(state) : null; }, afterPolicy);
      if (!isDeepStrictEqual(project(service.getState()), afterPolicy)) throw new Error('APP_CONTROL_SETTINGS_WRITE_UNVERIFIED');
      return { before, after, persisted:after, verified: true, rollbackSupported: false };
    }
  });
};

const modeSchema = z.enum(['detailed','suggest']);
const presetSchema = z.enum(['saver','balanced','performance']);
const concurrencySchema = z.object({
  agent:z.number().int().min(0), browser:z.number().int().min(0), emulator:z.number().int().min(0),
  windowsTest:z.number().int().min(0), patchBuild:z.number().int().min(0), ocr:z.number().int().min(0),
  transcription:z.number().int().min(0), docConvert:z.number().int().min(0),
  semanticIndex:z.number().int().min(0), workflowTool:z.number().int().min(0)
}).strict();
const budgetSchema = z.object({
  maxConcurrent: concurrencySchema,
  maxTotalMemoryMB:z.number().int().min(0).max(2**30),
  reserveForUserMB:z.number().int().min(0).max(2**30)
}).strict();
const budgetJson = {
  type:'object', additionalProperties:false, required:['maxConcurrent','maxTotalMemoryMB','reserveForUserMB'],
  properties:{
    maxConcurrent:{type:'object',additionalProperties:false,required:Object.keys(concurrencySchema.shape),
      properties:Object.fromEntries(Object.keys(concurrencySchema.shape).map(k=>[k,{type:'integer',minimum:0}]))},
    maxTotalMemoryMB:{type:'integer',minimum:0,maximum:2**30},reserveForUserMB:{type:'integer',minimum:0,maximum:2**30}
  }
};

const prioritySchema = z.object({ pid:z.number().int().positive(), level:z.enum(['high','aboveNormal','normal','belowNormal','low']) }).strict();
const getSystemService = async () => (await import('@process/system/systemInfoService')).getSystemInfoService();
const prioritySetting = serviceSetting({
  id:'resource.processPriority', tab:'resource', schema:prioritySchema,
  schemaJson:{type:'object',additionalProperties:false,required:['pid','level'],properties:{
    pid:{type:'integer',minimum:1},level:{type:'string',enum:['high','aboveNormal','normal','belowNormal','low']}
  }},
  sideEffect:'Changes scheduling priority for a currently running Tomny-owned process only; requires local confirmation; not batchable.',
  read:async()=>{
    const snapshot=(await getSystemService()).getSnapshot();
    if(!snapshot)throw new Error('APP_CONTROL_SYSTEM_METRICS_UNAVAILABLE');
    const {levelFromNice}=await import('@process/system/processPriorityManager');
    return {value:snapshot.live.processes.map(p=>({pid:p.pid,type:p.type,level:p.priority===null?null:levelFromNice(p.priority)})),persisted:null};
  },
  execute:async(value)=>{
    const request=prioritySchema.parse(value);
    const service=await getSystemService();
    const snapshot=service.getSnapshot();
    const metric=snapshot?.live.processes.find(p=>p.pid===request.pid);
    const {app}=await import('electron');
    if(!snapshot||Date.now()-snapshot.live.sampledAt>30_000||!metric||!app.getAppMetrics().some(p=>p.pid===request.pid))
      throw new Error('APP_CONTROL_PROCESS_NOT_CURRENT');
    const os=await import('node:os');
    const {PRIORITY_NICE,levelFromNice,processIdentity,PRIORITY_STORE_FILE}=await import('@process/system/processPriorityManager');
    const identity=processIdentity(metric);
    const before={pid:request.pid,level:levelFromNice(os.getPriority(request.pid))};
    const result=service.setProcessPriority(request.pid,request.level);
    if(!result.ok)throw new Error('APP_CONTROL_PROCESS_PRIORITY_FAILED');
    if(!app.getAppMetrics().some(p=>p.pid===request.pid)||os.getPriority(request.pid)!==PRIORITY_NICE[request.level])
      throw new Error('APP_CONTROL_SETTINGS_WRITE_UNVERIFIED');
    const fs=await import('node:fs/promises');
    const path=await import('node:path');
    const persisted=await verifyEventually(async()=>{
      try {
        const choices:unknown=JSON.parse(await fs.readFile(path.join(app.getPath('userData'),PRIORITY_STORE_FILE),'utf8'));
        return typeof choices==='object'&&choices!==null&&Object.hasOwn(choices,identity)
          ? (choices as Record<string,unknown>)[identity] : null;
      } catch { return null; }
    },request.level);
    return {before,after:request,persisted:{pid:request.pid,level:persisted},verified:true,rollbackSupported:false};
  }
});

// Keep personal sender filters and external model escalation intact. These need dedicated, reviewed UI flows.
const clock=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const rulesSchema=z.object({
  useLaya:z.boolean(),interruptLevel:z.enum(['P0','P1']),learnFromFeedback:z.boolean(),
  packageApps:z.boolean(),retentionDays:z.number().int().min(1).max(365),
  systemAlertsForP0:z.boolean(),sound:z.boolean(),bringToFrontOnInput:z.boolean(),ramAlert:z.boolean(),
  quietHours:z.object({enabled:z.boolean(),start:clock,end:clock}).strict()
}).strict();
const projectRules=(rules:NotificationRules)=>({
  useLaya:rules.useLaya,interruptLevel:rules.interruptLevel,learnFromFeedback:rules.learnFromFeedback,
  packageApps:rules.packageApps,retentionDays:rules.retentionDays,systemAlertsForP0:rules.systemAlertsForP0,
  sound:rules.sound,bringToFrontOnInput:rules.bringToFrontOnInput,ramAlert:rules.ramAlert,quietHours:rules.quietHours
});
const hubService=async()=>{
  const {getNotificationHub}=await import('@process/system/hubActivity/notifications/notificationHubBridge');
  const hub=getNotificationHub();
  if(!hub)throw new Error('APP_CONTROL_NOTIFICATION_HUB_UNAVAILABLE');
  return hub;
};
const persistedRules=async()=>{
  try {
    const {app}=await import('electron');
    const fs=await import('node:fs/promises');
    const path=await import('node:path');
    const document=JSON.parse(await fs.readFile(path.join(app.getPath('userData'),'notification-hub','notification-hub.json'),'utf8'));
    return rulesSchema.parse(projectRules(document.settings.rules as NotificationRules));
  } catch { return null; }
};
const notificationSetting=serviceSetting({
  id:'notification.rules',tab:'notification',schema:rulesSchema,
  schemaJson:{type:'object',additionalProperties:false,required:Object.keys(rulesSchema.shape),properties:{
    useLaya:{type:'boolean'},interruptLevel:{type:'string',enum:['P0','P1']},learnFromFeedback:{type:'boolean'},
    packageApps:{type:'boolean'},retentionDays:{type:'integer',minimum:1,maximum:365},
    systemAlertsForP0:{type:'boolean'},sound:{type:'boolean'},bringToFrontOnInput:{type:'boolean'},ramAlert:{type:'boolean'},
    quietHours:{type:'object',additionalProperties:false,required:['enabled','start','end'],
      properties:{enabled:{type:'boolean'},start:{type:'string',pattern:'^(?:[01]\\d|2[0-3]):[0-5]\\d$'},end:{type:'string',pattern:'^(?:[01]\\d|2[0-3]):[0-5]\\d$'}}}
  }},
  sideEffect:'Updates local notification rules using the existing saveRules service. Reducing retention, personal sender filters and model escalation are in-app only; not batchable.',
  read:async()=>({value:projectRules((await hubService()).snapshot().settings.rules),persisted:await persistedRules()}),
  execute:async(value)=>{
    const next=rulesSchema.parse(value);
    const hub=await hubService();
    const current=hub.snapshot().settings.rules;
    const before=projectRules(current);
    if(next.retentionDays<before.retentionDays)throw new Error('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
    hub.saveRules({...current,...next});
    const after=projectRules(hub.snapshot().settings.rules);
    if(!isDeepStrictEqual(after,next))throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
    const persisted=await verifyEventually(persistedRules,after);
    if(!isDeepStrictEqual(projectRules(hub.snapshot().settings.rules),after))throw new Error('APP_CONTROL_SETTINGS_WRITE_UNVERIFIED');
    return {before,after,persisted,verified:true,rollbackSupported:false};
  }
});

export const SERVICE_SETTINGS: AppControlSettingDescriptor[] = [
  resourceField('mode',modeSchema,{type:'string',enum:['detailed','suggest']},(service,value)=>service.setMode(modeSchema.parse(value))),
  resourceField('preset',presetSchema,{type:'string',enum:['saver','balanced','performance']},(service,value)=>service.applyPreset(presetSchema.parse(value))),
  resourceField('budget',budgetSchema,budgetJson,(service,value)=>{
    const budget:ResourceBudget=budgetSchema.parse(value);
    const {machine,active}=service.getState();
    const reserve=Math.min(1024,Math.floor(machine.totalMemMB/4));
    if(budget.reserveForUserMB<reserve||budget.maxTotalMemoryMB+budget.reserveForUserMB>machine.totalMemMB||
       Object.values(budget.maxConcurrent).some(n=>n>Math.max(1,Math.floor(machine.cpuCores)))||
       active.reduce((sum,lease)=>sum+lease.estCostMB,0)>budget.maxTotalMemoryMB)
      throw new Error('APP_CONTROL_RESOURCE_BUDGET_UNSAFE');
    service.setBudget(budget);
  }),
  prioritySetting,
  notificationSetting,
];
