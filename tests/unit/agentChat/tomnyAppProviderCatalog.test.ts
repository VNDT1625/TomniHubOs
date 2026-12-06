import { describe, expect, it } from 'vitest';
import { createInternalCoreModelLeases } from '../../../packages/desktop/src/process/tomnigateway/internalCoreModelLease';
import { formatGatewayModelId } from '../../../packages/desktop/src/common/models/gatewayModelId';
import {
  appProviderEnvironment,
  appProviderModels,
  tomnyModelArgs,
} from '../../../packages/desktop/src/process/experimentalCore/adapters/tomnyCoreAdapter';

describe('Tomny app provider catalog', () => {
  it('routes an OAuth model via a scoped local lease without exporting the upstream credential', async () => {
    const provider = {
      id: 'chatgpt-oauth:fixture',
      platform: 'chatgpt-oauth',
      name: 'OpenAI',
      base_url: 'https://api.openai.com/v1/responses',
      api_key: '',
      auth_type: 'oauth' as const,
      models: ['fixture-model'],
      enabled: true,
    };
    const source = { list: async () => [provider], get: async () => provider };
    const selection = appProviderModels([provider])[0].key;
    const registry = createInternalCoreModelLeases(() => 'actor');
    const lease = registry.issue(provider.id, 'fixture-model', 'http://127.0.0.1:32123/v1');
    await expect(appProviderEnvironment(selection, source, {})).rejects.toThrow('TOMNY_OAUTH_CORE_ROUTE_UNAVAILABLE');
    const env = await appProviderEnvironment(selection, source, {}, lease);
    expect(env.MODEL).toBe(formatGatewayModelId(provider.id, 'fixture-model'));
    expect(env.BASE_URL).toBe('http://127.0.0.1:32123/v1');
    expect(env.API_KEY).toBe(lease.credential);
    await expect(registry.resolveCredential(lease.credential)).resolves.toMatchObject({ allowedModels: [env.MODEL] });
    lease.release();
    await expect(registry.resolveCredential(lease.credential)).resolves.toBeUndefined();
  });
  it('revokes a core model lease after an account switch and rejects remote URLs', async () => {
    let actor = 'a';
    const registry = createInternalCoreModelLeases(() => actor);
    expect(() => registry.issue('oauth:a', 'model', 'https://example.test/v1')).toThrow();
    const lease = registry.issue('oauth:a', 'model', 'http://127.0.0.1:32123/v1');
    actor = 'b';
    await expect(registry.resolveCredential(lease.credential)).resolves.toBeUndefined();
    actor = 'a';
    await expect(registry.getConsumer(lease.consumerId)).resolves.toBeUndefined();
  });
  it('uses enabled models from app settings and does not expose secrets as CLI arguments', () => {
    const models = appProviderModels([
      {
        id: 'provider:one',
        platform: 'openai',
        name: 'App API',
        base_url: 'https://example.test/v1',
        api_key: 'secret',
        models: ['gpt-5.6', 'disabled'],
        model_enabled: { disabled: false },
        enabled: true,
      },
    ]);
    expect(models).toEqual([
      expect.objectContaining({
        modelId: 'gpt-5.6',
        label: 'gpt-5.6 (App API)',
        providerId: 'provider:one',
        isDefault: true,
      }),
    ]);
    expect(tomnyModelArgs(models[0]?.key)).toEqual([]);
  });

  it('passes an app-provider child only OS execution primitives and its selected credential', async () => {
    const environment = await appProviderEnvironment(
      'app-provider:provider%3Aone:gpt-5.6',
      {
        list: async () => [],
        get: async () => ({
          id: 'provider:one',
          platform: 'openai',
          name: 'App API',
          base_url: 'https://example.test/v1',
          api_key: 'selected-provider-secret\nunused-rotation-key',
          models: ['gpt-5.6'],
        }),
      },
      {
        PATH: 'C:\\Windows\\System32',
        SystemRoot: 'C:\\Windows',
        HTTP_PROXY: 'http://proxy.invalid:8080',
        AWS_SECRET_ACCESS_KEY: 'unrelated-cloud-secret',
        TOMNI_INTERNAL_TOKEN: 'unrelated-app-secret',
      }
    );

    expect(environment).toMatchObject({
      PATH: 'C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
      PROVIDER: 'openai',
      MODEL: 'gpt-5.6',
      API_KEY: 'selected-provider-secret',
      BASE_URL: 'https://example.test/v1',
    });
    expect(environment).not.toHaveProperty('HTTP_PROXY');
    expect(environment).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
    expect(environment).not.toHaveProperty('TOMNI_INTERNAL_TOKEN');
  });
});
