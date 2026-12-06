import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { draftPlan,parseProposedPlan } from '@/common/chat/slash/planCommand';
import { budgetedPlanMeshCandidates, estimatePlanWorkerTokens, taskExecutionSchema } from '@/common/chat/slash/planScheduler';
import { recoverInterruptedPlan, retryPlanBranch } from '@/common/chat/slash/planLifecycle';
import { ProjectPlanStore } from '@process/resources/plan/projectPlanStore';
import { readTomnyReportedUsage } from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import { PlanRun } from '@process/resources/plan/planRun';
import { executePlanMeshWorker,resolvePlanWorkerPath,verifyWorkerFile } from '@process/resources/plan/planMeshWorker';
import { registerCoreWorkspaceMutationPort } from '@process/agentRuntime/agentMesh/mcp/coreWorkspaceServer';
import type { CoreAdapter,CoreRunInput } from '@process/experimentalCore/adapters/coreAdapter';
const target={id:'tomny',name:'Tomny',protocol:'tomny-json-stream' as const,candidates:['tomny'],args:[],detail:'test',runnable:true,detected:true,available:true,command:'tomny'};
const fixture=()=>({...parseProposedPlan(JSON.stringify({steps:['A','B'].map((title,i)=>({id:String(i+1),title,dependsOn:[],criteria:['Reviewed'],execution:{resources:[{key:'workspace:output'+i+'.txt',access:'write'}],capabilities:['writing'],deliverables:[title],effort:'medium'}})),successCriteria:['Reviewed']}),draftPlan('Create files')),status:'approved' as const});
afterEach(()=>registerCoreWorkspaceMutationPort(undefined));
describe('Plan Mesh scoped MTUI',()=>{
    it('uses only declared public research via the existing dispatcher and fresh permission',async()=>{
    const workspace=await mkdtemp(path.join(tmpdir(),'tomny-plan-research-'));
    const plan=fixture();
    plan.steps[0]!.execution={...plan.steps[0]!.execution!,resources:[{key:'service:web_search',access:'read'}],capabilities:['research']};
    const child=new PlanRun(plan,async()=>{},{mode:'task',taskId:'1'});
    const invoke=vi.fn(async()=>[{type:'text',text:'Public source fixture'}]);
    const close=vi.fn(async()=>{});
    const dispatcher=await import('@process/agentRuntime/agentMesh/workflow/dispatcher');
    const spy=vi.spyOn(dispatcher,'createWorkflowToolDispatcher').mockReturnValue({invoke,close,list:async()=>[],describe:async()=>({})});
    const requestPermission=vi.fn(async()=>true);
    const adapter:CoreAdapter={protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run:async input=>{
      const call=input.exclusiveToolCall!;
      expect(input.prompt).toContain('Assigned role:');
      await expect(call('browser_open',{url:'https://example.com'},'browser')).rejects.toThrow('PLAN_WORKER_TOOL_DENIED');
      await expect(call('article_read',{title:'example'},'other')).rejects.toThrow('PLAN_WORKER_TOOL_DENIED');
      await expect(call('tomny_read',{filePath:'output0.txt'},'file')).rejects.toThrow('PLAN_WORKER_TOOL_DENIED');
      expect(await call('web_search',{query:'Public research topic'},'search')).toContain('Public source fixture');
      await call('mcp__tomny_plan__plan',{operation:'checkpoint',summary:'Research done',remaining:'',steps:[{id:'1',status:'completed',evidence:'Public source fixture'}]},'checkpoint');
    }};
    try{
      await executePlanMeshWorker(adapter,{sessionId:'research-worker',target,prompt:'',workspace,permissionMode:'workspace-write',signal:new AbortController().signal,emit:()=>{},requestPermission,mcpServers:[{name:'tomny-public-search',url:'http://127.0.0.1:12345/sse'},{name:'unrelated',url:'http://127.0.0.1:12346/sse'}]},child,'1',['web_search','article_read','browser_open','tomny_*'],()=>{});
      expect(spy).toHaveBeenCalledWith({servers:[{name:'tomny-public-search',url:'http://127.0.0.1:12345/sse'}],patterns:['web_search']});
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(requestPermission).toHaveBeenCalledWith(expect.objectContaining({tool:'web_search',forceFresh:true,allowByMode:false,detail:expect.stringContaining('Public research topic')}));
      expect(close).toHaveBeenCalledTimes(1);
      expect(child.snapshot().steps[0]?.status).toBe('completed');
    }finally{spy.mockRestore();await rm(workspace,{recursive:true,force:true});}
  });
  it('uses distinct writer identity, normal permission gates and scoped checkpoint; denies other resources',async()=>{
    const workspace=await mkdtemp(path.join(tmpdir(),'tomny-plan-mesh-'));
    const write=vi.fn(async(args:{relPath:string;content:string})=>{await writeFile(path.join(workspace,args.relPath),args.content);return {ok:true,message:'MTUI write receipt'};});
    registerCoreWorkspaceMutationPort({write,editReplace:vi.fn(async()=>({ok:true,message:'MTUI edit receipt'}))});
    const plan=fixture();
    const child=new PlanRun(plan,async()=>{},{mode:'task',taskId:'1'});
    const requestPermission=vi.fn(async()=>true);
    const preToolUse=vi.fn(async()=>({action:'none' as const}));
    const adapter:CoreAdapter={protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run:async input=>{
      const call=input.exclusiveToolCall!;
      await expect(call('tomny_write',{filePath:'output1.txt',content:'wrong task'},'wrong')).rejects.toThrow('PLAN_WORKER_RESOURCE_SCOPE');
      await expect(call('tomny_command',{command:'echo no'},'shell')).rejects.toThrow('PLAN_WORKER_TOOL_DENIED');
      expect(await call('tomny_write',{filePath:'output0.txt',content:'A'},'write')).toContain('MTUI write receipt');
      await expect(call('mcp__tomny_plan__plan',{operation:'checkpoint',summary:'Wrong',remaining:'',steps:[{id:'2',status:'completed',evidence:'Wrong'}]},'other')).rejects.toThrow();
      await call('mcp__tomny_plan__plan',{operation:'checkpoint',summary:'Done',remaining:'',steps:[{id:'1',status:'completed',evidence:'MTUI write receipt'}]},'checkpoint');
      input.emit({type:'delta',text:'Done'});
    }};
    const input:CoreRunInput={sessionId:'worker-1',target,prompt:'',workspace,permissionMode:'workspace-write',signal:new AbortController().signal,emit:()=>{},requestPermission,preToolUse};
    try{
      await expect(executePlanMeshWorker(adapter,input,child,'1',['tomny_*'],()=>{})).resolves.toBe('Done');
      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0]).toEqual([expect.objectContaining({agentId:'worker-1',relPath:'output0.txt',content:'A'})]);
      expect(child.snapshot().steps.map(s=>s.status)).toEqual(['completed','pending']);
      expect(child.snapshot().steps[0]?.fileChecks).toEqual([expect.objectContaining({path:'output0.txt',sha256:'559aead08264d5795d3909718cdd05abd49572e84fe55590eef31a88a08fdffd',bytes:1})]);
      expect(requestPermission).toHaveBeenCalled();
      expect(preToolUse).toHaveBeenCalled();
      await expect(resolvePlanWorkerPath(workspace,plan,'1','../escape.txt',true,true)).rejects.toThrow();
    }finally{await rm(workspace,{recursive:true,force:true});}
  });
    it('refuses a claimed completed write with no observed file mutation',async()=>{
    const workspace=await mkdtemp(path.join(tmpdir(),'tomny-plan-check-'));
    const child=new PlanRun(fixture(),async()=>{},{mode:'task',taskId:'1'});
    const adapter:CoreAdapter={protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run:async input=>{
      await input.exclusiveToolCall!('mcp__tomny_plan__plan',{operation:'checkpoint',summary:'Claim',remaining:'',steps:[{id:'1',status:'completed',evidence:'Claimed write'}]},'checkpoint');
    }};
    try{
      await expect(executePlanMeshWorker(adapter,{sessionId:'worker-check',target,prompt:'',workspace,permissionMode:'workspace-write',signal:new AbortController().signal,emit:()=>{},requestPermission:async()=>true},child,'1',['tomny_*'],()=>{})).rejects.toThrow('PLAN_WORKER_WRITE_NOT_VERIFIED');
    }finally{await rm(workspace,{recursive:true,force:true});}
  });
    it('checks approved output formats against file bytes, not model assertions',async()=>{
    const workspace=await mkdtemp(path.join(tmpdir(),'tomny-plan-output-'));
    const plan=fixture();
    plan.steps[0]!.execution={...plan.steps[0]!.execution!,outputChecks:[{key:'workspace:output0.txt',kind:'json_object'},{key:'workspace:output0.txt',kind:'nonempty'}]};
    try{
      await writeFile(path.join(workspace,'output0.txt'),'not json');
      await expect(verifyWorkerFile(workspace,plan,'1','output0.txt')).rejects.toThrow('PLAN_OUTPUT_JSON_INVALID');
      await writeFile(path.join(workspace,'output0.txt'),'[]');
      await expect(verifyWorkerFile(workspace,plan,'1','output0.txt')).rejects.toThrow('PLAN_OUTPUT_JSON_TYPE');
      await writeFile(path.join(workspace,'output0.txt'),'{"result":"ok"}');
      expect((await verifyWorkerFile(workspace,plan,'1','output0.txt')).passedChecks).toEqual(['json_object','nonempty']);
      expect(taskExecutionSchema.safeParse({...plan.steps[0]!.execution,outputChecks:[{key:'workspace:other.json',kind:'json_object'}]}).success).toBe(false);
    }finally{await rm(workspace,{recursive:true,force:true});}
  });
    it('rechecks persisted worker receipts and required outputs before final acceptance',async()=>{
    const workspace=await mkdtemp(path.join(tmpdir(),'tomny-final-output-'));
    const plan=fixture();
    plan.steps[0]!.execution={...plan.steps[0]!.execution!,outputChecks:[{key:'workspace:output0.txt',kind:'json_object'}]};
    plan.steps[1]!.execution={...plan.steps[1]!.execution!,outputChecks:[{key:'workspace:output1.txt',kind:'nonempty'}]};
    try{
      await writeFile(path.join(workspace,'output0.txt'),'{"ok":true}');
      await writeFile(path.join(workspace,'output1.txt'),'Lead output');
      plan.steps[0]!.fileChecks=[await verifyWorkerFile(workspace,plan,'1','output0.txt')];
      for(const step of plan.steps)step.status='completed';
      const store=new ProjectPlanStore();
      await expect(store.verifyFinalOutputs(workspace,plan)).resolves.toBeUndefined();
      await writeFile(path.join(workspace,'output0.txt'),'{"ok":false}');
      await expect(store.verifyFinalOutputs(workspace,plan)).rejects.toThrow('PLAN_FINAL_OUTPUT_CHANGED');
      await writeFile(path.join(workspace,'output0.txt'),'{"ok":true}');
      await writeFile(path.join(workspace,'output1.txt'),' ');
      await expect(store.verifyFinalOutputs(workspace,plan)).rejects.toThrow('PLAN_OUTPUT_EMPTY');
      await expect(new ProjectPlanStore(async(_root,relative)=>relative==='output0.txt').verifyFinalOutputs(workspace,plan)).rejects.toThrow('PLAN_PATH_BLOCKED');
    }finally{await rm(workspace,{recursive:true,force:true});}
  });
    it('records reported terminal usage without inventing missing counts and stops further waves after overspend',async()=>{
    expect(readTomnyReportedUsage({type:'stream_end',data:{input_tokens:120,output_tokens:30}})).toEqual({totalTokens:150,inputTokens:120,outputTokens:30});
    expect(readTomnyReportedUsage({type:'stream_end',usage:{input_tokens:12}})).toBeUndefined();
    expect(readTomnyReportedUsage({type:'stream_end',usage:{total_tokens:-1}})).toBeUndefined();
    expect(readTomnyReportedUsage({type:'delta',usage:{total_tokens:50}})).toBeUndefined();
    const base=fixture();
    const plan={...base,steps:[...base.steps,...base.steps.map((s,i)=>({...s,id:String(i+3),dependsOn:['1','2'],execution:{...s.execution!,resources:[{key:'workspace:next'+i+'.txt',access:'write' as const}]}}))]};
    const parent=new PlanRun(plan,async()=>{},{mode:'all',parallel:true});
    const signal=new AbortController().signal;
    const waves:string[][]=[];
    await parent.executeParallelTasks(signal,async(ids,execute)=>{
      waves.push(ids);await Promise.allSettled(ids.map(id=>execute(id,signal)));
    },async(child,id)=>{
      if(id==='1')child.recordWorkerUsage({totalTokens:45000,inputTokens:40000,outputTokens:5000});
      await child.call({operation:'checkpoint',summary:'Done',remaining:'',steps:[{id,status:'completed',evidence:'Reported work'}]});
      return 'Done';
    });
    expect(waves).toEqual([['1','2']]);
    expect(parent.snapshot().steps[0]?.workerUsage?.totalTokens).toBe(45000);
    expect(parent.snapshot().steps[1]?.workerUsage).toBeUndefined();
    expect(parent.snapshot().steps[2]?.status).toBe('pending');
  });
  it('admits only work within the estimated token budget',()=>{
    const plan=fixture();
    expect(estimatePlanWorkerTokens(plan,'1')).toBe(6000);
    expect(budgetedPlanMeshCandidates(plan,11999)).toEqual([]);
    expect(budgetedPlanMeshCandidates(plan,12000)).toEqual(['1','2']);
  });
  it('merges only fresh sealed worker results, not another task or a failed worker',async()=>{
    const persist=vi.fn(async()=>{});
    const parent=new PlanRun(fixture(),persist,{mode:'all',parallel:true});
    const signal=new AbortController().signal;
    const accepted=await parent.executeParallelTasks(signal,async(ids,execute)=>{
      await Promise.allSettled(ids.map(id=>execute(id,signal)));
    },async(child,id)=>{
      if(id==='2')throw new Error('worker failed');
      await child.call({operation:'checkpoint',summary:'Done',remaining:'',steps:[{id,status:'completed',evidence:'Reported work'}]});
      return 'Done';
    });
    expect(accepted).toEqual(['1']);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(parent.snapshot().steps.map(s=>s.status)).toEqual(['completed','blocked']);
        expect(parent.snapshot().requireReview).toBe(true);
    await expect(parent.call({operation:'checkpoint',summary:'Pretend retry',remaining:'',steps:[{id:'2',status:'completed',evidence:'Claim'}]})).rejects.toThrow('PLAN_EXPLICIT_RETRY_REQUIRED');
    const retried=retryPlanBranch({...parent.snapshot(),status:'interrupted'},'2');
    expect(retried.steps[1]?.retryRequired).toBeUndefined();
    expect(retried.steps[1]?.status).toBe('pending');
        expect(parent.isFresh()).toBe(false);
  });
  it('admits dependency waves durably and recovers interrupted writes as blocked',async()=>{
    const base=fixture();
    const steps=[...base.steps,...base.steps.map((s,i)=>({...s,id:String(i+3),dependsOn:['1','2'],title:'Next '+i,execution:{...s.execution!,resources:[{key:'workspace:next'+i+'.txt',access:'write' as const}]}}))];
    const plan={...base,steps};
    const durable:ReturnType<PlanRun['snapshot']>[]=[];
    const parent=new PlanRun(plan,async p=>{durable.push(structuredClone(p));},{mode:'all',parallel:true});
    const signal=new AbortController().signal;
    const waves:string[][]=[];
    await parent.executeParallelTasks(signal,async(ids,execute)=>{
      waves.push(ids);
      expect(durable.at(-1)?.steps.filter(s=>s.status==='running').map(s=>s.id)).toEqual(ids);
      await Promise.allSettled(ids.map(id=>execute(id,signal)));
    },async(child,id)=>{
      await child.call({operation:'checkpoint',summary:'Done',remaining:'',steps:[{id,status:'completed',evidence:'Reported work'}]});
      return 'Done';
    });
    expect(waves).toEqual([['1','2'],['3','4']]);
    expect(durable).toHaveLength(4);
    expect(parent.snapshot().steps.every(s=>s.status==='completed')).toBe(true);
    const recovered=recoverInterruptedPlan(durable[2]!);
    expect(recovered.steps.map(s=>s.status)).toEqual(['completed','completed','blocked','blocked']);
    expect(recovered.status).toBe('interrupted');
  });
});
