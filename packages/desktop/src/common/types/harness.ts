import type { ChatPipelineDefinition } from './pipeline';
import type { HarnessPackageCatalog, HarnessMechanismSlot } from './harnessPackage';

export const HARNESS_AGENT_PREFIX = 'tomny-harness:';
export const DEFAULT_HARNESS_TOOLSET = 'builtin:chat-default';
export const DEFAULT_HARNESS_EXECUTION = 'builtin:tomny';
export type HarnessProfile = {
  schemaVersion: 1;
  id: string;
    name: string;
  /** Optional user-authored routing description; older profiles remain compatible. */
  description?: string;
  revision: number;
  pipeline: ChatPipelineDefinition;
  toolsetId: string;
    executionId: string;
  /** Overrides of native processing contracts, independent of pipeline order. */
  mechanismOverrides?: Partial<Record<HarnessMechanismSlot, string>>;
};
export type HarnessDraft = Pick<HarnessProfile, 'name' | 'description' | 'pipeline' | 'toolsetId' | 'executionId' | 'mechanismOverrides'>;
export type HarnessSelection = { id: string; revision: number };
export const isHarnessAgentKey = (key: string | undefined): boolean => Boolean(key?.startsWith(HARNESS_AGENT_PREFIX));
export const harnessAgentKey = (id: string): string => HARNESS_AGENT_PREFIX + id;
export const mechanismAvailable = (catalog: HarnessPackageCatalog | undefined, slot: string, id: string): boolean =>
  slot === 'builtin:rtk-knowledge'
    ? Boolean(catalog?.stages?.some(stage => stage.id === id && stage.replaces === slot && stage.phase === 'retrieve'))
    : Boolean(catalog?.mechanisms?.some(item => item.id === id && item.slot === slot));

/** The logical pipeline stays unchanged; only the implementation reference is resolved for execution. */
export function materializeHarnessPipeline(profile: Pick<HarnessDraft, 'pipeline' | 'mechanismOverrides'>, catalog: HarnessPackageCatalog): ChatPipelineDefinition {
    const replacements = profile.mechanismOverrides ?? {};
  for (const [slot, id] of Object.entries(replacements)) {
    if (!mechanismAvailable(catalog, slot, id)) throw new Error('HARNESS_MECHANISM_UNAVAILABLE');
  }
  return { ...profile.pipeline, stages: profile.pipeline.stages.map(stage => {
    const id = stage.stageRegistryId === 'builtin:rtk-knowledge' ? replacements['builtin:rtk-knowledge'] : undefined;
    return id ? { ...stage, stageRegistryId: id } : stage;
  }) };
}

export const isRunnableHarness = (profile: Pick<HarnessDraft, 'toolsetId' | 'executionId'> & Partial<Pick<HarnessDraft, 'pipeline' | 'mechanismOverrides'>>, catalog?: HarnessPackageCatalog): boolean =>
    Boolean((profile.toolsetId === DEFAULT_HARNESS_TOOLSET || catalog?.toolsets.some(item => item.id === profile.toolsetId)) && (profile.executionId === DEFAULT_HARNESS_EXECUTION || catalog?.executions.some(item => item.id === profile.executionId)) && (!profile.mechanismOverrides?.['builtin:model-response'] || profile.executionId !== DEFAULT_HARNESS_EXECUTION) && Object.entries(profile.mechanismOverrides ?? {}).every(([slot, id]) => mechanismAvailable(catalog, slot, id)) && (!profile.pipeline?.enabled || profile.pipeline.stages.every(stage => !stage.enabled || !stage.stageRegistryId.startsWith('harness-stage:') || catalog?.stages?.some(item => item.id === stage.stageRegistryId && item.phase === stage.phase))));
