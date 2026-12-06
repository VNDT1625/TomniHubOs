import { ipcBridge } from '@/common';
import { unmetPlanDependencies, type ConversationPlan } from '@/common/chat/slash/planCommand';
import { parallelMeshCandidates } from '@/common/chat/slash/planScheduler';
import { phasesApproved } from '@/common/chat/slash/planLifecycle';
import { Play, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { PlanningStrategyPanel } from './PlanningStrategyPanel';
import { planProgress, planLeafIds, parentTaskId, inPlanBranch, runnablePlanLeaves } from '@/common/chat/slash/planTree';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const AgentPlanPanel: React.FC<{ conversationId?: string | null; active: boolean }> = ({ conversationId, active }) => {
  const { t } = useTranslation();
  const k = (key: string, fallback: string): string => t('guid.hubHome.work.' + key, { defaultValue: fallback });
  const [plan, setPlan] = useState<ConversationPlan | null>(null);
  const [plans, setPlans] = useState<ConversationPlan[]>([]);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [visibleLimit, setVisibleLimit] = useState(100);
    const [error, setError] = useState('');
  const [answers,setAnswers] = useState<Record<string,string>>({});
    const [reviewNote,setReviewNote]=useState('');
    const [chooseRunMode,setChooseRunMode]=useState(false);
  const [retryTarget,setRetryTarget]=useState<string>();
  const sequence = useRef(0);
  const refresh = useCallback(async (): Promise<void> => {
    const request = ++sequence.current;
    if (!conversationId) { setPlan(null); setPlans([]); return; }
    try {
      const [current, project] = await Promise.all([
        ipcBridge.conversation.getPlan.invoke({ conversation_id: conversationId }),
        ipcBridge.conversation.listProjectPlans.invoke({ conversation_id: conversationId }),
      ]);
      if (sequence.current === request) { setPlan(current); setPlans(project); }
    } catch { if (sequence.current === request) setError('PLAN_LOAD_FAILED'); }
  }, [conversationId]);
  useEffect(() => {
    if (!active || !conversationId) return;
    setPlan(null); setPlans([]); setError(''); setCollapsed(new Set()); setVisibleLimit(100); setChooseRunMode(false);
    void refresh();
    const off = ipcBridge.conversation.listChanged.on(event => {
      if (event.conversation_id === conversationId) void refresh();
    });
    return () => { sequence.current++; off(); };
  }, [active, conversationId, refresh]);

  const perform = async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'PLAN_ACTION_FAILED'); }
    finally { await refresh(); setBusy(false); }
  };
  const resume = (taskId?: string,parallel=false): void => {
        if (!conversationId) return;
    setChooseRunMode(false);
    void perform(() => ipcBridge.conversation.sendMessage.invoke({ conversation_id: conversationId, input: taskId ? '/plan-run ' + taskId : parallel ? '/plan-run --multi' : '/plan-run' }));
  };
  const decide = (approved: boolean): void => {
    if (!conversationId || !plan || plan.status !== 'awaiting_approval') return;
    void perform(async () => {
      await ipcBridge.conversation.decidePlan.invoke({ conversation_id: conversationId, revision: plan.revision, approved });
            // Approval authorizes the plan; the next explicit click chooses execution scope.
    });
  };
  const adopt = (id: string): void => {
    if (!conversationId) return;
    void perform(() => ipcBridge.conversation.adoptProjectPlan.invoke({ conversation_id: conversationId, plan_id: id }));
  };
  const { done, total } = plan ? planProgress(plan) : { done: 0, total: 0 };
  const leaves = plan ? planLeafIds(plan) : new Set<string>();
  const visible = plan?.steps.filter(step => {
    for (let parent = parentTaskId(step.id); parent; parent = parentTaskId(parent)) if (collapsed.has(parent)) return false;
    return true;
  }) ?? [];
  const toggle = (id: string): void => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
    const canResume = plan && ['approved','interrupted','awaiting_verification'].includes(plan.status);
  const canAnswer=canResume||plan?.status==='executing';
  const nextPhase=plan?.planning?.strategy?.phases.find(phase=>!Object.hasOwn(plan.phaseApprovals??{},phase.id));
  const manage=(action:'approve_phase'|'retry'|'review',target:string,note?:string):void=>{
    if(!conversationId||!plan)return;
    void perform(()=>ipcBridge.conversation.manageProjectPlan.invoke({conversation_id:conversationId,revision:plan.revision,action,target,note}));
  };
  const waiting = plan?.steps.filter(step=>leaves.has(step.id)&&step.status==='waiting_user'&&step.question) ?? [];
  const blocked = plan?.steps.filter(step=>leaves.has(step.id)&&step.status==='blocked') ?? [];
    const ready = plan ? runnablePlanLeaves(plan,{mode:'all'}).length : 0;
    const scheduling=useMemo(()=>{
    if(!chooseRunMode||!plan?.steps.length||!canResume)return null;
    try{return parallelMeshCandidates(plan);}
    catch{return null;}
  },[chooseRunMode,plan,canResume]);
  const requestRunAll=():void=>{
    if(!plan||!canResume||busy||!ready)return;
    try{
      if(parallelMeshCandidates(plan).length>=2){
        setChooseRunMode(true);
        return;
      }
    }catch{
      setError('PLAN_DEPENDENCIES_INVALID');
      return;
    }
    resume();
  };
  const submitAnswer = (taskId:string,questionId:string):void => {
    if (!conversationId || !answers[questionId]?.trim()) return;
    void perform(async()=>{
      await ipcBridge.conversation.answerPlanningQuestion.invoke({conversation_id:conversationId,task_id:taskId,question_id:questionId,answer:answers[questionId]!});
      setAnswers(current=>{const next={...current};delete next[questionId];return next;});
    });
  };
  const canAdopt = !plan || ['completed','rejected','failed'].includes(plan.status);
  const statuses: Record<ConversationPlan['status'], string> = {
    drafting: k('planDrafting', 'Preparing plan'), awaiting_approval: k('planApproval', 'Awaiting approval'),
    approved: k('planApproved', 'Approved'), executing: k('running', 'Running'),
    awaiting_verification: k('planVerification', 'Paused · verification needed'),
    completed: k('planReportedComplete', 'Reported complete by agent'), failed: k('error', 'Failed'),
    rejected: k('planRejected', 'Rejected'), interrupted: k('planInterrupted', 'Interrupted'),
  };
  if (!conversationId) return null;
  return <div className='hub-session-work' data-testid='agent-plan-panel'>
    <div className='hub-session-work-head'><strong>{k('plan','Plan')}</strong>
      <button type='button' className='hub-tab-btn' onClick={() => void refresh()} disabled={busy}>{k('refresh','Refresh')}</button></div>
    {error && <p role='alert' className='hub-inspector-muted'>{k('loadError','Plan operation failed.')} {error}</p>}
        <PlanningStrategyPanel key={conversationId} conversationId={conversationId} disabled={busy || Boolean(plan && !['completed','failed','rejected'].includes(plan.status))} onCreated={()=>void refresh()}/>
    {plan && <>
            <h4>{plan.goal}</h4>
      {plan.planning && <p className='hub-inspector-muted'>{plan.planning.mode==='advanced'?'Advanced Plan':'Quick Plan'}{plan.planning.strategy?' · '+plan.planning.strategy.title:''}</p>}
      {plan.planning?.documents?.map(doc=><details key={doc.phaseId} className='hub-session-change'><summary>{plan.planning?.strategy?.phases.find(phase=>phase.id===doc.phaseId)?.title??doc.phaseId}{Object.hasOwn(plan.phaseApprovals??{},doc.phaseId)?' · '+k('planApproved','Approved'):''}</summary><p className='hub-plan-context-text'>{doc.content}</p>{plan.status==='awaiting_approval'&&nextPhase?.id===doc.phaseId&&<button type='button' className='hub-tab-btn' disabled={busy} onClick={()=>manage('approve_phase',doc.phaseId)}>{k('planApprovePhase','Approve phase')}</button>}</details>)}
      <p className='hub-inspector-muted'>{plan.verification?.accepted?k('planVerified','Accepted by user'):statuses[plan.status]} · {done}/{total}</p>
            {(waiting.length>0||blocked.length>0)&&<p role='status' className='hub-inspector-muted'>{k('planWaitingUser','Waiting for user')}: {waiting.length} · {k('planBlocked','Blocked')}: {blocked.length} · {k('planReady','Ready')}: {ready}</p>}
      {waiting.map(step=>{const question=step.question!;return <div key={question.id} className='hub-plan-strategy-form hub-session-change' data-testid={'plan-question-'+step.id}>
        <strong>{step.id}. {step.title}</strong><p>{question.question}</p><p className='hub-inspector-muted'>{question.reason}</p>
        {question.recommendation&&<p>{k('planRecommendation','Recommendation')}: {question.recommendation}</p>}
        {question.options?.map(option=><button key={option} type='button' className='hub-tab-btn' disabled={busy||!canAnswer} onClick={()=>setAnswers(current=>({...current,[question.id]:option}))}>{option}</button>)}
        <textarea rows={3} maxLength={2400} aria-label={k('planAnswer','Your answer')+': '+step.title} disabled={busy||!canAnswer} value={answers[question.id]??''} onChange={e=>setAnswers(current=>({...current,[question.id]:e.target.value}))}/>
        <button type='button' className='hub-tab-btn' disabled={busy||!canAnswer||!answers[question.id]?.trim()} onClick={()=>submitAnswer(step.id,question.id)}>{k('planSubmitAnswer','Save answer')}</button>
      </div>;})}
                  {total > 0 && <div className='hub-session-work-progress'><progress value={done} max={total}/><span>{Math.round(100 * done / total)}%</span></div>}
      {canResume && <button type='button' className='hub-tab-btn hub-plan-run-all' disabled={busy||ready===0||chooseRunMode} onClick={requestRunAll} data-testid='resume-plan'><Play size={14} /> {k('planResumeAll','Continue entire plan')}</button>}
      {chooseRunMode&&canResume&&<div role='group' aria-label={k('planRunModeQuestion','Run independent tasks with multiple agents?')} className='hub-session-change hub-plan-strategy-form' data-testid='plan-run-mode-choice'>
        {scheduling&&scheduling.length>=2?<>
          <strong>{k('planRunModeQuestion','Run independent tasks with multiple agents?')}</strong>
          <p className='hub-inspector-muted'>{k('planRunModeCandidates','Independent tasks currently eligible:')} {scheduling.length}</p>
          {scheduling.map(id=><p key={id}>{id}. {plan.steps.find(step=>step.id===id)?.title}</p>)}
          <p className='hub-inspector-muted'>{k('planMultiDraftNotice','Up to 3 workers per wave, 4 waves per Run All, with a 48,000 estimated-token admission budget. Actual usage may differ. Workers use approved MTUI file tools and declared public research tools with fresh permission. The lead handles other external actions.')}</p>
          <button type='button' className='hub-tab-btn' disabled={busy} onClick={()=>resume(undefined,true)} data-testid='plan-run-multi'>{k('planRunMulti','Use multiple agents')}</button>
        </>:<p>{k('planRunModeChanged','The plan has changed. Review its current state before running.')}</p>}
        <button type='button' className='hub-tab-btn' disabled={busy||ready===0} onClick={()=>resume()} data-testid='plan-run-single'>{k('planRunSingle','Continue with one agent')}</button>
        <button type='button' className='hub-tab-btn' onClick={()=>setChooseRunMode(false)} data-testid='plan-run-cancel'>{k('planCancel','Cancel')}</button>
      </div>}
      {plan.status === 'executing' && <p className='hub-inspector-muted'>{plan.activeTaskId ? k('planRunningTask','Running only task') + ' ' + plan.activeTaskId : k('planRunningAll','Running entire plan')}</p>}
      {visible.slice(0, visibleLimit).map(step => {
        const branch = !leaves.has(step.id);
        const progress = planProgress(plan, { mode: 'task', taskId: step.id });
        const isActive = plan.status === 'executing' && (!plan.activeTaskId || inPlanBranch(step.id, plan.activeTaskId));
        const missing = unmetPlanDependencies(plan, step.id);
        const runnable = runnablePlanLeaves(plan,{mode:'task',taskId:step.id}).length>0;
        const dependencyHint = !runnable && missing.length ? k('planDependenciesPending','Complete prerequisites first') + ': ' + missing.map(id => plan.steps.find(item => item.id === id)?.title ?? id).join(', ') : '';
        return <div key={step.id} className='hub-plan-task-row' style={{ paddingInlineStart: Math.min(step.id.split('.').length - 1, 6) * 12 }}>
          {branch ? <button type='button' className='hub-tab-btn hub-plan-run-task' onClick={() => toggle(step.id)} aria-expanded={!collapsed.has(step.id)} aria-label={(collapsed.has(step.id) ? k('planExpand','Expand') : k('planCollapse','Collapse')) + ': ' + step.title}>{collapsed.has(step.id) ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</button> : null}
          <details className='hub-session-change' data-testid={'plan-step-' + step.id}>
            <summary><span>{step.id}. {step.title}{branch ? ' (' + progress.done + '/' + progress.total + ')' : ''}</span><small>{progress.total > 0 && progress.done === progress.total ? k('done','Completed') : step.status === 'running' || (isActive && plan.activeTaskId === step.id) ? k('running','Running') : step.status === 'waiting_user' ? k('planWaitingUser','Waiting for user') : step.status === 'blocked' ? k('planBlocked','Blocked') : step.status === 'failed' ? k('error','Failed') : step.status === 'skipped' ? k('planSkipped','Skipped') : k('pending','Pending')}</small></summary>
                        {step.criteria?.map((criterion,i) => <p key={i}>• {criterion}</p>)}
            {step.execution?.resources.map((resource,i)=><p key={i}>{k(resource.access==='read'?'planReadResource':'planWriteResource',resource.access)}: {resource.key}</p>)}
            {step.workerDraft&&<details className='hub-session-change'><summary>{k('planWorkerDraft','Worker draft (not verified)')}</summary><p className='hub-plan-context-text'>{step.workerDraft.content}</p></details>}
            {step.fileChecks?.length ? <details className='hub-session-change'><summary>{k('planFileChecks','Host file readback (not functional validation)')}</summary>{step.fileChecks.map(check=><p key={check.path}>{check.path} · {check.bytes} B · SHA-256 {check.sha256.slice(0,12)}…</p>)}</details>:null}
            {step.execution?.outputChecks?.map((check,i)=><p key={i}>{k('planOutputCheck','Output check')}: {check.key} · {check.kind}</p>)}
            {step.fileChecks?.flatMap(check=>(check.passedChecks??[]).map(kind=><p key={check.path+kind}>{k('planOutputCheckPassed','Output check passed')}: {check.path} · {kind}</p>))}
            {step.workerUsage&&<p>{k('planReportedUsage','Reported worker tokens (last attempt)')}: {step.workerUsage.totalTokens.toLocaleString()}</p>}
            {step.evidence && <p>{step.evidence}</p>}

            {step.resume && <p>{step.resume.remaining}</p>}
            {step.blockedReason && <p>{step.blockedReason}</p>}
            {step.question?.answer && <p>{k('planAnswer','Your answer')}: {step.question.answer}</p>}
                        {dependencyHint && <p className='hub-inspector-muted'>{dependencyHint}</p>}
            {(canResume||plan.status==='completed')&&['completed','blocked','failed','skipped'].includes(step.status)&&<button type='button' className='hub-tab-btn' disabled={busy} onClick={()=>setRetryTarget(step.id)}><RotateCcw size={12}/> {k('planRetry','Retry task')}</button>}
            {retryTarget===step.id&&<div className='hub-plan-strategy-form'><p>{k('planRetryWarning','Retry resets affected tasks and dependent results. Existing files are not reverted.')}</p><button type='button' className='hub-tab-btn' disabled={busy} onClick={()=>{manage('retry',step.id);setRetryTarget(undefined);}}>{k('planConfirmRetry','Confirm retry')}</button><button type='button' className='hub-tab-btn' onClick={()=>setRetryTarget(undefined)}>{k('planCancel','Cancel')}</button></div>}
          </details>
          {canResume && progress.done < progress.total && <button type='button' className='hub-tab-btn hub-plan-run-task' disabled={busy || chooseRunMode || !runnable} title={dependencyHint || (branch ? k('planRunBranch','Run this branch') : k('planRunTask','Run only this task'))} aria-label={(branch ? k('planRunBranch','Run this branch') : k('planRunTask','Run only this task')) + ': ' + step.title} onClick={() => resume(step.id)} data-testid={'run-plan-task-' + step.id}><Play size={14}/></button>}
        </div>;
      })}
      {visible.length > visibleLimit && <button type='button' className='hub-tab-btn' onClick={() => setVisibleLimit(limit => limit + 100)}>{k('planMore','Show more tasks')} ({visible.length - visibleLimit})</button>}
      <h4>{k('planCriteria','Success criteria')}</h4>
      {plan.successCriteria.map((criterion,index) => <p key={index}>• {criterion}</p>)}
      {plan.checkpoint && <details className='hub-session-change' open><summary>{k('planCheckpoint','Last checkpoint')}</summary>
        <p>{plan.checkpoint.summary}</p><p>{k('planRemaining','Remaining')}: {plan.checkpoint.remaining}</p>
      </details>}
            {plan.requireReview&&plan.status==='awaiting_verification'&&total>0&&done===total&&<div className='hub-plan-strategy-form'><strong>{k('planFinalReview','Final acceptance')}</strong><textarea rows={3} maxLength={2400} aria-label={k('planReviewNote','Review evidence / feedback')} value={reviewNote} onChange={e=>setReviewNote(e.target.value)}/><button className='hub-tab-btn' disabled={busy||!reviewNote.trim()} onClick={()=>manage('review','accept',reviewNote)}>{k('planAcceptResult','Accept result')}</button><button className='hub-tab-btn' disabled={busy||!reviewNote.trim()} onClick={()=>manage('review','reject',reviewNote)}>{k('planRequestFix','Request fixes')}</button></div>}
      {plan.verification&&<p>{plan.verification.note}</p>}
      {plan.error && <p role='alert'>{plan.error}</p>}
      {plan.status === 'awaiting_approval' && <div className='flex gap-8px'>
        <button type='button' className='hub-tab-btn' disabled={busy||!phasesApproved(plan)} onClick={() => decide(true)}>{k('planApprove','Approve plan')}</button>
        <button type='button' className='hub-tab-btn' disabled={busy} onClick={() => decide(false)}>{k('planReject','Reject')}</button>
      </div>}
            {plan.checkpoint?.blocker && <p role='status'>{k('planBlocker','Blocker')}: {plan.checkpoint.blocker}</p>}
    </>}
    {plans.some(item => item.projectPlanId !== plan?.projectPlanId) && <><h4>{k('repoPlans','Project plans')}</h4>
      {plans.filter(item => item.projectPlanId !== plan?.projectPlanId).map(item => <details key={item.projectPlanId} className='hub-session-change'><summary>{item.goal}</summary>
        <p className='hub-inspector-muted'>{statuses[item.status]} · {planProgress(item).done}/{planProgress(item).total}</p>
        <button type='button' className='hub-tab-btn' disabled={busy || !canAdopt} onClick={() => item.projectPlanId && adopt(item.projectPlanId)}>{k('planAdopt','Import for approval')}</button>
      </details>)}</>}
    {!plan && plans.length === 0 && <p className='hub-inspector-muted'>{k('noPlan','Use /plan to create a project plan.')}</p>}
  </div>;
};
export default AgentPlanPanel;
