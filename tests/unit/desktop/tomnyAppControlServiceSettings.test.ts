import { beforeEach, describe, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>{
  const budget={maxConcurrent:{agent:1,browser:1,emulator:1,windowsTest:1,patchBuild:1,ocr:1,transcription:1,docConvert:1,semanticIndex:1,workflowTool:1},maxTotalMemoryMB:2048,reserveForUserMB:2048};
  const state={machine:{totalMemMB:8192,cpuCores:4,hasDiscreteGPU:false,freeDiskMB:8192},mode:'detailed',preset:'balanced',budget,active:[],queued:[],lastAdjustments:[]};
  const rules={vipSenders:['fixture@example.invalid'],mutedSenders:[],urgentKeywords:[],mutedSources:[],useLaya:true,interruptLevel:'P0',learnFromFeedback:true,packageApps:true,retentionDays:30,llm:{enabled:false,model:'',dailyLimit:40,includeSnippet:false},systemAlertsForP0:true,sound:true,bringToFrontOnInput:true,ramAlert:true,quietHours:{enabled:false,start:'22:00',end:'07:00'}};
  return {initialState:state,initialRules:rules,state:structuredClone(state),saved:structuredClone(state),rules:structuredClone(rules),storedRules:structuredClone(rules),
    persist:true, setMode:vi.fn(),applyPreset:vi.fn(),setBudget:vi.fn(),saveRules:vi.fn(),setPriority:vi.fn(),priority:0,choices:{} as Record<string,unknown>};
});
vi.mock('@process/resource/resourceCoordinator',()=>({getResourceCoordinator:()=>({
  getState:()=>structuredClone(h.state),
  setMode:(value:string)=>{h.setMode(value);h.state.mode=value;if(h.persist)h.saved=structuredClone(h.state);},
  applyPreset:(value:string)=>{h.applyPreset(value);h.state.preset=value;h.state.budget.maxTotalMemoryMB=1024;if(h.persist)h.saved=structuredClone(h.state);},
  setBudget:(value:typeof h.state.budget)=>{h.setBudget(value);h.state.budget=structuredClone(value);h.state.preset='custom';if(h.persist)h.saved=structuredClone(h.state);}
})}));
vi.mock('@process/resource/resourceState',()=>({loadResourceState:async()=>structuredClone(h.saved)}));
vi.mock('@process/system/hubActivity/notifications/notificationHubBridge',()=>({getNotificationHub:()=>({
  snapshot:()=>({settings:{rules:structuredClone(h.rules)}}),
  saveRules:(value:typeof h.rules)=>{h.saveRules(value);h.rules=structuredClone(value);if(h.persist)h.storedRules=structuredClone(value);return value;}
})}));
vi.mock('electron',()=>({app:{getPath:()=>'/fixture',getAppMetrics:()=>[{pid:42}]}}));
vi.mock('node:os',async(importOriginal)=>{
  const real=await importOriginal<typeof import('node:os')>();
  return {...real,getPriority:()=>h.priority};
});
vi.mock('@process/system/systemInfoService',()=>({getSystemInfoService:()=>({
  getSnapshot:()=>({live:{sampledAt:Date.now(),processes:[{pid:42,type:'Utility',name:'fixture',priority:h.priority}]}}),
  setProcessPriority:(pid:number,level:string)=>{
    h.setPriority(pid,level);h.priority=19;h.choices['Utility:fixture']=level;return {ok:true,pid,level};
  }
})}));
vi.mock('node:fs/promises',async(importOriginal)=>{
  const real=await importOriginal<typeof import('node:fs/promises')>();
  return {...real,readFile:vi.fn(async(path:unknown)=>{
    if(String(path).endsWith('system-priority.json'))return JSON.stringify(h.choices);
    if(String(path).endsWith('notification-hub.json'))return JSON.stringify({settings:{rules:h.storedRules}});
    throw new Error('unexpected fixture path');
  })};
});
import { SERVICE_SETTINGS } from '@process/system/desktopAgent/tomnyAppControlServiceSettings';
const get=(id:string)=>SERVICE_SETTINGS.find(s=>s.id===id)!;
const execute=async(id:string,value:unknown)=>{const d=get(id);return d.standalone!(d.schema.parse(value));};
beforeEach(()=>{
  vi.clearAllMocks();h.state=structuredClone(h.initialState);h.saved=structuredClone(h.initialState);
  h.rules=structuredClone(h.initialRules);h.storedRules=structuredClone(h.initialRules);h.persist=true;h.priority=0;h.choices={};
});
describe('App Control standalone service adapters',()=>{
  it('reads and persists mode, preset and custom budget through the shared resource service',async()=>{
    expect(await get('resource.mode').adapter.read()).toMatchObject({value:'detailed',persisted:'detailed'});
    expect(await execute('resource.mode','suggest')).toMatchObject({before:'detailed',after:'suggest',persisted:'suggest',verified:true,rollbackSupported:false});
    expect(await execute('resource.preset','saver')).toMatchObject({after:'saver',persisted:'saver',verified:true});
    expect(h.state.budget.maxTotalMemoryMB).toBe(1024);
    const next={...h.state.budget,maxTotalMemoryMB:1536};
    expect(await execute('resource.budget',next)).toMatchObject({after:next,persisted:next,verified:true});
    expect(h.saved.preset).toBe('custom');
  });
  it('rejects an unsafe budget before calling the coordinator',async()=>{
    await expect(execute('resource.budget',{...h.state.budget,reserveForUserMB:0})).rejects.toThrow('APP_CONTROL_RESOURCE_BUDGET_UNSAFE');
    expect(h.setBudget).not.toHaveBeenCalled();
  });
  it('never reports persisted success when the resource service has not saved the update',async()=>{
    h.persist=false;
    await expect(execute('resource.mode','suggest')).rejects.toThrow('APP_CONTROL_SETTINGS_WRITE_UNVERIFIED');
    expect(h.saved.mode).toBe('detailed');
  });
  it('changes safe notification rules and retains personal filters and escalation',async()=>{
    const before=(await get('notification.rules').adapter.read()).value as Record<string,unknown>;
    expect(before).not.toHaveProperty('vipSenders');expect(before).not.toHaveProperty('llm');
    const next={...before,sound:false};
    expect(await execute('notification.rules',next)).toMatchObject({after:next,persisted:next,verified:true});
    expect(h.rules.vipSenders).toEqual(h.initialRules.vipSenders);
    expect(h.rules.llm).toEqual(h.initialRules.llm);
    await expect(execute('notification.rules',{...next,retentionDays:1})).rejects.toThrow('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
    expect(h.saveRules).toHaveBeenCalledTimes(1);
  });
  it('refuses foreign process ids and verifies the OS priority and persisted choice for an owned pid',async()=>{
    await expect(execute('resource.processPriority',{pid:99,level:'low'})).rejects.toThrow('APP_CONTROL_PROCESS_NOT_CURRENT');
    expect(h.setPriority).not.toHaveBeenCalled();
    expect(await execute('resource.processPriority',{pid:42,level:'low'})).toMatchObject({
      before:{pid:42,level:'normal'},after:{pid:42,level:'low'},persisted:{pid:42,level:'low'},verified:true,rollbackSupported:false
    });
    expect(h.setPriority).toHaveBeenCalledWith(42,'low');
  });
});
