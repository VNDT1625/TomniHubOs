/** Pure pressure policy. Consume existing monitor samples; no extra probes. */
export type FishingPressure = 'normal' | 'low-motion' | 'paused';
export type PressureSample = { sampledAt: number; cpu: number; memory: number };
export type PressureState = { mode: FishingPressure; hot: number; cool: number; lastSample: number };
export const initialPressure = (): PressureState => ({ mode: 'normal', hot: 0, cool: 0, lastSample: -1 });
export function evaluatePressure(state: PressureState, sample: PressureSample): PressureState {
  const { sampledAt, cpu, memory } = sample;
  if (!Number.isFinite(sampledAt) || sampledAt <= state.lastSample || !Number.isFinite(cpu) || !Number.isFinite(memory) || cpu < 0 || cpu > 100 || memory < 0 || memory > 100) return state;
  const critical = cpu >= 95 || memory >= 95;
  const hot = cpu >= 85 || memory >= 90;
  const cool = cpu < 70 && memory < 80;
  const next = { ...state, lastSample: sampledAt, hot: hot ? Math.min(2, state.hot + 1) : 0, cool: cool ? Math.min(3, state.cool + 1) : 0 };
  if (critical) next.mode = 'paused';
  else if (next.cool >= 3) next.mode = 'normal';
  else if (next.hot >= 2 && state.mode === 'normal') next.mode = 'low-motion';
  return next;
}
