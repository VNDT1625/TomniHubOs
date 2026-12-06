/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Message } from '@arco-design/web-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type {
  ChatPipelineDefinition,
  ChatPipelineStageRef,
  ChatStageMetadata,
  PipelineRunTrace,
  PipelineSimulationResult,
} from '@/common/types/pipeline';
import {
  builtinStageTextKey,
  defaultStageRefs,
  duplicateStage,
  moveStage,
  newStageRef,
  patchStageConfig,
  pipelineWarnings,
  removeStage,
  setStageEnabled,
  withStages,
  type PipelineWarning,
} from './pipelineUtils';

const SIMULATION_DEBOUNCE_MS = 250;
const PROBE_QUERY = 'Dry-run preflight probe query: ping health check';

export type UsePipelineEditorOptions = Readonly<{
  visible: boolean;
    conversationId?: string;
  harnessId?: string;
    harnessRevision?: number;
  /** Controlled draft: editing must not persist a partial harness revision. */
    draftDefinition?: ChatPipelineDefinition;
  simulationDefinition?: ChatPipelineDefinition | null;
  onDraftChange?: (definition: ChatPipelineDefinition) => void;
  onPipelineUpdated?: (activeCount: number) => void;
}>;

export type PipelineEditor = Readonly<{
  loading: boolean;
  saving: boolean;
  simulating: boolean;
  available: readonly ChatStageMetadata[];
  metaById: ReadonlyMap<string, ChatStageMetadata>;
  definition: ChatPipelineDefinition | null;
  selectedId: string | undefined;
  simulation: PipelineSimulationResult | null;
  lastRun: PipelineRunTrace | null;
  warnings: readonly PipelineWarning[];
  /** The name to show for a stage: a translated name for built-in stages, the package's own otherwise. */
  stageName: (meta: ChatStageMetadata | undefined, registryId: string) => string;
  stageDescription: (meta: ChatStageMetadata | undefined) => string;
  select: (id: string) => void;
  toggle: (id: string, enabled: boolean) => void;
    move: (index: number, delta: -1 | 1) => void;
  moveTo: (from: number, to: number) => void;
  remove: (index: number) => void;
  duplicate: (index: number) => void;
  add: (meta: ChatStageMetadata) => void;
  setConfig: (id: string, patch: Record<string, unknown>) => void;
  reset: () => void;
  save: () => Promise<boolean>;
}>;

