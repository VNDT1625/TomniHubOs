import {describe,expect,it} from 'vitest';
import {readExecutionTarget,writeExecutionTarget,canSwitchExecutionTarget,requireLocalExecution} from '../../packages/desktop/src/renderer/utils/chat/executionTarget';
describe('chat execution target',()=>{
 it('defaults to Local and persists selection per conversation',()=>{
  const map=new Map<string,string>(),store={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{map.set(key,value);}};
  expect(readExecutionTarget(store,'first')).toBe('local');
  writeExecutionTarget(store,'first','workspace');
  expect(readExecutionTarget(store,'first')).toBe('workspace');
  expect(readExecutionTarget(store,'second')).toBe('local');
  writeExecutionTarget(store,'first','local');
  expect(readExecutionTarget(store,'first')).toBe('local');
 });
 it('locks switching until idle, hydrated, without pending work or confirmation',()=>{
  const state={hydrated:true,running:false,queued:false,recovering:false,confirming:false,goalActive:false,submitting:false};
  expect(canSwitchExecutionTarget(state)).toBe(true);
  expect(canSwitchExecutionTarget({...state,hydrated:false})).toBe(false);
  for(const key of ['running','queued','recovering','confirming','goalActive','submitting'] as const)expect(canSwitchExecutionTarget({...state,[key]:true})).toBe(false);
 });
 it('never falls back to Local when Workspace is selected',()=>{
  expect(()=>requireLocalExecution('workspace')).toThrow('CLOUD_WORKSPACE_RUNTIME_UNAVAILABLE');
  expect(()=>requireLocalExecution('local')).not.toThrow();
 });
});
