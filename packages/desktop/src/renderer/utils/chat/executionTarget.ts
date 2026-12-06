export type ChatExecutionTarget = 'local' | 'workspace';
type PreferenceStore = Pick<Storage, 'getItem' | 'setItem'>;
export const workspaceDraftKey = (conversationId:string) => 'tomny.chat.workspace-draft.v1:'+conversationId;
export const executionTargetKey = (conversationId: string) => 'tomny.chat.execution-target.v1:'+conversationId;
export function readExecutionTarget(store: PreferenceStore, conversationId: string): ChatExecutionTarget {
  return store.getItem(executionTargetKey(conversationId)) === 'workspace' ? 'workspace' : 'local';
}
export function writeExecutionTarget(store: PreferenceStore, conversationId: string, target: ChatExecutionTarget): void {
  if (!conversationId) throw Error('Conversation required');
  store.setItem(executionTargetKey(conversationId), target);
}
export function canSwitchExecutionTarget(state: {hydrated:boolean;running:boolean;queued:boolean;recovering:boolean;confirming:boolean;goalActive:boolean;submitting:boolean}): boolean {
  return state.hydrated && !state.running && !state.queued && !state.recovering && !state.confirming && !state.goalActive && !state.submitting;
}
export function requireLocalExecution(target: ChatExecutionTarget): void {
  if (target !== 'local') throw Error('CLOUD_WORKSPACE_RUNTIME_UNAVAILABLE');
}
