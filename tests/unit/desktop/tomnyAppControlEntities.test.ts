import { beforeEach,describe,expect,it,vi } from 'vitest';
import { appControlEntityRequestSchema as schema,bindAppControlHarness,bindAppControlMcp,bindAppControlPersonal,runAppControlEntity,entityNeedsConfirmation } from '@process/system/desktopAgent/tomnyAppControlEntities';
import type { HarnessDraft,HarnessProfile } from '@/common/types/harness';
import type { PersonalContext } from '@process/agentRuntime/contextTypes';

const h=vi.hoisted(()=>({
  providers:[{id:'p',name:'Provider',platform:'openai',models:['fixture'],auth_type:'oauth',base_url:'https://example.invalid',api_key:'fixture-only'}],
  agents:[{id:'a',name:'Agent',enabled:true,available:true,agent_type:'acp',agent_source:'custom',command:'fixture-command',env:[{name:'fixture',value:'fixture-only'}]}],
  assistants:[{id:'as',name:'Assistant',source:'user',enabled:true,preset_agent_type:'tomnyagentic',enabled_skills:[],enabled_plugins:[],context:'fixture-private'}],
  router:{state:'stopped',port:12345,owned:true,runtimeReady:true,autoStart:false,baseUrl:'https://example.invalid',dashboardUrl:'https://example.invalid'},
}));
vi.mock('@process/services/tomnyProviderBridge',()=>({getReadyProviderStore:async()=>({
  list:async()=>structuredClone(h.providers),get:async(id:string)=>structuredClone(h.providers.find(x=>x.id===id)),
  update:async(id:string,input:{name:string})=>{const row=h.providers.find(x=>x.id===id)!;Object.assign(row,input);return structuredClone(row);}
})}));
vi.mock('@process/resources/agentCatalogBridge',()=>({
  listReadyAgents:async()=>structuredClone(h.agents),listReadyAssistants:async()=>structuredClone(h.assistants),
  getNativeAssistantCatalog:()=>({
    list:async()=>structuredClone(h.assistants),
    create:async(input:{name:string;preset_agent_type:string})=>{const row={...h.assistants[0],...input,id:'new'};h.assistants.push(row);return structuredClone(row);},
    update:async(input:{id:string;name:string})=>{const row=h.assistants.find(x=>x.id===input.id)!;Object.assign(row,input);return structuredClone(row);},
    setState:async(input:{id:string;enabled:boolean})=>{const row=h.assistants.find(x=>x.id===input.id)!;Object.assign(row,input);return structuredClone(row);}
  })
}));
vi.mock('@process/router9/managedRouter9',()=>({getManagedRouter9Service:()=>({
  status:async()=>structuredClone(h.router),setAutoStart:async(enabled:boolean)=>{h.router.autoStart=enabled;return structuredClone(h.router);}
})}));
let account='a',active=true;
let profiles:HarnessProfile[]=[];
let person:PersonalContext;
let servers:Array<{id:string;name:string;enabled:boolean;builtin?:boolean}>;
const draft=(name:string):HarnessDraft=>({name,pipeline:{schemaVersion:1,id:'fixture',name:'fixture',enabled:true,stages:[]},toolsetId:'builtin:chat-default',executionId:'builtin:tomny'});
const requireAccount=()=>{if(!account)throw Error('signed out');};
const call=(input:unknown)=>runAppControlEntity(schema.parse(input),()=>active);
beforeEach(()=>{
 account='a';active=true;profiles=[];
 person={id:'a',facts:[],preferences:[],habits:[],structuredProfile:{personalInformation:[],psychology:[],personality:[],interests:[],profession:[],aestheticTaste:[],pastContext:[]},communication:{vocabulary:[],writingGuidance:[]},decisionPolicy:{autonomy:'ask',mayDecideCategories:[],alwaysAskCategories:[]},secretReferences:[{key:'private-key',handle:'opaque-fixture',capability:'secret-context',surfaces:[],purposes:[]}],updatedAt:0};
 servers=[{id:'a',name:'fixture',enabled:true},{id:'b',name:'built-in',enabled:true,builtin:true}];
 bindAppControlHarness({
  account:()=>account,requireAccount,list:()=>structuredClone(profiles),get:id=>structuredClone(profiles.find(p=>p.id===id)),catalog:async()=>({toolsets:[],executions:[]}),defaultDraft:draft,
  create:async d=>{const p:HarnessProfile={...d,schemaVersion:1,id:'h'+(profiles.length+1),revision:1};profiles.push(p);return structuredClone(p);},
  update:async(id,revision,d)=>{const p:HarnessProfile={...d,schemaVersion:1,id,revision:revision+1};profiles=profiles.map(v=>v.id===id?p:v);return structuredClone(p);},
  archive:id=>{profiles=profiles.filter(p=>p.id!==id);}
 });
 bindAppControlPersonal({account:()=>account,requireAccount,get:async()=>structuredClone(person),setPaused:async paused=>{person.learningControl={paused,updatedAt:1};}});
 bindAppControlMcp({list:async()=>structuredClone(servers),disable:async id=>{servers=servers.map(s=>s.id===id?{...s,enabled:false}:s);}});
});
describe('typed App Control entities',()=>{
 it('creates, reads, renames, rejects stale revisions, archives and verifies existing service state',async()=>{
  expect(await call({op:'harness.create',name:'Fixture'})).toMatchObject({after:{id:'h1',revision:1,name:'Fixture'},verified:true});
  expect(await call({op:'harness.get',id:'h1'})).toMatchObject({name:'Fixture'});
  expect(await call({op:'harness.rename',id:'h1',revision:1,name:'Updated'})).toMatchObject({after:{revision:2,name:'Updated'},verified:true});
  await expect(call({op:'harness.archive',id:'h1',revision:1})).rejects.toThrow('APP_CONTROL_ENTITY_REVISION_CONFLICT');
  expect(await call({op:'harness.create',name:'Copy',sourceId:'h1'})).toMatchObject({after:{id:'h2',revision:1,name:'Copy'},verified:true});
  expect(await call({op:'harness.archive',id:'h1',revision:2})).toMatchObject({archived:true,verified:true});
  expect(await call({op:'harness.list'})).toMatchObject([{id:'h2'}]);
  expect(await call({op:'harness.catalog'})).toEqual({toolsets:[],executions:[],stages:[],mechanisms:[]});
 });
 it('keeps private personal data and secret references out of the result; checks learning readback',async()=>{
  const status=await call({op:'personal.get'});
  expect(status).toMatchObject({configured:true,learningPaused:false,secretReferenceCount:1});
  expect(JSON.stringify(status)).not.toContain('opaque-fixture');
  expect(await call({op:'personal.secretsStatus'})).toEqual({configured:true,count:1});
  expect(await call({op:'personal.learning',paused:true})).toEqual({before:false,after:true,verified:true});
  expect(await call({op:'personal.get'})).toMatchObject({learningPaused:true});
 });
 it('fails closed if account changes during a read or access is revoked',async()=>{
  bindAppControlPersonal({account:()=>account,requireAccount,get:async()=>{account='other';return person;},setPaused:vi.fn()});
  await expect(call({op:'personal.get'})).rejects.toThrow('APP_CONTROL_ACCOUNT_CHANGED');
  active=false;await expect(call({op:'harness.list'})).rejects.toThrow('APP_CONTROL_DENIED');
 });
 it('projects MCP metadata and disables only an ordinary server, never a builtin',async()=>{
  expect(await call({op:'mcp.get',id:'a'})).toEqual({id:'a',name:'fixture',enabled:true,builtin:false});
  expect(await call({op:'mcp.disable',id:'a'})).toMatchObject({after:{enabled:false},verified:true});
  await expect(call({op:'mcp.disable',id:'b'})).rejects.toThrow('APP_CONTROL_ENTITY_MANUAL_REQUIRED');
 });
  it('projects only provider and custom-agent metadata and verifies a provider rename',async()=>{
  const providers=await call({op:'provider.list'});
  expect(providers).toEqual([{id:'p',name:'Provider',platform:'openai',authType:'oauth',modelCount:1}]);
  expect(await call({op:'provider.rename',id:'p',name:'Renamed'})).toMatchObject({after:{name:'Renamed'},verified:true});
  expect(await call({op:'provider.get',id:'p'})).toMatchObject({name:'Renamed'});
  expect(await call({op:'agent.list'})).toEqual([{id:'a',name:'Agent',enabled:true,available:true,type:'acp',source:'custom'}]);
  expect(await call({op:'agent.get',id:'a'})).not.toHaveProperty('env');
 });
 it('creates, renames and disables user assistants with backend readback, and omits prompt content',async()=>{
  expect(await call({op:'assistant.list'})).toMatchObject([{id:'as'}]);
  expect(await call({op:'assistant.get',id:'as'})).not.toHaveProperty('context');
  expect(await call({op:'assistant.create',name:'New'})).toMatchObject({after:{id:'new',name:'New'},verified:true});
  expect(await call({op:'assistant.rename',id:'new',name:'Updated'})).toMatchObject({after:{name:'Updated'},verified:true});
  expect(await call({op:'assistant.disable',id:'new'})).toMatchObject({after:{enabled:false},verified:true});
 });
 it('returns safe router9 state and verifies the actual service preference',async()=>{
  expect(await call({op:'router9.status'})).not.toHaveProperty('baseUrl');
  expect(await call({op:'router9.autoStart',enabled:true})).toMatchObject({after:{autoStart:true},verified:true});
 });
 it('rejects arbitrary config, secret fields and unknown operations; classifies writes for confirmation',()=>{
  expect(schema.safeParse({op:'harness.create',name:'Fixture',pipeline:{}}).success).toBe(false);
  expect(schema.safeParse({op:'mcp.create',transport:{}}).success).toBe(false);
  expect(schema.safeParse({op:'personal.get',account:'other'}).success).toBe(false);
  expect(entityNeedsConfirmation(schema.parse({op:'harness.create',name:'Fixture'}))).toBe(true);
  expect(entityNeedsConfirmation(schema.parse({op:'personal.get'}))).toBe(false);
 });
});