export const usePipelineEditor = ({
  visible,
    conversationId,
  harnessId,
    harnessRevision,
    draftDefinition,
  simulationDefinition,
  onDraftChange,
  onPipelineUpdated,
}: UsePipelineEditorOptions): PipelineEditor => {
  const { t } = useTranslation();
  // Callbacks are read through a ref so a re-render (or a language change) never reloads the pipeline
  // and throws away edits that have not been saved yet.
    const latest = useRef({ t, onPipelineUpdated, draftDefinition, onDraftChange });
  latest.current = { t, onPipelineUpdated, draftDefinition, onDraftChange };
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [available, setAvailable] = useState<ChatStageMetadata[]>([]);
    const [internalDefinition, setInternalDefinition] = useState<ChatPipelineDefinition | null>(null);
  const definition = draftDefinition ?? internalDefinition;
  const definitionRef = useRef(definition);
  definitionRef.current = definition;
  const setDefinition = useCallback((next: React.SetStateAction<ChatPipelineDefinition | null>) => {
    if (latest.current.onDraftChange) {
      const updated = typeof next === 'function' ? next(definitionRef.current) : next;
      if (updated) { definitionRef.current = updated; latest.current.onDraftChange(updated); }
    } else setInternalDefinition(next);
  }, []);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [simulation, setSimulation] = useState<PipelineSimulationResult | null>(null);
  const [lastRun, setLastRun] = useState<PipelineRunTrace | null>(null);

    const metaById = useMemo(() => {
    const result = new Map(available.map(meta => [meta.id, meta] as const));
    if (simulationDefinition && definition) {
      for (const stage of definition.stages) {
        const effective = simulationDefinition.stages.find(item => item.id === stage.id);
        const implementation = effective && result.get(effective.stageRegistryId);
        if (implementation && effective?.stageRegistryId !== stage.stageRegistryId) result.set(stage.stageRegistryId, implementation);
      }
    }
    return result;
  }, [available, definition, simulationDefinition]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [stages, loaded, run] = await Promise.all([
        ipcBridge.conversation.getPipelineAvailableStages.invoke(),
                latest.current.draftDefinition ?? ipcBridge.conversation.getPipelineDefinition.invoke({ conversation_id: conversationId, ...(harnessId ? { harness_id: harnessId } : {}) }),
        latest.current.onDraftChange ? Promise.resolve(null) : ipcBridge.conversation.getPipelineLastRun.invoke({ conversation_id: conversationId }),
      ]);
      setAvailable(stages);
            if (!latest.current.onDraftChange) setDefinition(loaded);
      setLastRun(run);
      setSelectedId((current) =>
        loaded.stages.some((stage) => stage.id === current) ? current : loaded.stages[0]?.id
      );
      latest.current.onPipelineUpdated?.(loaded.stages.filter((stage) => stage.enabled).length);
    } catch (error) {
      console.error('[ChatPipelineModal] Load error:', error);
      Message.error(latest.current.t('conversation.pipeline.messages.loadFailed'));
    } finally {
      setLoading(false);
    }
    }, [conversationId, harnessId]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

    // A dry run of the edited chain uses the effective implementation, not just its logical slot.
  const probeDefinition = simulationDefinition === undefined ? definition : simulationDefinition;
  useEffect(() => {
    if (!probeDefinition || !visible) { setSimulation(null); setSimulating(false); return; }
    let cancelled = false;
    setSimulating(true);
    const timer = setTimeout(async () => {
      try {
        const result = await ipcBridge.conversation.simulatePipeline.invoke({
                    definition: probeDefinition,
          probe_query: PROBE_QUERY,
        });
        if (!cancelled) setSimulation(result);
      } catch (error) {
        if (!cancelled) {
          setSimulation({
            success: false,
            totalDurationMs: 0,
            initialContextBytes: 0,
            finalContextBytes: 0,
            addedContextBytes: 0,
            finalQuery: '',
            stageMetrics: [],
            errorMessage: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (!cancelled) setSimulating(false);
      }
    }, SIMULATION_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    }, [probeDefinition, visible]);

  const update = useCallback(
    (build: (stages: readonly ChatPipelineStageRef[]) => ChatPipelineStageRef[]) =>
      setDefinition((current) => (current ? withStages(current, build(current.stages)) : current)),
    []
  );

  const stageName = useCallback(
    (meta: ChatStageMetadata | undefined, registryId: string): string => {
      const key = builtinStageTextKey(registryId);
      if (key) return t(`conversation.pipeline.stageName.${key}`);
      return meta?.displayName ?? registryId;
    },
    [t]
  );

  const stageDescription = useCallback(
    (meta: ChatStageMetadata | undefined): string => {
      const key = meta ? builtinStageTextKey(meta.id) : undefined;
      if (key) return t(`conversation.pipeline.stageDesc.${key}`);
      return meta?.description ?? '';
    },
    [t]
  );

  const warnings = useMemo(
    () => (definition ? pipelineWarnings(definition.stages, metaById) : []),
    [definition, metaById]
  );

  const add = useCallback(
    (meta: ChatStageMetadata) => {
      const ref = newStageRef(meta);
      update((stages) => [...stages, ref]);
      setSelectedId(ref.id);
      Message.success(t('conversation.pipeline.messages.added', { name: stageName(meta, meta.id) }));
    },
    [stageName, t, update]
  );

  const duplicate = useCallback(
    (index: number) => {
      if (!definition) return;
      const next = duplicateStage(definition.stages, index);
      setDefinition(withStages(definition, next));
      setSelectedId(next[index + 1]?.id);
    },
    [definition]
  );

  const remove = useCallback(
    (index: number) => {
      if (!definition) return;
      const next = removeStage(definition.stages, index);
      setDefinition(withStages(definition, next));
      setSelectedId(next[Math.min(index, next.length - 1)]?.id);
    },
    [definition]
  );

  const reset = useCallback(() => {
    if (!definition) return;
    const next = defaultStageRefs(available);
    setDefinition(withStages(definition, next));
    setSelectedId(next[0]?.id);
    Message.info(t('conversation.pipeline.messages.resetDone'));
  }, [available, definition, t]);

  const save = useCallback(async (): Promise<boolean> => {
        if (!definition || latest.current.onDraftChange) return false;
    setSaving(true);
    try {
            const saved = await ipcBridge.conversation.updatePipelineDefinition.invoke({ conversation_id: conversationId, definition, ...(harnessId ? { harness_id: harnessId, harness_revision: harnessRevision } : {}) });
      if (saved !== true) {
        Message.error(t('conversation.pipeline.messages.saveFailed'));
        return false;
      }
      onPipelineUpdated?.(definition.stages.filter((stage) => stage.enabled).length);
      Message.success(t('conversation.pipeline.messages.saved'));
      return true;
    } catch (error) {
      console.error('[ChatPipelineModal] Save error:', error);
      Message.error(t('conversation.pipeline.messages.saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
    }, [conversationId, definition, harnessId, harnessRevision, onPipelineUpdated, t]);

  return {
    loading,
    saving,
    simulating,
    available,
    metaById,
    definition,
    selectedId,
    simulation,
    lastRun,
    warnings,
    stageName,
    stageDescription,
    select: setSelectedId,
    toggle: (id, enabled) => update((stages) => setStageEnabled(stages, id, enabled)),
    move: (index, delta) => {
      update((stages) => moveStage(stages, index, delta));
    },
        moveTo: (from, to) => update((stages) => {
      const next = [...stages];
      if (from < 0 || to < 0 || from >= next.length || to >= next.length || (next[from].phase === 'post_model') !== (next[to].phase === 'post_model')) return next;
      const [stage] = next.splice(from, 1);
      next.splice(to, 0, stage);
      return next;
    }),
    remove,
    duplicate,
    add,
    setConfig: (id, patch) => update((stages) => patchStageConfig(stages, id, patch)),
    reset,
    save,
  };
};
