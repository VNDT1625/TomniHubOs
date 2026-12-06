import type { ComponentId, ComponentSetupSnapshot, ComponentState } from '@/common/types/platform/componentSetup';

const COMPONENTS: readonly { id: ComponentId; required: boolean }[] = [
  { id: 'core', required: true },
  { id: 'cli', required: true },
  { id: 'mtui', required: true },
  { id: 'runtime', required: true },
  { id: 'laya', required: false },
  { id: 'local-llm', required: false },
  { id: 'stt', required: false },
    { id: 'tts', required: false },
  { id: 'chromium', required: false },
];
export type ComponentSetupProbes = Readonly<{
  probe: (id: ComponentId) => ComponentState | Promise<ComponentState>;
  hardware: () => Promise<Omit<ComponentSetupSnapshot, 'components'>>;
}>;

/** Independent, bounded read-only probes. Never install, launch AI, grant rights or switch providers. */
export async function inspectComponents(deps: ComponentSetupProbes): Promise<ComponentSetupSnapshot> {
  const components = await Promise.all(COMPONENTS.map(async (component) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const state = await Promise.race([
        Promise.resolve().then(() => deps.probe(component.id)),
        new Promise<ComponentState>((resolve) => { timer = setTimeout(() => resolve('unknown'), 2500); }),
      ]);
      return { ...component, state };
    } catch {
      return { ...component, state: 'unknown' as const };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }));
  const hardware = await deps.hardware();
  return { ...hardware, components };
}
