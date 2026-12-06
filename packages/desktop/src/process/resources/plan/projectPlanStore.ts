import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile, rm, opendir, open } from 'node:fs/promises';
import { z } from 'zod';
import path from 'node:path';
import type { ConversationPlan } from '@/common/chat/slash/planCommand';
import { PLAN_TASK_ID, aggregatePlan, validatePlanDependencies } from '@/common/chat/slash/planTree';
import { taskExecutionSchema, workerDraftSchema } from '@/common/chat/slash/planScheduler';
import { parsePlanMarkdown, renderPlanMarkdown } from '@/common/chat/slash/planMarkdown';
import { BUILTIN_STRATEGIES, planPlanningSchema, strategyIdSchema, strategySchema, type PlanningStrategy } from '@/common/chat/slash/planStrategy';
import { canonicalRoot, checkRoot, resolveExisting, isNodeError } from '@process/resources/explorer/pathGuard';
import { redactCheckpointText } from '@process/experimentalCore/sessionCheckpointStore';

const uuid = z.string().uuid();
const planSchema = z.object({
  version: z.literal(1), projectPlanId: uuid, planning: planPlanningSchema.optional(), phaseApprovals:z.record(z.string(),z.number().finite()).optional(), requireReview:z.boolean().optional(), verification:z.object({reviewedAt:z.number().finite(),accepted:z.boolean(),note:z.string().max(2400)}).strict().optional(), goal: z.string().trim().min(1).max(2000),
  revision: z.number().int().positive(), updatedAt: z.number().finite().nonnegative(),
  status: z.enum(['drafting','awaiting_approval','approved','executing','awaiting_verification','completed','failed','rejected','interrupted']),
    activeTaskId: z.string().regex(PLAN_TASK_ID).optional(),
  steps: z.array(z.object({ id: z.string().regex(PLAN_TASK_ID), title: z.string().trim().min(1).max(240),
    status: z.enum(['pending','running','waiting_user','blocked','completed','failed','skipped']), question:z.object({id:uuid,question:z.string().max(1000),reason:z.string().max(1000),options:z.array(z.string().max(300)).max(6).optional(),recommendation:z.string().max(1000).optional(),askedAt:z.number().finite(),answer:z.string().max(2400).optional(),answeredAt:z.number().finite().optional()}).strict().optional(), blockedReason:z.string().max(1000).optional(), retryRequired:z.boolean().optional(), evidence: z.string().max(1000).optional(),
    fileChecks:z.array(z.object({path:z.string().max(2048),sha256:z.string().regex(/^[a-f0-9]{64}$/u),bytes:z.number().int().nonnegative().max(2097152),checkedAt:z.number().finite().nonnegative(),passedChecks:z.array(z.enum(['nonempty','json_object','json_array'])).max(3).optional()}).strict()).max(40).optional(), workerUsage:z.object({totalTokens:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),inputTokens:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),outputTokens:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()}).strict().optional(), workerDraft:workerDraftSchema.optional(), execution:taskExecutionSchema.optional(), dependsOn: z.array(z.string().regex(PLAN_TASK_ID)).optional(), criteria: z.array(z.string().trim().min(1).max(240)).max(4).optional(),
    resume: z.object({ summary: z.string().max(2400), remaining: z.string().max(1600) }).strict().optional() }).strict()),
  successCriteria: z.array(z.string().trim().min(1).max(240)).max(8),
  checkpoint: z.object({ summary: z.string().max(2400), remaining: z.string().max(1600),
    workRevision: z.number().int().nonnegative(), savedAt: z.number().finite().nonnegative(), taskId: z.string().regex(PLAN_TASK_ID).optional(), blocker: z.string().max(1000).optional() }).strict().optional(),
  error: z.string().max(1600).optional(),
}).strict().refine(plan => validatePlanDependencies(plan as ConversationPlan) && (!plan.activeTaskId || plan.steps.some(step => step.id === plan.activeTaskId)) && (!plan.checkpoint?.taskId || plan.steps.some(step => step.id === plan.checkpoint?.taskId)));
export type PlanBlockCheck = (workspace: string, relativePath: string) => Promise<boolean>;

