import { describe, expect, it } from 'vitest';
import {
  createLocalModelSourceAdapter,
  mapHostedModels,
  mapSavedProviderModels,
  mergeUnifiedModelSources,
} from '@/common/models/modelSourceCatalog';

describe('unified model source catalog', () => {
  it('normalizes API-key and OAuth providers into one model shape', () => {
    const models = mapSavedProviderModels([
      { id: 'openai-key', name: 'OpenAI', auth_type: 'api-key', connectionStatus: 'connected', models: ['gpt-5'] },
      { id: 'openai-oauth', name: 'OpenAI OAuth', auth_type: 'oauth', connectionStatus: 'connected', models: ['hydrogen'] },
    ], (_providerId, modelId) => ({
      thinking: modelId === 'hydrogen',
      vision: false,
      tools: true,
    }));
    expect(models).toMatchObject([
      { sourceKind: 'api-key', sourceId: 'openai-key', modelId: 'gpt-5', connectionStatus: 'connected' },
      { sourceKind: 'oauth', sourceId: 'openai-oauth', modelId: 'hydrogen', capabilities: { thinking: true } },
    ]);
  });

  it('marks disabled saved providers disconnected without dropping their model identity', () => {
    expect(mapSavedProviderModels([
      { id: 'disabled', name: 'Disabled', enabled: false, models: ['model-a'] },
    ])[0]).toMatchObject({ modelId: 'model-a', connectionStatus: 'disconnected' });
  });

  it('keeps Local as a not-ready adapter until the Local tab is connected', async () => {
    const local = createLocalModelSourceAdapter();
    await expect(local.listModels()).resolves.toEqual({ sourceKind: 'local', status: 'not-ready', models: [] });
    await expect(local.selectModel('local-model')).resolves.toEqual({
      ok: false,
      code: 'LOCAL_MODEL_SOURCE_NOT_READY',
    });
  });

  it('merges hosted models, local models and saved providers through one catalog shape', async () => {
    const saved = mapSavedProviderModels([
      { id: 'key', name: 'BYOK', auth_type: 'api-key', models: ['gpt-5'] },
    ]);
    const hosted = mapHostedModels('tomny', [{
      id: 'hosted-1',
      name: 'Tomny Model',
      capabilities: { thinking: true, vision: true, tools: true },
      pricing: { unit: 'TOM/1K_TOTAL_TOKENS', priceTOM: 0.012345 },
    }]);
    const local = await createLocalModelSourceAdapter().listModels();
    const merged = mergeUnifiedModelSources(saved, hosted, local);
    expect(merged.map((item) => item.sourceKind)).toEqual(['api-key', 'tomny-hosted']);
    expect(merged[1]).toMatchObject({
      modelId: 'hosted-1',
      pricing: { unit: 'TOM/1K_TOTAL_TOKENS', priceTOM: 0.012345 },
    });
  });
});
