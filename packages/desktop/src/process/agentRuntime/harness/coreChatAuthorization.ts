import type { CoreRunInput } from '@process/experimentalCore/adapters/coreAdapter';
import { tomnyToolAccessForPermission, sanitizeTomnyToolInput } from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import { createHash } from 'node:crypto';
import type { HarnessToolsetContribution } from '@/common/types/harnessPackage';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import { describePlaceholderApproval } from '@process/services/agentChat/permission/placeholderToolGate';

export async function withCoreChatSecretRefs<T>(input:CoreRunInput,tool:string,args:Record<string,unknown>,execute:(args:Record<string,unknown>)=>Promise<T>):Promise<T>{
  if(!input.placeholderGate){
    if(hasPlaceholderRef(args))throw new Error('CORE_CHAT_TOOL_SECRET_REFERENCE_UNAVAILABLE');
    return execute(args);
  }
  return input.placeholderGate.call({tool,args},execute,async request=>
    await input.requestPermission({tool:request.tool+' → secret placeholder',detail:describePlaceholderApproval(request),forceFresh:true})?'allow-once':'deny');
}

export const SESSION_ACTIONS_ID='tomny_session_actions';
export const SESSION_ACTIONS_DESCRIPTION='Read this session action journal, not conversation messages. Arguments: {limit?,after_sequence?,query?}.';
export const hasSessionActions=(input:CoreRunInput,toolset?:HarnessToolsetContribution)=>Boolean(input.sessionActions && (!toolset || toolset.coreTools?.includes(SESSION_ACTIONS_ID)));
export async function runCoreSessionActions(input:CoreRunInput,args:unknown,callId:string,ensureActive:()=>Promise<void>){
  if(!input.sessionActions || hasPlaceholderRef(args))throw new Error('HARNESS_SESSION_ACTIONS_UNAVAILABLE');
  await authorizeCoreChatAction(input,SESSION_ACTIONS_ID,args,callId,{isolated:true});
  await ensureActive();
  input.signal.throwIfAborted();
  const result=await input.sessionActions(args);
  await ensureActive();
  input.signal.throwIfAborted();
  if(Buffer.byteLength(JSON.stringify(result))>64000)throw new Error('HARNESS_SESSION_ACTIONS_LIMIT');
  return result;
}

/** Package-local tools must never share permission grants merely because their local ids match. */
export function harnessToolPermissionId(toolset: HarnessToolsetContribution, id: string) {
  return 'harness.' + createHash('sha256').update(JSON.stringify(toolset)).digest('hex').slice(0,32) + '.' + id;
}

/** All interactive Core tool adapters use the native mode and the Main-owned hook/connector/permission callbacks.
 * A module cannot set a category or assert that a call is safe. Pure isolated computation is separately classified by Main.
 */
export async function authorizeCoreChatAction(input: CoreRunInput, tool: string, args: unknown, callId: string, options: { isolated?: boolean; detail?: string } = {}) {
  input.signal.throwIfAborted();
  const verdict = await input.preToolUse?.({tool,callId,input:sanitizeTomnyToolInput(tool,args)});
  if (verdict?.action === 'deny') throw new Error('HARNESS_TOOL_HOOK_DENIED');
  const access = options.isolated ? 'approve' : tomnyToolAccessForPermission(input.permissionMode,tool,'mcp');
  if(access === 'deny') throw new Error('CORE_CHAT_TOOL_PERMISSION_MODE_DENIED');
  const approved = await input.requestPermission({tool,detail:verdict?.action==='ask'?verdict.detail:options.detail ?? 'Execute '+tool,forceFresh:verdict?.action==='ask',allowByMode:access==='approve'});
  input.signal.throwIfAborted();
  if(!approved) throw new Error('HARNESS_TOOL_DENIED');
}
