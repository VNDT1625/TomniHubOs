import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { BUILTIN_STRATEGIES, strategySchema, type PlanningStrategy } from '@/common/chat/slash/planStrategy';

export function PlanningStrategyPanel({conversationId,disabled,onCreated}: {conversationId:string;disabled:boolean;onCreated:()=>void}): React.JSX.Element {
  const {t}=useTranslation();
  const k=(name:string,fallback:string):string=>t('guid.hubHome.work.'+name,{defaultValue:fallback});
  const [strategies,setStrategies]=useState<PlanningStrategy[]>([...BUILTIN_STRATEGIES]);
  const [mode,setMode]=useState<'quick'|'advanced'>('quick');
  const [selected,setSelected]=useState('');
  const [goal,setGoal]=useState('');
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let alive=true;
    void ipcBridge.conversation.listPlanningStrategies?.invoke({conversation_id:conversationId}).then(items=>{if(alive)setStrategies(items);}).catch(()=>{if(alive)setError('PLAN_STRATEGIES_UNAVAILABLE');});
    return ()=>{alive=false;};
  },[conversationId]);
  const create=async():Promise<void>=>{
    if(!goal.trim()||disabled||busy)return;
    setBusy(true);setError('');
    try{
      await ipcBridge.conversation.sendMessage.invoke({conversation_id:conversationId,input:'/plan --'+mode+(mode==='advanced'&&selected?' --strategy '+selected:'')+' '+goal.trim()});
      setGoal('');onCreated();
    }catch(e){setError(e instanceof Error?e.message:'PLAN_CREATE_FAILED');}
    finally{setBusy(false);}
  };
  const save=async():Promise<void>=>{
    if(disabled||busy)return;
    setBusy(true);setError('');
    try{
      const strategy=strategySchema.parse(JSON.parse(draft));
      const result=await ipcBridge.conversation.savePlanningStrategy.invoke({conversation_id:conversationId,strategy});
      setStrategies(items=>[...items.filter(item=>item.id!==result.id),result]);setSelected(result.id);setMode('advanced');setEditing(false);
    }catch(e){setError(e instanceof Error?e.message:'PLAN_STRATEGY_SAVE_FAILED');}
    finally{setBusy(false);}
  };
  return <details className='hub-session-change' data-testid='planning-strategy-panel'>
    <summary>{k('planNew','New plan / planning strategy')}</summary>
    <div className='hub-plan-strategy-form'>
      <label>{k('planMode','Planning mode')}<select value={mode} onChange={e=>setMode(e.target.value==='advanced'?'advanced':'quick')} disabled={disabled||busy}><option value='quick'>Quick Plan</option><option value='advanced'>Advanced Plan</option></select></label>
      {mode==='advanced'&&<label>{k('planStrategy','Planning strategy')}<select value={selected} onChange={e=>setSelected(e.target.value)} disabled={disabled||busy}><option value=''>{k('planAutoStrategy','Automatic suggestion')}</option>{strategies.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      {mode==='advanced'&&strategies.find(item=>item.id===selected)?.phases.map(phase=><p key={phase.id} className='hub-inspector-muted'>{phase.title}</p>)}
      <textarea aria-label={k('planGoal','Project goal')} maxLength={2000} rows={3} value={goal} onChange={e=>setGoal(e.target.value)} disabled={disabled||busy}/>
      <button type='button' className='hub-tab-btn' disabled={disabled||busy||!goal.trim()} onClick={()=>void create()}>{k('planCreate','Create plan')}</button>
      <button type='button' className='hub-tab-btn' disabled={disabled||busy} onClick={()=>{setEditing(!editing);if(!editing){const existing=strategies.find(item=>item.id===selected);setDraft(JSON.stringify(existing&&!BUILTIN_STRATEGIES.some(item=>item.id===existing.id)?existing:{id:'my-strategy',title:'My strategy',phases:[{id:'analysis',title:'Analysis',instruction:'Define goals, requirements and risks.'},{id:'review',title:'Review',instruction:'Define evidence and success criteria.'}]},null,2));}}}>{k('planCustomStrategy','Create / edit custom strategy')}</button>
      {editing&&<><textarea aria-label={k('planStrategyDefinition','Strategy definition (JSON)')} rows={10} maxLength={16000} value={draft} onChange={e=>setDraft(e.target.value)} disabled={busy||disabled}/><button type='button' className='hub-tab-btn' onClick={()=>void save()} disabled={busy||disabled}>{k('planSaveStrategy','Save strategy')}</button></>}
      {error&&<p role='alert'>{error}</p>}
    </div>
  </details>;
}
