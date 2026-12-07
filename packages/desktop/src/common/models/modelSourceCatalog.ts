export type ModelSourceKind = 'api-key' | 'oauth' | 'local' | 'tomny-hosted';
export type ModelSourceConnectionStatus = 'connected' | 'disconnected' | 'not-ready' | 'error';
export type ModelCapabilities = Readonly<{ thinking: boolean; vision: boolean; tools: boolean }>;
export type UnifiedModelRecord = Readonly<{
  sourceKind: ModelSourceKind;
  sourceId: string;
  modelId: string;
  displayName: string;
  capabilities: ModelCapabilities;
  connectionStatus: ModelSourceConnectionStatus;
  pricing?: Readonly<{ unit: string; priceTOM: number }>;
}>;

export type ModelSourceListResult = Readonly<{
  sourceKind: ModelSourceKind;
  status: ModelSourceConnectionStatus;
  models: readonly UnifiedModelRecord[];
}>;

export type LocalModelSourceAdapter = Readonly<{
  kind: 'local';
  listModels(): Promise<ModelSourceListResult>;
  selectModel(modelId: string): Promise<Readonly<{ ok: boolean; code?: 'LOCAL_MODEL_SOURCE_NOT_READY' | 'LOCAL_MODEL_NOT_FOUND' }>>;
}>;

export interface LocalModelSourceRuntime {
  listModels(): Promise<ModelSourceListResult>;
  selectModel(modelId: string): Promise<Readonly<{ ok: boolean; code?: 'LOCAL_MODEL_SOURCE_NOT_READY' | 'LOCAL_MODEL_NOT_FOUND' }>>;
}
/** Runtime injected by the Main-owned local library; absent engine remains honestly not-ready. */
export const createLocalModelSourceAdapter = (runtime?: LocalModelSourceRuntime): LocalModelSourceAdapter => ({
  kind: 'local',
  async listModels() {
    if (runtime) return runtime.listModels();
    return { sourceKind: 'local', status: 'not-ready', models: [] };
  },
  async selectModel(modelId) {
    if (runtime) return runtime.selectModel(modelId);
    return { ok: false, code: modelId.trim() ? 'LOCAL_MODEL_SOURCE_NOT_READY' : 'LOCAL_MODEL_NOT_FOUND' };
  },
});

/** Converts both API-key and OAuth saved providers into the same selector record shape. */
export const mapSavedProviderModels = (
  providers: readonly Readonly<{
    id: string;
    name: string;
    auth_type?: string;
    enabled?: boolean;
    connectionStatus?: ModelSourceConnectionStatus;
    models: readonly string[];
  }>[],
  capabilitiesFor: (providerId: string, modelId: string) => ModelCapabilities = () => ({
    thinking: false,
    vision: false,
    tools: false,
  })
): readonly UnifiedModelRecord[] =>
  providers.flatMap((provider) => {
    const sourceKind: ModelSourceKind = provider.auth_type === 'oauth' ? 'oauth' : 'api-key';
    const status: ModelSourceConnectionStatus =
      provider.connectionStatus ?? (provider.enabled === false ? 'disconnected' : 'not-ready');
    return provider.models.map((modelId) => ({
      sourceKind,
      sourceId: provider.id,
      modelId,
      displayName: modelId,
      capabilities: capabilitiesFor(provider.id, modelId),
      connectionStatus: status,
    }));
  });

export const mapHostedModels = (
  sourceId: string,
  models: readonly Readonly<{
    id: string;
    name: string;
    capabilities: ModelCapabilities;
    pricing: Readonly<{ unit: string; priceTOM: number }>;
  }>[]
): readonly UnifiedModelRecord[] =>
  models.map((model) => ({
    sourceKind: 'tomny-hosted',
    sourceId,
    modelId: model.id,
    displayName: model.name,
    capabilities: model.capabilities,
    connectionStatus: 'connected',
    pricing: model.pricing,
  }));

export const mergeUnifiedModelSources = (
  savedProviders: readonly UnifiedModelRecord[],
  hostedModels: readonly UnifiedModelRecord[],
  local: ModelSourceListResult
): readonly UnifiedModelRecord[] => [
  ...savedProviders,
  ...hostedModels,
  ...local.models,
];
