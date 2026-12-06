import { describe, expect, it } from 'vitest';
import {
  applyPlanProgress, draftPlan, isPlanRun, parsePlanSlash, parseProposedPlan, planFromExtra,
} from '@/common/chat/slash/planCommand';

describe('approval-gated /plan contract', () => {
  it('only recognizes a leading /plan command with a goal', () => {
    expect(parsePlanSlash('/plan Fix login')).toBe('Fix login');
    expect(parsePlanSlash('/plan')).toBe('');
    expect(parsePlanSlash('Please /plan fix this')).toBeNull();
    expect(parsePlanSlash('/planet test')).toBeNull();
    expect(isPlanRun('/plan-run')).toBe(true);
    expect(isPlanRun('/plan-run extra')).toBe(false);
    expect(isPlanRun('/plan-run 2')).toBe(true);
    expect(isPlanRun('/plan-run --multi')).toBe(true);
    expect(isPlanRun('/plan-run --multi 2')).toBe(false);
    expect(isPlanRun('/plan-run 0')).toBe(false);
    expect(isPlanRun('/plan-run 2 extra')).toBe(false);
  });
  it('normalizes model plan JSON and keeps it waiting for approval', () => {
    const pending = parseProposedPlan(
      '```json\n{"steps":[{"title":"Inspect auth"},{"title":"Add test"}],"successCriteria":["Tests pass"]}\n```',
      draftPlan('Fix login', 2),
    );
    expect(pending.status).toBe('awaiting_approval');
    expect(pending.steps.map((s) => s.id)).toEqual(['1', '2']);
    expect(planFromExtra({ tomny_plan: pending })?.revision).toBe(2);
    expect(pending.steps.every((s) => s.status === 'pending')).toBe(true);
  });
  it('rejects malformed/incomplete plans', () => {
    expect(() => parseProposedPlan('not a plan', draftPlan('Fix login'))).toThrow('PLAN_FORMAT_INVALID');
    expect(() => parseProposedPlan('{"steps":[],"successCriteria":[]}', draftPlan('Fix login'))).toThrow('PLAN_STEPS_INVALID');
    expect(() => draftPlan('')).toThrow('PLAN_GOAL_INVALID');
  });
  it('updates milestones only for an executing, declared plan', () => {
    const planned = parseProposedPlan(
      '{"steps":["Inspect auth","Write test"],"successCriteria":["Test succeeds"]}',
      draftPlan('Fix login'),
    );
    expect(applyPlanProgress(planned, '[[PLAN:1:completed]]')).toBe(planned);
    const running = { ...planned, status: 'executing' as const };
    const changed = applyPlanProgress(running, '[[PLAN:1:running]][[PLAN:1:completed]][[PLAN:2:running]]');
    expect(changed.steps.map((step) => step.status)).toEqual(['completed','running']);
  });
});
