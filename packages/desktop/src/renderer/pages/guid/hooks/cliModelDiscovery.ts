/**
 * Live model discovery from the selected CLI, not an app API-provider catalog.
 * The Main process owns ACP sessions, executable resolution and credentials.
 */
import type { AcpModelInfo } from '../types';

export type NativeCliModel = Readonly<{
  modelId: string;
  label: string;
  isDefault: boolean;
}>;

export type NativeCliModelPorts = Readonly<{
  listTargets: () => Promise<readonly { id: string; available: boolean }[]>;
    listModels: (input: { targetId: string; workspace: string; refresh?: boolean }) => Promise<readonly NativeCliModel[]>;
  defaultWorkspace: () => Promise<string | undefined>;
}>;

export type NativeCliModelResult = Readonly<{
  status: 'ready' | 'unsupported';
  info: AcpModelInfo | null;
}>;

/** Exact IDs from the CLI, with deterministic order and no fabricated 'auto' option. */
export const loadNativeCliModels = async (
  targetId: string,
    workspace: string | undefined,
  ports: NativeCliModelPorts,
  forceRefresh = false
): Promise<NativeCliModelResult> => {
  if (!targetId.trim()) return { status: 'unsupported', info: null };
  const [targets, cwd] = await Promise.all([
    ports.listTargets(),
    workspace?.trim() ? Promise.resolve(workspace.trim()) : ports.defaultWorkspace(),
  ]);
  if (!targets.some((target) => target.id === targetId && target.available) || !cwd?.trim()) {
    return { status: 'unsupported', info: null };
  }
    const models = await ports.listModels({
    targetId, workspace: cwd.trim(), ...(forceRefresh ? { refresh: true } : {}),
  });
    const unique: Array<{ id: string; label: string }> = [];
  const seen = new Set<string>();
  for (const model of models) {
    const id = typeof model.modelId === 'string' ? model.modelId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push({ id, label: model.label?.trim() || id });
  }
  if (!unique.length) return { status: 'unsupported', info: null };
  const defaultModel = models.find((model) => model.isDefault && unique.some((row) => row.id === model.modelId.trim()));
  return {
    status: 'ready',
    info: {
      current_model_id: defaultModel?.modelId.trim() ?? null,
      current_model_label: defaultModel?.label || defaultModel?.modelId || null,
      available_models: unique,
    },
  };
};
