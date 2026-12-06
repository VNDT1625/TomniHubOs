import { describe,expect,it,vi } from 'vitest';
import { choosePlanningStrategy,choosePlanWorkerRole } from '@process/resources/plan/planStrategyDecision';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';
describe('Plan Laya strategy selection',()=>{
  it('chooses a strategy via bounded typed Laya decisions',async()=>{
    const predictor=vi.fn().mockResolvedValueOnce({answers:{workflowChoice:{choice:'creative',confidence:0.95}}}).mockResolvedValueOnce({answers:{workflowChoice:{choice:'document',confidence:0.95}}}) as unknown as LayaPredictor;
    expect((await choosePlanningStrategy('Prepare a project',undefined,predictor)).id).toBe('document');
    expect(predictor).toHaveBeenCalledTimes(2);
  });
    it('selects a scoped worker role and falls back without changing model or permissions',async()=>{
    const step={id:'1',title:'Research sources',status:'pending' as const,execution:{resources:[],capabilities:['research'],deliverables:['sources'],effort:'medium' as const}};
    const signal=new AbortController().signal;
    const predictor=vi.fn(async()=>({answers:{workflowChoice:{choice:'review',confidence:0.95}}})) as unknown as LayaPredictor;
    expect(await choosePlanWorkerRole(step,signal,predictor)).toBe('review');
    const uncertain=vi.fn(async()=>({answers:{workflowChoice:{choice:'review',confidence:0.1}}})) as unknown as LayaPredictor;
    expect(await choosePlanWorkerRole(step,signal,uncertain)).toBe('research');
  });
  it('falls back if unavailable, invalid or uncertain; preserves cancellation',async()=>{
    const low=vi.fn(async()=>({answers:{workflowChoice:{choice:'engineering',confidence:0.1}}})) as unknown as LayaPredictor;
    const unavailable=vi.fn(async()=>{throw new Error('Unavailable');}) as unknown as LayaPredictor;
    expect((await choosePlanningStrategy('backend api',undefined,low)).id).toBe('coding');
    expect((await choosePlanningStrategy('nghien cuu',undefined,unavailable)).id).toBe('research');
    const controller=new AbortController();controller.abort();
    await expect(choosePlanningStrategy('backend',controller.signal,low)).rejects.toThrow();
  });
});
