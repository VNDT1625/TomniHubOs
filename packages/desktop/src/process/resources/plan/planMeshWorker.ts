import path from 'node:path';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCoreWorkspaceServer } from '@process/agentRuntime/agentMesh/mcp/coreWorkspaceServer';
import { authorizeCoreChatAction } from '@process/agentRuntime/harness/coreChatAuthorization';
import { translateNativeTomnyTool } from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import { createWorkflowToolDispatcher } from '@process/agentRuntime/agentMesh/workflow/dispatcher';
import { planResearchTools, PLAN_PUBLIC_RESEARCH_TOOLS } from '@/common/chat/slash/planScheduler';
import { redactCheckpointText } from '@process/experimentalCore/sessionCheckpointStore';
import { choosePlanWorkerRole, planWorkerRoleInstruction } from './planStrategyDecision';
import type { CoreAdapter, CoreRunInput } from '@process/experimentalCore/adapters/coreAdapter';
import { canonicalRoot, resolveExisting, resolveNew, parseRelativePath, isNodeError } from '@process/resources/explorer/pathGuard';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import { toolNameAllowed } from '@process/toolselect/builtinToolCatalog';
import { parentTaskId } from '@/common/chat/slash/planTree';
import { renderExecutionPrompt, type ConversationPlan } from '@/common/chat/slash/planCommand';
import { startPlanToolHost } from './planToolHost';
import type { PlanRun } from './planRun';

