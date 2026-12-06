import { z } from 'zod';
import { runPlanWorkerBatch, resolvePlanWorkerModel } from './parallelPlanWorkers';
import type { AgentChat } from '@process/services/agentChat';
import type { PlanWorkerDraft } from '@/common/chat/slash/planScheduler';
import { randomUUID } from 'node:crypto';
import { redactCheckpointText } from '@process/experimentalCore/sessionCheckpointStore';
import { schedulePlan, budgetedPlanMeshCandidates, estimatePlanWorkerTokens, PLAN_WORKER_ESTIMATED_BUDGET, type PlanSchedule } from '@/common/chat/slash/planScheduler';
import { strategyIdSchema } from '@/common/chat/slash/planStrategy';
import type { ConversationPlan, PlanExecutionScope } from '@/common/chat/slash/planCommand';
import { PLAN_TASK_ID, aggregatePlan, scopeLeaves, planLeafIds, projectPlanForScope, unmetPlanDependencies, validatePlanDependencies, planProgress, runnablePlanLeaves, answerPlanQuestion } from '@/common/chat/slash/planTree';

/** One bounded, request-owned Plan execution. Agent declarations are not independent verification. */
export const checkpointSchema = z.object({
  operation: z.literal('checkpoint'),
  summary: z.string().trim().min(1).max(2400),
  steps: z.array(z.object({
    id: z.string().regex(PLAN_TASK_ID),
    status: z.enum(['pending', 'running', 'waiting_user', 'blocked', 'completed', 'failed', 'skipped']),
    question: z.object({question:z.string().trim().min(1).max(1000),reason:z.string().trim().min(1).max(1000),options:z.array(z.string().trim().min(1).max(300)).max(6).optional(),recommendation:z.string().trim().max(1000).optional()}).strict().optional(),
    blockedReason:z.string().trim().min(1).max(1000).optional(),
    evidence: z.string().trim().max(1000).optional(),
  }).strict()).max(100),
    remaining: z.string().trim().max(1600),
  blocker: z.string().trim().min(1).max(1000).optional(),
}).strict();
export const planToolSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('status'), offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional() }).strict(),
    z.object({ operation: z.literal('context'), phaseId: strategyIdSchema }).strict(),
    z.object({operation:z.literal('schedule'),maxAgents:z.number().int().min(1).max(4).optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(100).optional()}).strict(),
    z.object({operation:z.literal('worker_report'),taskId:z.string().regex(PLAN_TASK_ID)}).strict(),
  checkpointSchema,
]);
export type PlanToolInput = z.infer<typeof planToolSchema>;
type ToolEvent = { type: string; tool?: string; callId?: string; outcome?: string };
const clean = (text: string): string => redactCheckpointText(text);
const isOwnTool = (name: string): boolean => /^(?:mcp__tomny_plan__)?plan$/i.test(name);

