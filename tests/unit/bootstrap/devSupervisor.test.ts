import {describe,it,expect,vi} from 'vitest';
import {restartDecision,runSupervisor} from '../../../scripts/dev/desktop-supervisor.mjs';
describe('Dev Desktop supervisor policy',()=>{
 it('restarts ordinary closes and crashes with bounded backoff, but respects intentional exit',()=>{
  expect(restartDecision({intentional:false,stopping:false,failures:0,runtimeMs:100})).toEqual({restart:true,failures:1,delayMs:1000});
  expect(restartDecision({intentional:false,stopping:false,failures:3,runtimeMs:100}).restart).toBe(false);
  expect(restartDecision({intentional:false,stopping:false,failures:3,runtimeMs:120000}).failures).toBe(1);
  expect(restartDecision({intentional:true,stopping:false,failures:0,runtimeMs:100}).restart).toBe(false);
  expect(restartDecision({intentional:false,stopping:true,failures:0,runtimeMs:100}).restart).toBe(false);
 });
 it('never spawns a duplicate after confirmation; only a single launch is awaited',async()=>{
  const launch=vi.fn(async()=>{}),cleanup=vi.fn(async()=>{}),wait=vi.fn(async()=>{});
  const hasStop=vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await runSupervisor({launch,hasStop,cleanup,wait,now:()=>0,report:vi.fn()});
  expect(launch).toHaveBeenCalledTimes(2);expect(cleanup).toHaveBeenCalledTimes(2);expect(wait).toHaveBeenCalledTimes(1);
 });
 it('stops after three rapid relaunches',async()=>{
  const launch=vi.fn(async()=>{throw Error('fixture crash')});
  await runSupervisor({launch,hasStop:async()=>false,cleanup:async()=>{},wait:async()=>{},now:()=>0,report:vi.fn()});
  expect(launch).toHaveBeenCalledTimes(4);
 });
});