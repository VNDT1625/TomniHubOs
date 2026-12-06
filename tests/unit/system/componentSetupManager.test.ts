import { describe, expect, it, vi } from 'vitest';
import { inspectComponents } from '../../../packages/desktop/src/process/system/componentSetupManager';
import type { ComponentId, ComponentState } from '../../../packages/desktop/src/common/types/platform/componentSetup';

const hardware = async () => ({ packaged: true, ramBytes: 16 * 1024 ** 3, cpuCount: 8, freeDiskBytes: null });
describe('component setup inventory', () => {
  it('distinguishes required artifacts from optional AI and never equates presence with health', async () => {
    const probe = vi.fn((id: ComponentId): ComponentState => ['core', 'cli', 'mtui', 'runtime'].includes(id) ? 'present' : 'missing');
    const snapshot = await inspectComponents({ probe, hardware });
    expect(probe).toHaveBeenCalledTimes(9);
    expect(snapshot.components.filter(x => x.required).map(x => x.id)).toEqual(['core', 'cli', 'mtui', 'runtime']);
    expect(snapshot.components.filter(x => !x.required).every(x => x.state === 'missing')).toBe(true);
    expect(snapshot.components.some(x => x.state === 'ready')).toBe(false);
    expect(snapshot.components).toContainEqual({ id: 'chromium', required: false, state: 'missing' });
  });
  it('isolates missing, disabled and failing probes without hiding other components', async () => {
    const snapshot = await inspectComponents({ hardware, probe: async (id) => {
      if (id === 'laya') throw new Error('model unavailable');
      if (id === 'stt') return 'disabled';
      return id === 'core' ? 'missing' : 'present';
    } });
    expect(snapshot.components).toContainEqual({ id: 'laya', required: false, state: 'unknown' });
    expect(snapshot.components).toContainEqual({ id: 'core', required: true, state: 'missing' });
    expect(snapshot.components).toContainEqual({ id: 'stt', required: false, state: 'disabled' });
  });
  it('bounds a stuck optional probe', async () => {
    vi.useFakeTimers();
    try {
      const job = inspectComponents({ hardware, probe: (id) => id === 'local-llm' ? new Promise<ComponentState>(() => {}) : 'present' });
      await vi.advanceTimersByTimeAsync(2501);
      const snapshot = await job;
      expect(snapshot.components).toContainEqual({ id: 'local-llm', required: false, state: 'unknown' });
    } finally { vi.useRealTimers(); }
  });
});