export class PlanRun {
  private revision = 0;
  private checkpointRevision = -1;
    private pending = new Set<string>();
  private unreadAnswers = new Set<string>();
  private busy = false;
    private closed = false;
  private saving?: Promise<void>;
    private state: ConversationPlan;
  private workerBatchStarted=false;
    private unreadWorkerDrafts=new Set<string>();
    /** Called only by the host after scoped MTUI readback; not part of the Plan Tool schema. */
  recordFileChecks(taskId:string,checks:NonNullable<ConversationPlan['steps'][number]['fileChecks']>):void{
    if(this.closed||!this.isFresh()||this.scope.mode!=='task'||this.scope.taskId!==taskId)throw new Error('PLAN_FILE_CHECK_SCOPE');
    this.state={...this.state,steps:this.state.steps.map(step=>step.id===taskId?{...step,fileChecks:structuredClone(checks)}:step)};
  }
    /** Host-only terminal usage for the exact worker attempt. */
  private terminalUsage?: NonNullable<ConversationPlan['steps'][number]['workerUsage']>;
  recordWorkerUsage(usage:NonNullable<ConversationPlan['steps'][number]['workerUsage']>):void{
    if(this.closed||this.scope.mode!=='task'||this.terminalUsage)return;
    if(!Number.isSafeInteger(usage.totalTokens)||usage.totalTokens<0)return;
    if([usage.inputTokens,usage.outputTokens].some(value=>value!==undefined&&(!Number.isSafeInteger(value)||value<0)))return;
    this.terminalUsage=structuredClone(usage);
  }
  wantsParallel():boolean{return this.scope.mode==='all'&&this.scope.parallel===true;}
    /** Up to four dependency waves / twelve worker assignments per explicit Run All consent.
   * Workers own scoped transient checkpoints; Main merges only sealed terminal snapshots.
   * One PlanRun is the sole writer of the project state. */
  async executeParallelTasks(signal:AbortSignal,dispatch:(ids:string[],execute:(taskId:string,signal:AbortSignal)=>Promise<string>)=>Promise<void>,execute:(child:PlanRun,taskId:string,signal:AbortSignal)=>Promise<string>):Promise<string[]>{
    if(!this.wantsParallel())return [];
    if(this.workerBatchStarted||this.closed||this.busy||this.pending.size)throw new Error('PLAN_WORKER_BATCH_UNAVAILABLE');
        this.workerBatchStarted=true;
    this.busy=true;
        const reported:string[]=[];
    let remaining=PLAN_WORKER_ESTIMATED_BUDGET;
    this.saving=(async()=>{
      for(let wave=0;wave<4;wave++){
        signal.throwIfAborted();
        if(this.closed)throw new Error('PLAN_RUN_CLOSED');
        const ids=budgetedPlanMeshCandidates(this.state,remaining);
        if(ids.length<2)break;
        remaining-=ids.reduce((total,id)=>total+estimatePlanWorkerTokens(this.state,id),0);
        const base=this.snapshot();
        const assigned=new Set(ids);
        const accepted=new Map<string,ConversationPlan['steps'][number]>();
                const started=new Set<string>();
        const usageByTask=new Map<string,NonNullable<ConversationPlan['steps'][number]['workerUsage']>>();
        // Persist admission before workers can perform any side effect.
        const admitted=aggregatePlan({...base,requireReview:true,verification:undefined,
          steps:base.steps.map(step=>assigned.has(step.id)?{...step,status:'running' as const,evidence:undefined,fileChecks:undefined,workerUsage:undefined}:step),updatedAt:Date.now()});
        await this.persist(admitted);
        this.state=admitted;
        this.revision++;
        await dispatch(ids,async(id,workerSignal)=>{
          if(!assigned.has(id)||started.has(id))throw new Error('PLAN_WORKER_ASSIGNMENT_INVALID');
          started.add(id);
          const child=new PlanRun(base,async()=>{},{mode:'task',taskId:id});
          try{
            const result=await execute(child,id,workerSignal);
            signal.throwIfAborted();
            workerSignal.throwIfAborted();
            if(child.stopInstruction())throw new Error('PLAN_WORKER_CHECKPOINT_REQUIRED');
            const snapshot=child.snapshot();
            const step=snapshot.steps.find(item=>item.id===id)!;
            const terminal=['completed','waiting_user','blocked'].includes(step.status)?step:
              snapshot.checkpoint?.blocker?{...step,status:'blocked' as const,blockedReason:snapshot.checkpoint.blocker}:undefined;
            if(!terminal)throw new Error('PLAN_WORKER_NOT_TERMINAL');
            accepted.set(id,terminal);
            return result;
          }finally{
            if(child.terminalUsage)usageByTask.set(id,child.terminalUsage);
            await child.seal();
          }
        });
        signal.throwIfAborted();
        if(this.closed)throw new Error('PLAN_RUN_CLOSED');
                // Retain the reservation when usage is unavailable. Higher reported usage
        // consumes the remainder before the next wave; no claim of a hard provider cap.
        for(const [id,usage] of usageByTask)remaining-=Math.max(0,usage.totalTokens-estimatePlanWorkerTokens(base,id));
        const next=aggregatePlan({...this.state,steps:this.state.steps.map(step=>{
          if(!assigned.has(step.id))return step;
          const result=accepted.get(step.id)??{...step,status:'blocked' as const,retryRequired:true,blockedReason:'Worker did not return a valid terminal checkpoint. Inspect existing changes and explicitly retry.'};
          return {...result,workerUsage:usageByTask.get(step.id)};
        }),updatedAt:Date.now()});
        await this.persist(next);
        this.state=next;
        this.revision++;
        reported.push(...accepted.keys());
      }
    })();
    try{await this.saving;return reported;}
    finally{this.busy=false;this.saving=undefined;}
  }
  /** One explicitly selected batch, serialized against checkpoints and human decisions. */
  async prepareParallelDrafts(modelKey:string|undefined,signal:AbortSignal,onStatus:(id:string,status:'running'|'drafted'|'failed')=>void,chat?:AgentChat):Promise<string[]>{
    if(this.scope.mode!=='all'||!this.scope.parallel)return [];
    if(this.workerBatchStarted||this.closed||this.busy||this.pending.size)throw new Error('PLAN_WORKER_BATCH_UNAVAILABLE');
    const model=resolvePlanWorkerModel(modelKey);
    if(!model)throw new Error('PLAN_MULTI_PROVIDER_REQUIRED');
    this.workerBatchStarted=true;
    this.busy=true;
    let saved:string[]=[];
    this.saving=(async()=>{
      const results=await runPlanWorkerBatch(this.snapshot(),model,signal,chat,onStatus);
      signal.throwIfAborted();
      if(this.closed)throw new Error('PLAN_RUN_CLOSED');
      const drafts=new Map(results.filter(item=>item.draft).map(item=>[item.taskId,item.draft!]));
      if(!drafts.size)return;
      const next={...this.state,updatedAt:Date.now(),steps:this.state.steps.map(step=>drafts.has(step.id)?{...step,workerDraft:drafts.get(step.id)}:step)};
      await this.persist(next);
            this.state=next;
      this.revision++;
      saved=[...drafts.keys()];
      for(const id of saved)this.unreadWorkerDrafts.add(id);
    })();
    try{await this.saving;return saved;}
    finally{this.busy=false;this.saving=undefined;}
  }
  constructor(plan: ConversationPlan, private readonly persist: (plan: ConversationPlan) => Promise<void>,
    private readonly scope: PlanExecutionScope = { mode: 'all' }) {
    if (!validatePlanDependencies(plan)) throw new Error('PLAN_DEPENDENCIES_INVALID');
    const taskId = scope.mode === 'task' ? scope.taskId : undefined;
    if (taskId) {
      const task = plan.steps.find(step => step.id === taskId);
      if (!task || scopeLeaves(plan, scope).every(step => step.status === 'completed')) throw new Error('PLAN_TASK_NOT_RUNNABLE');
      const missing = unmetPlanDependencies(plan, taskId);
      if (missing.length && !runnablePlanLeaves(plan,scope).length) throw new Error('PLAN_TASK_DEPENDENCIES_PENDING: ' + missing.join(', '));
      if (!runnablePlanLeaves(plan,scope).length) throw new Error('PLAN_TASK_NOT_RUNNABLE');
    }
    this.state = aggregatePlan({ ...structuredClone(plan), activeTaskId: taskId, status: 'executing' });
    for(const step of scopeLeaves(this.state,this.scope))if(step.workerDraft&&step.status!=='completed')this.unreadWorkerDrafts.add(step.id);
  }
  observe(event: ToolEvent): void {
    if (this.closed || (event.type !== 'tool-call' && event.type !== 'tool-result') || !event.tool || isOwnTool(event.tool)) return;
    // Conservative: all non-Plan tool activity invalidates a previous checkpoint,
    // including tools whose side effects are not reliably classified by a provider.
    this.revision++;
    if (event.callId) {
      if (event.type === 'tool-call') this.pending.add(event.callId);
      else this.pending.delete(event.callId);
    }
  }
  snapshot(): ConversationPlan { return structuredClone(this.state); }
  isFresh(): boolean { return !this.busy && this.pending.size === 0 && this.checkpointRevision === this.revision; }
    close(): void { this.closed = true; }
  async seal(): Promise<void> { this.close(); await this.saving?.catch((): void => undefined); }
    /** The human answer and agent checkpoint share the same persistence lock. */
  async answer(taskId:string, questionId:string, answer:string):Promise<ConversationPlan> {
    if(this.closed||this.busy)throw new Error('PLAN_TRY_AGAIN');
    const next=answerPlanQuestion(this.state,taskId,questionId,clean(answer));
    this.busy=true;
    try{
      this.saving=this.persist(next);
      await this.saving;
            this.state=next;
      if(scopeLeaves(next,this.scope).some(step=>step.id===taskId))this.unreadAnswers.add(taskId);
      this.revision++;
      return this.snapshot();
    }finally{this.busy=false;this.saving=undefined;}
  }
  private projection(offset = 0, limit = 50): ConversationPlan & { page: { offset: number; total: number; nextOffset: number | null }; progress: { done: number; total: number } } {
    const projected = projectPlanForScope(this.snapshot(), this.scope);
    return { ...projected, planning: projected.planning ? {...projected.planning,documents:undefined} : undefined, steps: projected.steps.slice(offset, offset + limit).map(step=>({...step,workerDraft:undefined as ConversationPlan['steps'][number]['workerDraft'],workerDraftAvailable:Boolean(step.workerDraft)})),
      page: { offset, total: projected.steps.length, nextOffset: offset + limit < projected.steps.length ? offset + limit : null },
      progress: planProgress(this.state, this.scope) };
  }
  async call(raw: unknown): Promise<ConversationPlan & { context?: {phaseId:string;content:string}; schedule?:PlanSchedule;workerReport?:PlanWorkerDraft & {taskId:string} }> {
    if (this.closed) throw new Error('PLAN_RUN_CLOSED');
    const input = planToolSchema.parse(raw);
        if (input.operation === 'status') {
      const result=this.projection(input.offset,input.limit);
      for(const step of result.steps)if(step.question?.answer)this.unreadAnswers.delete(step.id);
      return result;
    }
        if(input.operation==='schedule')return {...this.projection(0,1),schedule:schedulePlan(this.state,this.scope,input)};
        if(input.operation==='worker_report'){
      const step=projectPlanForScope(this.snapshot(),this.scope).steps.find(item=>item.id===input.taskId);
      if(!step?.workerDraft)throw new Error('PLAN_WORKER_REPORT_NOT_FOUND');
      this.unreadWorkerDrafts.delete(step.id);
      return {...this.projection(0,1),workerReport:{taskId:step.id,...step.workerDraft}};
    }
    if (input.operation === 'context') {
      const context = this.state.planning?.documents?.find(doc=>doc.phaseId===input.phaseId);
      if (!context || typeof context.phaseId !== 'string' || typeof context.content !== 'string') throw new Error('PLAN_CONTEXT_NOT_FOUND');
      return {...this.projection(0,1),context:{phaseId:context.phaseId,content:context.content}};
    }
    if (this.busy || this.pending.size) throw new Error('PLAN_WAIT_FOR_TOOL_RESULTS');
        const taskId = this.scope.mode === 'task' ? this.scope.taskId : undefined;
    const allowed = new Set(scopeLeaves(this.state, this.scope).map(step => step.id));
    const leaves = planLeafIds(this.state);
    if (taskId && (!input.steps.length || input.steps.some(step => !allowed.has(step.id)))) throw new Error('PLAN_TASK_SCOPE_VIOLATION');
    const ids = new Set<string>();
    for (const step of input.steps) {
      if (ids.has(step.id) || !leaves.has(step.id)) throw new Error('PLAN_STEP_INVALID');
            const previous=this.state.steps.find(item=>item.id===step.id)!;
      if(previous.retryRequired)throw new Error('PLAN_EXPLICIT_RETRY_REQUIRED');
      if (previous.status==='waiting_user') throw new Error('PLAN_USER_ANSWER_REQUIRED');
      if(this.unreadAnswers.has(step.id))throw new Error('PLAN_READ_USER_ANSWER_FIRST');
      if (previous.status==='completed' && step.status!=='completed') throw new Error('PLAN_COMPLETED_TASK_IMMUTABLE');
      if ((step.status==='waiting_user') !== Boolean(step.question)) throw new Error('PLAN_QUESTION_REQUIRED');
      if ((step.status==='blocked') !== Boolean(step.blockedReason)) throw new Error('PLAN_BLOCKER_REQUIRED');
      ids.add(step.id);
      if(step.status==='completed'&&this.unreadWorkerDrafts.has(step.id))throw new Error('PLAN_READ_WORKER_DRAFT_FIRST');
      if (step.status === 'completed' && !step.evidence?.trim()) throw new Error('PLAN_EVIDENCE_REQUIRED');
    }
    const at = this.revision;
    const next: ConversationPlan = aggregatePlan({
      ...this.state,
      steps: this.state.steps.map(step => {
        const update = input.steps.find(item => item.id === step.id);
                return update ? { ...step, status: update.status, fileChecks:step.status==='completed'&&update.status==='completed'?step.fileChecks:undefined, evidence: update.evidence ? clean(update.evidence) : undefined,
          blockedReason:update.blockedReason ? clean(update.blockedReason) : undefined,
          question:update.question ? {id:randomUUID(),question:clean(update.question.question),reason:clean(update.question.reason),options:update.question.options?.map(clean),recommendation:update.question.recommendation ? clean(update.question.recommendation) : undefined,askedAt:Date.now()} : step.question,
          ...(taskId && input.steps.length === 1 ? { resume: { summary: clean(input.summary), remaining: clean(input.remaining) } } : {}) } : step;
      }),
      checkpoint: { summary: clean(input.summary), remaining: clean(input.remaining), workRevision: at, savedAt: Date.now(), taskId, blocker: input.blocker ? clean(input.blocker) : undefined },
      updatedAt: Date.now(),
    });
        for (const step of scopeLeaves(next, { mode: 'all' })) {
      if (step.status !== 'completed' && !(ids.has(step.id) && ['running','waiting_user'].includes(step.status))) continue;
      const missing = unmetPlanDependencies(next, step.id);
      if (missing.length) throw new Error('PLAN_TASK_DEPENDENCIES_PENDING: ' + missing.join(', '));
    }
    this.busy = true;
    try {
            this.saving = this.persist(next);
      await this.saving;
      this.state = next;
      this.checkpointRevision = at;
            return this.projection();
        } finally { this.busy = false; this.saving = undefined; }
  }
  /** Host evidence: missing or stale checkpoint cannot be treated as successful completion. */
  stopInstruction(): string | undefined {
        const taskId = this.scope.mode === 'task' ? this.scope.taskId : undefined;
    const scopeText = taskId ? 'Only update leaf tasks inside branch ' + taskId + '. Never proceed outside it.' : 'Continue only eligible unfinished tasks within the approved Plan.';
    if(this.unreadAnswers.size)return 'New human answers are saved for tasks '+[...this.unreadAnswers].slice(0,12).join(', ')+'. Read their Plan Tool status pages before updating those tasks. Then checkpoint your work.';
    if (!this.isFresh()) return 'Plan checkpoint is missing or stale. Finish outstanding tool calls and call the Plan tool (mcp__tomny_plan__plan) with operation checkpoint, summary, steps and remaining. ' + scopeText + ' Do not mark unfinished steps completed.';
    const complete = scopeLeaves(this.state, this.scope).every(step => step.status === 'completed');
    const ready=runnablePlanLeaves(this.state,this.scope);
    const paused=scopeLeaves(this.state,this.scope).some(step=>step.status==='waiting_user'||step.status==='blocked');
    if (complete || (paused && !ready.length) || (!paused && this.state.checkpoint?.blocker)) return undefined;
    if (paused && ready.length) return 'Some tasks are waiting for the user or technically blocked. Do not fabricate a response or attempt dependent work. Continue independent eligible tasks: ' + ready.slice(0,8).map(step=>step.id).join(', ') + '. ' + scopeText + ' Checkpoint again before stopping.';
    return 'The chosen execution scope is not finished. ' + scopeText + ' Continue work or checkpoint a concrete blocker if unable to proceed. Save a fresh checkpoint before stopping.';
  }
}
const runs = new Map<string, PlanRun>();
export function bindPlanRun(requestId: string, run: PlanRun): void {
  if (runs.has(requestId)) throw new Error('PLAN_RUN_ALREADY_BOUND');
  runs.set(requestId, run);
}
export const getPlanRun = (requestId: string): PlanRun | undefined => runs.get(requestId);
export function releasePlanRun(requestId: string): void {
  runs.get(requestId)?.close();
  runs.delete(requestId);
}