const FILE_TOOLS=['tomny_read','tomny_write','tomny_edit'] as const;
const protectedPath=/(^|\/)(?:\.git|\.mtui|\.tomny|\.env(?:\.[^/]*)?|node_modules|secrets?|credentials?)(?:\/|$)/iu;
export const planWorkerFileTools=(patterns:readonly string[]):string[]=>FILE_TOOLS.filter(name=>toolNameAllowed(name,patterns));
export const planWorkerHasTools=(patterns:readonly string[]):boolean=>planWorkerFileTools(patterns).length>0||PLAN_PUBLIC_RESEARCH_TOOLS.some(name=>toolNameAllowed(name,patterns));
function resourcePaths(plan:ConversationPlan,id:string,write:boolean):string[]{
  const paths:string[]=[];
  for(let node=id;node;node=parentTaskId(node)){
    for(const r of plan.steps.find(s=>s.id===node)?.execution?.resources??[]){
      if(r.key.startsWith('workspace:')&&(!write||r.access==='write'))paths.push(r.key.slice(10).toLowerCase());
    }
  }
  return paths;
}
/** A declared file scope narrows, never replaces, the existing permission and MTUI gates. */
export async function resolvePlanWorkerPath(workspace:string,plan:ConversationPlan,id:string,requested:string,write:boolean,create:boolean):Promise<string>{
  const root=await canonicalRoot(workspace);
  const relative=path.isAbsolute(requested)?path.relative(root.path,requested):requested;
  const normalized=parseRelativePath(relative).replaceAll('\\','/');
  if(protectedPath.test(normalized))throw new Error('PLAN_WORKER_PROTECTED_PATH');
  const key=normalized.toLowerCase();
  if(!resourcePaths(plan,id,write).some(p=>key===p||key.startsWith(p+'/')))throw new Error('PLAN_WORKER_RESOURCE_SCOPE');
  try{
    const target=await resolveExisting(root,normalized);
    if(!target.info.isFile()||target.info.nlink!==1)throw new Error('PLAN_WORKER_FILE_REQUIRED');
    return target.path;
  }catch(error){
    if(!create||!isNodeError(error,'ENOENT'))throw error;
    return resolveNew(root,normalized);
  }
}
/** Independent, bounded readback after an already authorized MTUI mutation. */
export async function verifyWorkerFile(workspace:string,plan:ConversationPlan,id:string,filePath:string){
  const target=await resolvePlanWorkerPath(workspace,plan,id,filePath,true,false);
  const root=await canonicalRoot(workspace);
  const rel=path.relative(root.path,target).replaceAll('\\','/');
  const entry=await resolveExisting(root,rel);
  const handle=await open(entry.path,'r');
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.nlink!==1||before.size>2097152||before.dev!==entry.info.dev||before.ino!==entry.info.ino)throw new Error('PLAN_FILE_CHECK_INVALID');
    const buffer=Buffer.alloc(before.size+1);
    let offset=0;
    while(offset<buffer.length){
      const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    const after=await handle.stat();
    if(offset!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new Error('PLAN_FILE_CHECK_CHANGED');
        const contents=buffer.subarray(0,offset);
    const rules=plan.steps.find(step=>step.id===id)?.execution?.outputChecks?.filter(rule=>rule.key.slice(10).toLowerCase()===rel.toLowerCase())??[];
    const passedChecks:('nonempty'|'json_object'|'json_array')[]=[];
    for(const rule of rules){
      if(rule.kind==='nonempty'){
        if(!contents.toString('utf8').trim())throw new Error('PLAN_OUTPUT_EMPTY');
      }else{
        let parsed:unknown;
        try{parsed=JSON.parse(contents.toString('utf8'));}catch{throw new Error('PLAN_OUTPUT_JSON_INVALID');}
        if(rule.kind==='json_array'?!Array.isArray(parsed):!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('PLAN_OUTPUT_JSON_TYPE');
      }
      if(!passedChecks.includes(rule.kind))passedChecks.push(rule.kind);
    }
    return {path:rel,sha256:createHash('sha256').update(contents).digest('hex'),bytes:offset,checkedAt:Date.now(),...(passedChecks.length?{passedChecks}: {})};
  }finally{await handle.close();}
}
export async function executePlanMeshWorker(adapter:CoreAdapter,input:CoreRunInput,child:PlanRun,taskId:string,patterns:readonly string[],onAction:(tool:string,callId:string,phase:'start'|'success'|'error')=>void):Promise<string>{
  if(adapter.protocol!=='tomny-json-stream')throw new Error('PLAN_WORKER_NATIVE_ADAPTER_REQUIRED');
    const plan=child.snapshot();
  const stepDefinition=plan.steps.find(step=>step.id===taskId);
  if(!stepDefinition)throw new Error('PLAN_WORKER_TASK_NOT_FOUND');
  const researchServers=(input.mcpServers??[]).filter(server=>server.name==='tomny-public-search'&&'url' in server);
    const declaredResearch=planResearchTools(plan,taskId);
  const researchTools=declaredResearch.filter(name=>researchServers.length&&toolNameAllowed(name,patterns));
  if(researchTools.length!==declaredResearch.length)throw new Error('PLAN_WORKER_RESEARCH_UNAVAILABLE');
  const allowed=[...planWorkerFileTools(patterns).filter(name=>resourcePaths(plan,taskId,name!=='tomny_read').length>0),...researchTools];
  if(!allowed.length)throw new Error('PLAN_WORKER_TOOL_SCOPE_UNAVAILABLE');
  const role=await choosePlanWorkerRole(stepDefinition,input.signal);
  const research=researchTools.length?createWorkflowToolDispatcher({servers:researchServers,patterns:researchTools}):undefined;
  const usedResearch=new Set<string>();
  const host=await startPlanToolHost(child);
  const workspaceServer=createCoreWorkspaceServer({workspace:input.workspace,agentId:input.sessionId,conversationId:()=>input.conversationId});
  const client=new Client({name:'tomny-plan-worker',version:'1'});
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
    const receipts=new Map<string,Awaited<ReturnType<typeof verifyWorkerFile>>>();
  let summary='';
  let calls=0;
    let running=false;
  let closing=false;
  let pending:Promise<string>|undefined;
  try{
    await workspaceServer.connect(serverTransport);
    await client.connect(clientTransport);
        const invokeTool=async(name:string,raw:unknown,rawCallId:string):Promise<string>=>{
      const callId=input.sessionId+':'+rawCallId;
      if(running||++calls>40)throw new Error('PLAN_WORKER_TOOL_LIMIT');
      input.signal.throwIfAborted();
      if(hasPlaceholderRef(raw))throw new Error('PLAN_WORKER_SECRET_REFERENCE_REFUSED');
      const own=name==='mcp__tomny_plan__plan'||name==='plan';
      const translation=translateNativeTomnyTool(name,raw,input.workspace);
      const publicAlias=name.replace(/^mcp__tomny[-_]public[-_]search__/u,'');
      const tool=own?'mcp__tomny_plan__plan':translation?.name??publicAlias;
      const args=translation?.arguments??raw;
      if(!own&&!allowed.includes(tool))throw new Error('PLAN_WORKER_TOOL_DENIED');
      running=true;
      if(!own)child.observe({type:'tool-call',tool,callId});
      onAction(tool,callId,'start');
      try{
        const isResearch=researchTools.includes(tool);
        // Public queries are an external data transfer; require a fresh approval, even if a prior tool grant exists.
                const query=isResearch?JSON.stringify(args):undefined;
        if(isResearch&&(!query||Buffer.byteLength(query,'utf8')>4096||redactCheckpointText(query)!==query))throw new Error('PLAN_WORKER_QUERY_REFUSED');
        const permissionInput=isResearch?{...input,requestPermission:(request:Parameters<CoreRunInput['requestPermission']>[0])=>input.requestPermission({...request,detail:(request.detail??'')+'\nPublic request: '+query,forceFresh:true,allowByMode:false})}:input;
        await authorizeCoreChatAction(permissionInput,tool,args,callId,{detail:'Plan task '+taskId+' · '+tool+(isResearch?' · Public search sends query data to external services.':'')});
        input.signal.throwIfAborted();
        let output:string;
        if(own)output=JSON.stringify(await child.call(args));
        else{
          if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('PLAN_WORKER_TOOL_INPUT_INVALID');
          const fields=args as Record<string,unknown>;
                    if(isResearch){
            if(!research)throw new Error('PLAN_WORKER_RESEARCH_UNAVAILABLE');
            if(Buffer.byteLength(JSON.stringify(fields),'utf8')>4096)throw new Error('PLAN_WORKER_QUERY_TOO_LARGE');
            output=JSON.stringify(await research.invoke(tool,fields,input.signal));
            if(Buffer.byteLength(output,'utf8')>64000)throw new Error('PLAN_WORKER_RESEARCH_RESULT_TOO_LARGE');
            usedResearch.add(tool);
          }else{
          if(typeof fields.filePath!=='string')throw new Error('PLAN_WORKER_TOOL_INPUT_INVALID');
          const filePath=await resolvePlanWorkerPath(input.workspace,plan,taskId,fields.filePath,tool!=='tomny_read',tool==='tomny_write');
          input.signal.throwIfAborted();
          const result=await client.callTool({name:tool,arguments:{...fields,filePath}});
          if(result.isError)throw new Error('PLAN_WORKER_MTUI_REFUSED');
                    if(tool!=='tomny_read'){
            const receipt=await verifyWorkerFile(input.workspace,plan,taskId,filePath);
            receipts.set(receipt.path,receipt);
          }
                    output=JSON.stringify(result);
          }
        }
        onAction(tool,callId,'success');
        return output;
      }catch(error){onAction(tool,callId,'error');throw error;}
      finally{if(!own)child.observe({type:'tool-result',tool,callId});running=false;}
    };
        const exclusiveToolCall=(name:string,raw:unknown,callId:string):Promise<string>=>{
      if(closing||pending)return Promise.reject(new Error('PLAN_WORKER_TOOL_BUSY_OR_CLOSED'));
      const operation=invokeTool(name,raw,callId);
      pending=operation;
      void operation.finally(()=>{if(pending===operation)pending=undefined;}).catch(()=>{});
      return operation;
    };
    const prompt=renderExecutionPrompt(plan,{mode:'task',taskId})+'\n\nYou are the assigned Plan worker. Only use scoped file reads and MTUI writes/edits, explicitly declared public research tools and the Plan tool. Commands, external app mutations, other agents and unrelated files are not available. Do not send private workspace data to public search. Use exact source attribution for research. A checkpoint is a report, not independent verification. If the task cannot finish within these capabilities, checkpoint a concrete blocked reason or user question.';
        await adapter.run({...input,prompt:prompt+'\nAssigned role: '+role+' — '+planWorkerRoleInstruction(role),persistentSession:false,onReportedUsage:usage=>child.recordWorkerUsage(usage),mcpServers:[host.server,...(researchTools.length?researchServers:[])],toolCatalog:{mode:'surface',patterns:[...allowed,'mcp__tomny_plan__plan']},exclusiveToolCall,
      planControl:(raw)=>exclusiveToolCall('mcp__tomny_plan__plan',raw,'plan-control-'+calls),emit:event=>{
        if(event.type==='delta')summary=(event.mode==='replace'?event.text:summary+event.text).slice(-8000);
      }});
    input.signal.throwIfAborted();
    if(running||child.stopInstruction())throw new Error('PLAN_WORKER_CHECKPOINT_REQUIRED');
        const step=child.snapshot().steps.find(item=>item.id===taskId);
    if(step?.status==='completed'){
            if(researchTools.some(tool=>!usedResearch.has(tool)))throw new Error('PLAN_WORKER_REQUIRED_RESEARCH_MISSING');
      if(resourcePaths(plan,taskId,true).length&&!receipts.size)throw new Error('PLAN_WORKER_WRITE_NOT_VERIFIED');
      const checks:NonNullable<typeof step.fileChecks>=[];
      for(const receipt of receipts.values()){
        input.signal.throwIfAborted();
        const current=await verifyWorkerFile(input.workspace,plan,taskId,receipt.path);
        if(current.sha256!==receipt.sha256||current.bytes!==receipt.bytes)throw new Error('PLAN_WORKER_OUTPUT_CHANGED');
        checks.push(current);
      }
            for(const rule of step.execution?.outputChecks??[]){
        if(!checks.some(check=>check.path.toLowerCase()===rule.key.slice(10).toLowerCase()&&check.passedChecks?.includes(rule.kind)))throw new Error('PLAN_REQUIRED_OUTPUT_NOT_VERIFIED');
      }
      child.recordFileChecks(taskId,checks);
    }
    return summary||'Task checkpoint saved.';
    }finally{
    closing=true;
    await pending?.catch(()=>{});
    await child.seal();
    await Promise.allSettled([client.close(),workspaceServer.close(),host.close(),research?.close()]);
  }
}
