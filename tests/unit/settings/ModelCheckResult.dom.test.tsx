import React from 'react';
import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {ModelCheckResult} from '@/renderer/components/settings/SettingsModal/contents/ModelCheckResult';
import {createModelTestQueue} from '@/renderer/hooks/agent/modelTestQueue';
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(_key:string,opts:{defaultValue:string})=>opts.defaultValue})}));
afterEach(cleanup);
describe('model test result remains visible',()=>{
 it('queues distinct requests sequentially and continues after rejection',async()=>{
  const queue=createModelTestQueue(),order:string[]=[];let release!:()=>void;
  const first=queue.enqueue(async()=>{order.push('first');await new Promise<void>(resolve=>{release=resolve;});throw new Error('failed');});
  const second=queue.enqueue(async()=>{order.push('second');return 'OK';});
  const observed=first.catch(()=>undefined);
  await Promise.resolve();expect(order).toEqual(['first']);
  release();await observed;expect(await second).toBe('OK');expect(order).toEqual(['first','second']);
 });
 it('shows queue state and actual HTTP status',()=>{
  const {rerender}=render(<ModelCheckResult loading queued/>);
  expect(screen.getByRole('status')).toHaveTextContent('Queued');
  rerender(<ModelCheckResult loading={false} observation={{result:{ok:false,code:'PROVIDER_EXECUTION_UPSTREAM_FAILED',upstreamStatus:503},latency:30,checkedAt:0}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('HTTP 503');
 });
 it('shows loading, success and latency immediately, including history save failure',()=>{
  const {rerender}=render(<ModelCheckResult loading/>);
  expect(screen.getByRole('status')).toHaveTextContent('Checking model');
  const observation={result:{ok:true as const,latencyMs:123},latency:123,checkedAt:Date.now()};
  rerender(<ModelCheckResult loading={false} observation={observation}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Connection successful · 123 ms');
  rerender(<ModelCheckResult loading={false} observation={{...observation,saveError:true}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Connection successful · 123 ms');
  expect(screen.getByRole('status')).toHaveTextContent('could not save test history');
 });
 it('displays account denial, provider error and IPC timeout instead of a blank result',()=>{
  const {rerender}=render(<ModelCheckResult loading={false} observation={{result:{ok:false,code:'MODEL_TEST_ACCOUNT_REQUIRED'},latency:1,checkedAt:0}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Sign in to Tomny');
  rerender(<ModelCheckResult loading={false} observation={{result:{ok:false,code:'PROVIDER_EXECUTION_AUTH_FAILED'},latency:2,checkedAt:0}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('401');
  rerender(<ModelCheckResult loading={false} observation={{result:{ok:false,code:'MODEL_TEST_IPC_TIMEOUT'},latency:35000,checkedAt:0}}/>);
  expect(screen.getByRole('status')).toHaveTextContent('35 seconds');
 });
});
