import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import type { HarnessDraft,HarnessProfile } from '@/common/types/harness';
import type { HarnessPackageCatalog } from '@/common/types/harnessPackage';
import type { PersonalContext } from '@process/agentRuntime/contextTypes';

const id=z.string().min(1).max(160);
const revision=z.number().int().positive();
const name=z.string().trim().min(1).max(120);
const entityActionSchema=z.discriminatedUnion('op',[
  z.object({op:z.literal('harness.list')}).strict(),
  z.object({op:z.literal('harness.get'),id}).strict(),
  z.object({op:z.literal('harness.catalog')}).strict(),
  z.object({op:z.literal('harness.create'),name,sourceId:id.optional()}).strict(),
  z.object({op:z.literal('harness.rename'),id,revision,name}).strict(),
  z.object({op:z.literal('harness.archive'),id,revision}).strict(),
  z.object({op:z.literal('personal.get')}).strict(),
  z.object({op:z.literal('personal.learning'),paused:z.boolean()}).strict(),
  z.object({op:z.literal('personal.secretsStatus')}).strict(),
  z.object({op:z.literal('mcp.list')}).strict(),
  z.object({op:z.literal('mcp.get'),id}).strict(),
    z.object({op:z.literal('mcp.disable'),id}).strict(),
  z.object({op:z.literal('provider.list')}).strict(),
  z.object({op:z.literal('provider.get'),id}).strict(),
  z.object({op:z.literal('provider.rename'),id,name}).strict(),
  z.object({op:z.literal('agent.list')}).strict(),
  z.object({op:z.literal('agent.get'),id}).strict(),
  z.object({op:z.literal('assistant.list')}).strict(),
  z.object({op:z.literal('assistant.get'),id}).strict(),
  z.object({op:z.literal('assistant.create'),name:z.string().trim().min(1).max(80)}).strict(),
  z.object({op:z.literal('assistant.rename'),id,name:z.string().trim().min(1).max(80)}).strict(),
  z.object({op:z.literal('assistant.disable'),id}).strict(),
  z.object({op:z.literal('router9.status')}).strict(),
  z.object({op:z.literal('router9.autoStart'),enabled:z.boolean()}).strict(),
]);
export const appControlEntityRequestSchema=entityActionSchema;
export type EntityRequest=z.infer<typeof entityActionSchema>;
type HarnessBackend={
  account:()=>string|undefined;
  requireAccount:()=>void;
  list:()=>HarnessProfile[];
  get:(id:string)=>HarnessProfile|undefined;
  catalog:()=>Promise<HarnessPackageCatalog>;
  defaultDraft:(name:string)=>HarnessDraft;
  create:(draft:HarnessDraft)=>Promise<HarnessProfile>;
  update:(id:string,revision:number,draft:HarnessDraft)=>Promise<HarnessProfile>;
  archive:(id:string,revision:number)=>void;
};
type PersonalBackend={
  account:()=>string|undefined;
  requireAccount:()=>void;
  get:()=>Promise<PersonalContext>;
  setPaused:(paused:boolean)=>Promise<unknown>;
};
type McpRecord={id:string;name:string;enabled?:boolean;builtin?:boolean};
type McpBackend={
  list:()=>Promise<McpRecord[]>;
  disable:(id:string)=>Promise<void>;
};
let harness:HarnessBackend|undefined,personal:PersonalBackend|undefined,mcp:McpBackend|undefined;
export const bindAppControlHarness=(backend:HarnessBackend)=>{harness=backend;};
export const bindAppControlPersonal=(backend:PersonalBackend)=>{personal=backend;};
export const bindAppControlMcp=(backend:McpBackend)=>{mcp=backend;};
const requireBackend=<T>(backend:T|undefined):T=>{
  if(!backend)throw new Error('APP_CONTROL_ENTITY_UNAVAILABLE');
  return backend;
};
const accountGuard=(backend:{account:()=>string|undefined;requireAccount:()=>void})=>{
  backend.requireAccount();
  const account=backend.account();
  if(!account)throw new Error('APP_CONTROL_ACCOUNT_UNAVAILABLE');
  return ()=>{backend.requireAccount();if(backend.account()!==account)throw new Error('APP_CONTROL_ACCOUNT_CHANGED');};
};
const projectHarness=(p:HarnessProfile)=>({id:p.id,name:p.name,revision:p.revision,toolsetId:p.toolsetId,executionId:p.executionId,stageCount:p.pipeline.stages.length});
const projectMcp=(p:McpRecord)=>({id:p.id,name:p.name,enabled:p.enabled!==false,builtin:p.builtin===true});
const projectPersonal=(p:PersonalContext)=>({
  configured:true,learningPaused:p.learningControl?.paused??false,
  factsCount:p.facts.length,preferencesCount:p.preferences.length,habitsCount:p.habits.length,
  learningRecordsCount:p.learningRecords?.length??0,secretReferenceCount:p.secretReferences.length,
  communication:{verbosity:p.communication.verbosity??null}
});
export const ENTITY_OPERATIONS=[
  {op:'harness.list',mode:'read'},{op:'harness.get',mode:'read'},{op:'harness.catalog',mode:'read'},
  {op:'harness.create',mode:'confirm'},{op:'harness.rename',mode:'confirm'},{op:'harness.archive',mode:'confirm'},
  {op:'personal.get',mode:'read'},{op:'personal.learning',mode:'confirm'},{op:'personal.secretsStatus',mode:'read'},
    {op:'mcp.list',mode:'read'},{op:'mcp.get',mode:'read'},{op:'mcp.disable',mode:'confirm'},
  {op:'provider.list',mode:'read'},{op:'provider.get',mode:'read'},{op:'provider.rename',mode:'confirm'},
  {op:'agent.list',mode:'read'},{op:'agent.get',mode:'read'},
  {op:'assistant.list',mode:'read'},{op:'assistant.get',mode:'read'},{op:'assistant.create',mode:'confirm'},{op:'assistant.rename',mode:'confirm'},{op:'assistant.disable',mode:'confirm'},
  {op:'router9.status',mode:'read'},{op:'router9.autoStart',mode:'confirm'}
] as const;
export const entityNeedsConfirmation=(request:EntityRequest)=>ENTITY_OPERATIONS.find(o=>o.op===request.op)?.mode==='confirm';
export const entityConfirmationText=(request:EntityRequest):string=>JSON.stringify(request);
export const runAppControlEntity=async(request:EntityRequest,active:()=>boolean)=>{
  if(!active())throw new Error('APP_CONTROL_DENIED');
  const check=()=>{if(!active())throw new Error('APP_CONTROL_DENIED');};
  if(request.op==='personal.get'||request.op==='personal.learning'||request.op==='personal.secretsStatus'){
    const backend=requireBackend(personal);
    const accountCheck=accountGuard(backend);
    const before=await backend.get();accountCheck();check();
    if(request.op==='personal.get')return projectPersonal(before);
    if(request.op==='personal.secretsStatus')return {configured:before.secretReferences.length>0,count:before.secretReferences.length};
    await backend.setPaused(request.paused);accountCheck();check();
    const after=await backend.get();accountCheck();check();
    if((after.learningControl?.paused??false)!==request.paused)throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:before.learningControl?.paused??false,after:request.paused,verified:true};
  }
  if(request.op==='mcp.list'||request.op==='mcp.get'||request.op==='mcp.disable'){
    const backend=requireBackend(mcp);
    const before=await backend.list();check();
    if(request.op==='mcp.list')return before.map(projectMcp);
    const record=before.find(p=>p.id===request.id);
    if(!record)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');
    if(request.op==='mcp.get')return projectMcp(record);
    if(record.builtin)throw new Error('APP_CONTROL_ENTITY_MANUAL_REQUIRED');
    if(record.enabled!==false)await backend.disable(request.id);
    check();const after=(await backend.list()).find(p=>p.id===request.id);
    if(!after||after.enabled!==false)throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:projectMcp(record),after:projectMcp(after),verified:true};
  }
    if(request.op==='provider.list'||request.op==='provider.get'||request.op==='provider.rename'){
    const {getReadyProviderStore}=await import('@process/services/tomnyProviderBridge');
    const store=await getReadyProviderStore();check();
    const project=(row:Pick<import('@/common/config/storage').IProvider,'id'|'name'|'platform'|'auth_type'|'models'>)=>({
      id:row.id,name:row.name,platform:row.platform,authType:row.auth_type??'api-key',modelCount:row.models.length
    });
    if(request.op==='provider.list'){const rows=await store.list();check();return rows.map(project);}
    const row=await store.get(request.id);check();if(!row)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');
    if(request.op==='provider.get')return project(row);
    await store.update(request.id,{name:request.name});
    const after=await store.get(request.id);check();
    if(!after||after.name!==request.name)throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:project(row),after:project(after),verified:true};
  }
  if(request.op==='agent.list'||request.op==='agent.get'){
    const {listReadyAgents}=await import('@process/resources/agentCatalogBridge');
    const rows=await listReadyAgents();check();
    const views=rows.map(({id,name,enabled,available,agent_type,agent_source})=>({id,name,enabled,available,type:agent_type,source:agent_source}));
    if(request.op==='agent.list')return views;
    const row=views.find(item=>item.id===request.id);if(!row)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');return row;
  }
  if(request.op==='assistant.list'||request.op==='assistant.get'||request.op==='assistant.create'||request.op==='assistant.rename'||request.op==='assistant.disable'){
    const {listReadyAssistants,getNativeAssistantCatalog}=await import('@process/resources/agentCatalogBridge');
    const {parseCreateAssistantRequest,parseUpdateAssistantRequest}=await import('@/common/types/agent/assistant/assistantSchema');
    const rows=await listReadyAssistants();check();const store=getNativeAssistantCatalog();
    const project=(row:import('@/common/types/agent/assistantTypes').Assistant)=>({id:row.id,name:row.name,source:row.source??'user',enabled:row.enabled,agentType:row.preset_agent_type,skillCount:row.enabled_skills.length,pluginCount:row.enabled_plugins?.length??0});
    if(request.op==='assistant.list')return rows.map(project);
    if(request.op==='assistant.create'){
      const created=await store.create(parseCreateAssistantRequest({name:request.name,preset_agent_type:'tomnyagentic'}));check();
      const after=(await store.list()).find(row=>row.id===created.id);check();
      if(!after||after.name!==request.name||after.source!=='user')throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
      return {after:project(after),verified:true};
    }
    const row=rows.find(item=>item.id===request.id);if(!row)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');
    if(request.op==='assistant.get')return project(row);
    if(row.source!=='user'&&row.source!==undefined)throw new Error('APP_CONTROL_ENTITY_MANUAL_REQUIRED');
    if(request.op==='assistant.rename')await store.update(parseUpdateAssistantRequest({id:request.id,name:request.name}));
    else await store.setState({id:request.id,enabled:false});
    check();const after=(await store.list()).find(item=>item.id===request.id);check();
    if(!after||(request.op==='assistant.rename'?after.name!==request.name:after.enabled!==false))throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:project(row),after:project(after),verified:true};
  }
  if(request.op==='router9.status'||request.op==='router9.autoStart'){
    const {getManagedRouter9Service}=await import('@process/router9/managedRouter9');
    const service=getManagedRouter9Service();check();
    const project=(status:import('@process/router9/managedRouter9').ManagedRouter9Status)=>({state:status.state,port:status.port,owned:status.owned,runtimeReady:status.runtimeReady,autoStart:status.autoStart});
    const before=await service.status();check();
    if(request.op==='router9.status')return project(before);
    await service.setAutoStart(request.enabled);check();
    const after=await service.status();check();
    if(after.autoStart!==request.enabled)throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:project(before),after:project(after),verified:true};
  }
  const backend=requireBackend(harness);
  const accountCheck=accountGuard(backend);
  if(request.op==='harness.list')return backend.list().map(projectHarness);
  if(request.op==='harness.catalog'){
    const result=await backend.catalog();accountCheck();check();
    return {toolsets:result.toolsets.map(({id,title})=>({id,title})),executions:result.executions.map(({id,title})=>({id,title})),stages:(result.stages??[]).map(({id,phase})=>({id,phase})),mechanisms:(result.mechanisms??[]).map(({id,slot})=>({id,slot}))};
  }
  if(request.op==='harness.create'){
    const source=request.sourceId?backend.get(request.sourceId):undefined;
    if(request.sourceId&&!source)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');
    // Clone an already reviewed configuration or create the built-in default. Arbitrary stage config is not accepted.
    const draft=source?{...source,name:request.name}:backend.defaultDraft(request.name);
    accountCheck();check();const created=await backend.create(draft);accountCheck();check();
    const readback=backend.get(created.id);
    if(!readback||readback.name!==request.name||!isDeepStrictEqual(readback,created))throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {after:projectHarness(readback),verified:true};
  }
  const before=backend.get(request.id);
  if(!before)throw new Error('APP_CONTROL_ENTITY_NOT_FOUND');
  if(request.op==='harness.get')return projectHarness(before);
  if(before.revision!==request.revision)throw new Error('APP_CONTROL_ENTITY_REVISION_CONFLICT');
  accountCheck();check();
  if(request.op==='harness.archive'){
    backend.archive(request.id,request.revision);
    accountCheck();check();
    if(backend.get(request.id)||backend.list().some(p=>p.id===request.id))throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
    return {before:projectHarness(before),archived:true,verified:true};
  }
  const updated=await backend.update(request.id,request.revision,{...before,name:request.name});
  accountCheck();check();
  const after=backend.get(request.id);
  if(!after||after.name!==request.name||after.revision!==request.revision+1||!isDeepStrictEqual(updated,after))throw new Error('APP_CONTROL_ENTITY_READBACK_MISMATCH');
  return {before:projectHarness(before),after:projectHarness(after),verified:true};
};