const MAX_PLAN_BYTES = 2 * 1024 * 1024;
type Root = Awaited<ReturnType<typeof canonicalRoot>>;

/** Portable project definition plus state. Legacy flat JSON is read but never deleted. */
export class ProjectPlanStore {
  constructor(private readonly blocked?: PlanBlockCheck) {}
  private async assertAllowed(root: Root, relative: string): Promise<void> {
    if (await this.blocked?.(root.path, relative)) throw new Error('PLAN_PATH_BLOCKED');
  }
  private async readText(root: Root, relative: string): Promise<string> {
    await this.assertAllowed(root, relative);
    const entry = await resolveExisting(root, relative);
    if (!entry.info.isFile() || entry.info.nlink !== 1 || entry.info.size > MAX_PLAN_BYTES) throw new Error('PLAN_PATH_INVALID');
    const handle = await open(entry.path, 'r');
    try {
      const actual = await handle.stat();
      if (actual.dev !== entry.info.dev || actual.ino !== entry.info.ino || actual.size > MAX_PLAN_BYTES) throw new Error('PLAN_PATH_INVALID');
      const buffer = Buffer.alloc(actual.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== actual.size) throw new Error('PLAN_FILE_CHANGED');
      return buffer.subarray(0, offset).toString('utf8');
    } finally { await handle.close(); }
  }
  private sanitize(plan: ConversationPlan): ConversationPlan {
    return aggregatePlan({ ...plan, goal: redactCheckpointText(plan.goal), verification:plan.verification ? {...plan.verification,note:redactCheckpointText(plan.verification.note)} : undefined,
      planning: plan.planning ? { ...plan.planning,
        strategy: plan.planning.strategy ? { ...plan.planning.strategy, title: redactCheckpointText(plan.planning.strategy.title),
          phases: plan.planning.strategy.phases.map(phase => ({...phase,title:redactCheckpointText(phase.title),instruction:redactCheckpointText(phase.instruction)})) } : undefined,
        documents: plan.planning.documents?.map(doc => ({...doc,content:redactCheckpointText(doc.content)})) } : undefined,
      steps: plan.steps.map(step => ({ ...step, title: redactCheckpointText(step.title), evidence: step.evidence ? redactCheckpointText(step.evidence) : undefined,
        workerDraft:step.workerDraft ? {...step.workerDraft,content:redactCheckpointText(step.workerDraft.content)} : undefined, execution:step.execution ? {...step.execution,capabilities:step.execution.capabilities.map(redactCheckpointText),deliverables:step.execution.deliverables.map(redactCheckpointText)} : undefined, criteria: step.criteria?.map(redactCheckpointText), blockedReason:step.blockedReason ? redactCheckpointText(step.blockedReason) : undefined, question:step.question ? {...step.question,question:redactCheckpointText(step.question.question),reason:redactCheckpointText(step.question.reason),options:step.question.options?.map(redactCheckpointText),recommendation:step.question.recommendation ? redactCheckpointText(step.question.recommendation) : undefined,answer:step.question.answer ? redactCheckpointText(step.question.answer) : undefined} : undefined, resume: step.resume ? { summary: redactCheckpointText(step.resume.summary), remaining: redactCheckpointText(step.resume.remaining) } : undefined })),
      successCriteria: plan.successCriteria.map(redactCheckpointText),
      checkpoint: plan.checkpoint ? { ...plan.checkpoint, summary: redactCheckpointText(plan.checkpoint.summary), remaining: redactCheckpointText(plan.checkpoint.remaining), blocker: plan.checkpoint.blocker ? redactCheckpointText(plan.checkpoint.blocker) : undefined } : undefined,
      error: plan.error ? redactCheckpointText(plan.error) : undefined });
  }
  async read(workspace: string, id: string): Promise<ConversationPlan> {
    if (!uuid.safeParse(id).success) throw new Error('PLAN_ID_INVALID');
    const root = await canonicalRoot(workspace);
    const dir = '.tomny/plans/' + id;
    await this.assertAllowed(root, dir);
    let legacy = false;
    try {
      if (!(await resolveExisting(root, dir)).info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error;
      legacy = true;
    }
    const plan = planSchema.parse(JSON.parse(await this.readText(root, legacy ? dir + '.json' : dir + '/state.json'))) as ConversationPlan;
    if (plan.projectPlanId !== id) throw new Error('PLAN_ID_INVALID');
    if (legacy) return this.sanitize(plan);
    const definition = parsePlanMarkdown(await this.readText(root, dir + '/plan.md'));
        if (renderPlanMarkdown(definition) !== renderPlanMarkdown(plan)) throw new Error('PLAN_DEFINITION_CHANGED');
    if (definition.planning?.mode === 'advanced' && definition.planning.documents) {
      if (await this.readText(root,dir+'/goal.md') !== '# Goal\n\n'+definition.goal+'\n') throw new Error('PLAN_CONTEXT_CHANGED');
      for (const doc of definition.planning.documents) {
        if (await this.readText(root,dir+'/context/'+doc.phaseId+'.md') !== doc.content+'\n') throw new Error('PLAN_CONTEXT_CHANGED');
      }
    }
    const stateById = new Map(plan.steps.map(step => [step.id, step]));
    return this.sanitize({ ...plan, ...definition, steps: definition.steps.map(step => ({ ...stateById.get(step.id)!, ...step })) });
  }
  /** Repo contents are not authorization. Compare the definition to Main's approved snapshot. */
  async assertDefinition(workspace: string, plan: ConversationPlan): Promise<ConversationPlan | undefined> {
    if (!plan.projectPlanId) return;
    const saved = await this.read(workspace, plan.projectPlanId);
    if (renderPlanMarkdown(saved) !== renderPlanMarkdown(this.sanitize(plan))) throw new Error('PLAN_DEFINITION_CHANGED');
    return saved;
  }
    /** Final acceptance is based on Main's current approved snapshot, never imported progress.
   * Check approved output rules and the last recorded receipt for each file.
   * This is a point-in-time integrity check, not a semantic test or a persistent file lock. */
  async verifyFinalOutputs(workspace:string,plan:ConversationPlan):Promise<void>{
    const root=await canonicalRoot(workspace);
    const {verifyWorkerFile}=await import('./planMeshWorker');
    const latest=new Map<string,{taskId:string;receipt:NonNullable<ConversationPlan['steps'][number]['fileChecks']>[number]}>();
    let count=0;
    for(const step of plan.steps){
      if(step.status!=='completed')continue;
      for(const receipt of step.fileChecks??[]){
        if(++count>256)throw new Error('PLAN_FINAL_CHECK_LIMIT');
        const key=receipt.path.replaceAll('\\','/').toLowerCase();
        const previous=latest.get(key);
        if(!previous||receipt.checkedAt>=previous.receipt.checkedAt)latest.set(key,{taskId:step.id,receipt});
      }
    }
    for(const {taskId,receipt} of latest.values()){
      await this.assertAllowed(root,receipt.path);
      const current=await verifyWorkerFile(root.path,plan,taskId,receipt.path);
      if(current.sha256!==receipt.sha256||current.bytes!==receipt.bytes)throw new Error('PLAN_FINAL_OUTPUT_CHANGED: '+receipt.path);
    }
    for(const step of plan.steps){
      if(step.status!=='completed')continue;
      const paths=new Set((step.execution?.outputChecks??[]).map(check=>check.key.slice(10)));
      for(const relative of paths){
        if(++count>256)throw new Error('PLAN_FINAL_CHECK_LIMIT');
        await this.assertAllowed(root,relative);
        // Works for lead-created outputs too; no worker receipt is manufactured.
        await verifyWorkerFile(root.path,plan,step.id,relative);
      }
    }
  }
  async list(workspace: string): Promise<ConversationPlan[]> {
    const root = await canonicalRoot(workspace);
    if (await this.blocked?.(root.path, '.tomny/plans')) return [];
    let directory;
    try { directory = await resolveExisting(root, '.tomny/plans'); }
    catch (error) { if (isNodeError(error, 'ENOENT')) return []; throw error; }
    if (!directory.info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
    const plans: ConversationPlan[] = [];
    const ids = new Set<string>();
    let visited = 0;
    for await (const entry of await opendir(directory.path)) {
      if (++visited > 256) break;
      const id = entry.isDirectory() ? entry.name : entry.isFile() && entry.name.endsWith('.json') ? entry.name.slice(0,-5) : '';
      if (!uuid.safeParse(id).success || ids.has(id)) continue;
      ids.add(id);
      try { plans.push(await this.read(workspace,id)); } catch { /* Invalid or blocked entries are not executable. */ }
    }
    return plans.sort((a,b) => b.updatedAt-a.updatedAt).slice(0,30);
  }
  private async writeAtomic(root: Root, relative: string, data: string): Promise<void> {
    if (Buffer.byteLength(data, 'utf8') > MAX_PLAN_BYTES) throw new Error('PLAN_TOO_LARGE');
    await this.assertAllowed(root,relative);
    const parent = await resolveExisting(root,path.dirname(relative));
    try {
      const existing = await resolveExisting(root,relative);
      if (!existing.info.isFile() || existing.info.nlink !== 1) throw new Error('PLAN_PATH_INVALID');
    } catch (error) { if (!isNodeError(error,'ENOENT')) throw error; }
    const temp = path.join(parent.path,'.plan-' + randomUUID() + '.tmp');
    try {
      await writeFile(temp,data,{encoding:'utf8',flag:'wx'});
      await this.assertAllowed(root,relative);
      const current = await resolveExisting(root,path.dirname(relative));
      if (current.info.dev !== parent.info.dev || current.info.ino !== parent.info.ino) throw new Error('PLAN_PATH_CHANGED');
      await rename(temp,path.join(root.path,relative));
    } finally { await rm(temp,{force:true}).catch((): void => undefined); }
  }
    private async ensureDirectory(root: Root, relative: string): Promise<void> {
    await this.assertAllowed(root,relative);
    try {
      if (!(await resolveExisting(root,relative)).info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
    } catch (error) {
      if (!isNodeError(error,'ENOENT')) throw error;
      await checkRoot(root);
      if (relative.includes('/')) await resolveExisting(root,path.dirname(relative));
      try { await mkdir(path.join(root.path,relative)); }
      catch (mkdirError) { if (!isNodeError(mkdirError,'EEXIST')) throw mkdirError; }
      if (!(await resolveExisting(root,relative)).info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
    }
  }
  async readStrategy(workspace: string, id: string): Promise<PlanningStrategy> {
    if (!strategyIdSchema.safeParse(id).success) throw new Error('PLAN_STRATEGY_INVALID');
    const root = await canonicalRoot(workspace);
    const strategy = strategySchema.parse(JSON.parse(await this.readText(root,'.tomny/planning-strategies/'+id+'.json')));
    if (strategy.id !== id) throw new Error('PLAN_STRATEGY_INVALID');
    return strategy;
  }
  async listStrategies(workspace: string): Promise<PlanningStrategy[]> {
    const root = await canonicalRoot(workspace);
    const dir = '.tomny/planning-strategies';
    if (await this.blocked?.(root.path,dir)) return [];
    let entry;
    try { entry = await resolveExisting(root,dir); }
    catch (error) { if (isNodeError(error,'ENOENT')) return []; throw error; }
    if (!entry.info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
    const results: PlanningStrategy[] = [];
    let scanned=0;
    for await (const file of await opendir(entry.path)) {
      if (++scanned>256) break;
      if (!file.isFile() || !file.name.endsWith('.json')) continue;
      const id=file.name.slice(0,-5);
      if (BUILTIN_STRATEGIES.some(s=>s.id===id)) continue;
      try { results.push(await this.readStrategy(workspace,id)); } catch { /* invalid entries not offered */ }
    }
    return results;
  }
  async saveStrategy(workspace: string, raw: unknown): Promise<PlanningStrategy> {
    const parsed = strategySchema.parse(raw);
    if (BUILTIN_STRATEGIES.some(s=>s.id===parsed.id)) throw new Error('PLAN_STRATEGY_RESERVED');
    const safe = strategySchema.parse({...parsed,title:redactCheckpointText(parsed.title),
      phases:parsed.phases.map(phase=>({...phase,title:redactCheckpointText(phase.title),instruction:redactCheckpointText(phase.instruction)}))});
    const root=await canonicalRoot(workspace);
    await this.ensureDirectory(root,'.tomny');
    await this.ensureDirectory(root,'.tomny/planning-strategies');
    await this.writeAtomic(root,'.tomny/planning-strategies/'+safe.id+'.json',JSON.stringify(safe,null,2));
    return safe;
  }
  async save(workspace: string, plan: ConversationPlan): Promise<void> {
    const id = plan.projectPlanId;
    if (!id || !uuid.safeParse(id).success) throw new Error('PLAN_ID_INVALID');
    const root = await canonicalRoot(workspace);
    const dir = '.tomny/plans/' + id;
    const safe = planSchema.parse(this.sanitize(plan)) as ConversationPlan;
    const markdown = renderPlanMarkdown(safe);
    const state = JSON.stringify(safe,null,2);
    if (Buffer.byteLength(markdown,'utf8') > MAX_PLAN_BYTES || Buffer.byteLength(state,'utf8') > MAX_PLAN_BYTES) throw new Error('PLAN_TOO_LARGE');
    for (const relative of ['.tomny','.tomny/plans',dir]) {
      await this.assertAllowed(root,relative);
      try {
        if (!(await resolveExisting(root,relative)).info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
      } catch (error) {
        if (!isNodeError(error,'ENOENT')) throw error;
        await checkRoot(root);
        if (relative.includes('/')) await resolveExisting(root,path.dirname(relative));
        try { await mkdir(path.join(root.path,relative)); }
        catch (mkdirError) { if (!isNodeError(mkdirError,'EEXIST')) throw mkdirError; }
        if (!(await resolveExisting(root,relative)).info.isDirectory()) throw new Error('PLAN_PATH_INVALID');
      }
    }
    // Immutable approved definition. Repeated checkpoints only update state.
    try {
      const existing = await this.readText(root,dir + '/plan.md');
      if (renderPlanMarkdown(parsePlanMarkdown(existing)) !== markdown) throw new Error('PLAN_DEFINITION_CHANGED');
    } catch (error) {
      if (!isNodeError(error,'ENOENT')) throw error;
      await this.writeAtomic(root,dir + '/plan.md',markdown);
    }
        if (safe.planning?.mode === 'advanced' && safe.planning.documents) {
      await this.ensureDirectory(root,dir+'/context');
      const mirrors = [{path:dir+'/goal.md',content:'# Goal\n\n'+safe.goal+'\n'},
        ...safe.planning.documents.map(doc=>({path:dir+'/context/'+doc.phaseId+'.md',content:doc.content+'\n'}))];
      for (const mirror of mirrors) {
        try {
          const current=await this.readText(root,mirror.path);
          if (current!==mirror.content) throw new Error('PLAN_CONTEXT_CHANGED');
        } catch (error) {
          if (!isNodeError(error,'ENOENT')) throw error;
          await this.writeAtomic(root,mirror.path,mirror.content);
        }
      }
    }
    await this.writeAtomic(root,dir + '/state.json',state);
  }
}
