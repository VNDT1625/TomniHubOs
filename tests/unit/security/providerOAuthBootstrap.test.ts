import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => 'C:/tmp/tomny'), getVersion: vi.fn(() => '1.0.0') },
  shell: { openExternal: vi.fn() },
}));

import {
  createConfiguredProviderOAuthClients,
  createProviderOAuthRuntime,
  OPENAI_PROVIDER_ID,
  providerOAuthConfiguration,
} from '@process/services/security/providerExecution/providerOAuthBootstrap';

describe('configured provider OAuth bootstrap', () => {
  const originalClientId = process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID;
  const originalNousClientId = process.env.TOMNY_NOUS_OAUTH_CLIENT_ID;
  const googleKeys = [
    'TOMNY_GOOGLE_OAUTH_CLIENT_ID',
    'TOMNY_GOOGLE_OAUTH_CLIENT_SECRET',
    'TOMNY_GOOGLE_QUOTA_PROJECT',
  ] as const;
  const previousGoogle = googleKeys.map((k) => process.env[k]);

  afterEach(() => {
    if (originalClientId === undefined) delete process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID;
    else process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID = originalClientId;
    if (originalNousClientId === undefined) delete process.env.TOMNY_NOUS_OAUTH_CLIENT_ID;
    else process.env.TOMNY_NOUS_OAUTH_CLIENT_ID = originalNousClientId;
    googleKeys.forEach((k, i) => {
      if (previousGoogle[i] === undefined) delete process.env[k];
      else process.env[k] = previousGoogle[i];
    });
  });

  it('requires separate provider-approved CodeBuddy browser registrations', () => {
    const suffixes = ['_OAUTH_APPROVED', '_OAUTH_PLATFORM', '_OAUTH_STATE_URL', '_OAUTH_POLL_URL'] as const;
    const prefixes = ['TOMNY_CODEBUDDY_CN', 'TOMNY_CODEBUDDY_INTL'];
    const keys = prefixes.flatMap((p) => suffixes.map((s) => p + s));
    const old = keys.map((k) => process.env[k]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      keys.forEach((k) => delete process.env[k]);
      const missing = createConfiguredProviderOAuthClients(account);
      expect(missing.get('codebuddy-cn-oauth:one')).toBeUndefined();
      expect(missing.get('codebuddy-intl-oauth:one')).toBeUndefined();
      for (const [i, prefix] of prefixes.entries()) {
        const origin = i === 0 ? 'https://copilot.tencent.com' : 'https://www.codebuddy.ai';
        const id = i === 0 ? 'codebuddy-cn-oauth' : 'codebuddy-intl-oauth';
        process.env[prefix + suffixes[0]] = '1';
        process.env[prefix + suffixes[1]] = 'tomny-approved';
        process.env[prefix + suffixes[2]] = origin + '/v2/test/state';
        process.env[prefix + suffixes[3]] = origin + '/v2/test/poll';
        const clients = createConfiguredProviderOAuthClients(account);
        expect(clients.get(id + ':one')).toBeDefined();
        expect(clients.get(id + ':two')).not.toBe(clients.get(id + ':one'));
        if (i === 0) expect(clients.get('codebuddy-intl-oauth:one')).toBeUndefined();
      }
    } finally {
      keys.forEach((k, i) => {
        if (old[i] === undefined) delete process.env[k];
        else process.env[k] = old[i];
      });
    }
  });
  it('only enables GLM for an approved Tomny client type and a dedicated key name', () => {
    const keys = [
      'TOMNY_GLM_PROJECT_APPROVED',
      'TOMNY_GLM_APPROVED_CLIENT_TYPE',
      'TOMNY_GLM_PROJECT_KEY_NAME',
    ] as const;
    const old = keys.map((k) => process.env[k]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      keys.forEach((k) => delete process.env[k]);
      expect(createConfiguredProviderOAuthClients(account).get('glm-oauth:one')).toBeUndefined();
      process.env[keys[0]] = '1';
      process.env[keys[1]] = 'zcode';
      process.env[keys[2]] = 'tomny-project';
      expect(createConfiguredProviderOAuthClients(account).get('glm-oauth:one')).toBeUndefined();
      process.env[keys[1]] = 'tomny-approved';
      const clients = createConfiguredProviderOAuthClients(account);
      expect(clients.get('glm-oauth:one')).toBeDefined();
      expect(clients.get('glm-oauth:two')).not.toBe(clients.get('glm-oauth:one'));
    } finally {
      keys.forEach((k, i) => {
        if (old[i] === undefined) delete process.env[k];
        else process.env[k] = old[i];
      });
    }
  });
  it('does not register an OAuth client without a Tomny-owned client ID', () => {
    delete process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID;
    const clients = createConfiguredProviderOAuthClients({ requireOnlineSession: vi.fn() } as never);
    expect(clients.get(OPENAI_PROVIDER_ID)).toBeUndefined();
    expect(clients.get('openai-oauth:account-1')).toBeUndefined();
    expect(clients.get('cline-oauth:account-1')).toBeDefined();
    expect(clients.get('cline-oauth:account-2')).not.toBe(clients.get('cline-oauth:account-1'));
    expect(providerOAuthConfiguration().find((p) => p.id === 'cline')?.configured).toBe(true);
    expect(clients.get('openrouter-oauth:account-1')).toBeDefined();
    expect(clients.get('openrouter-oauth:account-2')).not.toBe(clients.get('openrouter-oauth:account-1'));
  });

  it('requires a registered Nous OAuth client and isolates each account', () => {
    delete process.env.TOMNY_NOUS_OAUTH_CLIENT_ID;
    const session = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    expect(createConfiguredProviderOAuthClients(session).get('nous-oauth:one')).toBeUndefined();
    process.env.TOMNY_NOUS_OAUTH_CLIENT_ID = 'tomny-test-client';
    const clients = createConfiguredProviderOAuthClients(session);
    const first = clients.get('nous-oauth:one');
    expect(first).toBeDefined();
    expect(clients.get('nous-oauth:one')).toBe(first);
    expect(clients.get('nous-oauth:two')).not.toBe(first);
  });
  it('registers Google Gemini and Vertex as isolated clients only with approved configuration', () => {
    googleKeys.forEach((k) => delete process.env[k]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    expect(createConfiguredProviderOAuthClients(account).get('gemini-api-oauth:one')).toBeUndefined();
    process.env.TOMNY_GOOGLE_OAUTH_CLIENT_ID = 'test-client';
    delete process.env.TOMNY_GOOGLE_OAUTH_CLIENT_SECRET;
    process.env.TOMNY_GOOGLE_QUOTA_PROJECT = 'tomny-test-project';
    const clients = createConfiguredProviderOAuthClients(account);
    const gemini = clients.get('gemini-api-oauth:one');
    expect(gemini).toBeDefined();
    expect(providerOAuthConfiguration().find((p) => p.id === 'gemini-api')).toMatchObject({
      configured: true,
      clientSource: 'env',
      clientIdHint: 'test…ient',
    });
    expect(providerOAuthConfiguration().find((p) => p.id === 'gemini-api')).not.toHaveProperty('hasClientSecret');
    expect(clients.get('gemini-api-oauth:one')).toBe(gemini);
    expect(clients.get('gemini-api-oauth:two')).not.toBe(gemini);
    expect(clients.get('vertex-ai-oauth:one')).toBeDefined();
    expect(clients.get('vertex-ai-oauth:one')).not.toBe(gemini);
  });
  it('reports conditional xAI, MiniMax and Kilo registration without revealing credentials', () => {
    const cases = [
      ['xai', 'xai-oauth', 'TOMNY_XAI_OAUTH_CLIENT_ID', 'test-xai'],
      ['minimax-code', 'minimax-code-oauth', 'TOMNY_MINIMAX_CN_OAUTH_CLIENT_ID', 'test-cn'],
      ['minimax-code-global', 'minimax-code-global-oauth', 'TOMNY_MINIMAX_GLOBAL_OAUTH_CLIENT_ID', 'test-global'],
      ['kilocode', 'kilocode-oauth', 'TOMNY_KILO_DEVICE_AUTH_ENABLED', '1'],
    ] as const;
    const old = cases.map((c) => process.env[c[2]]);
    const session = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      for (const [, , key] of cases) delete process.env[key];
      const absent = createConfiguredProviderOAuthClients(session);
      for (const [kind, prefix] of cases) {
        expect(providerOAuthConfiguration().find((p) => p.id === kind)?.configured).toBe(false);
        expect(absent.get(prefix + ':one')).toBeUndefined();
      }
      for (const [, , key, value] of cases) process.env[key] = value;
      const clients = createConfiguredProviderOAuthClients(session);
      for (const [kind, prefix] of cases) {
        expect(providerOAuthConfiguration().find((p) => p.id === kind)?.configured).toBe(true);
        const one = clients.get(prefix + ':one');
        expect(one).toBeDefined();
        expect(clients.get(prefix + ':two')).not.toBe(one);
      }
      expect(JSON.stringify(providerOAuthConfiguration())).not.toContain('test-xai');
    } finally {
      cases.forEach((c, i) => {
        if (old[i] === undefined) delete process.env[c[2]];
        else process.env[c[2]] = old[i];
      });
    }
  });
  it('registers Kimi and Muse independently only with their own approved client configurations', () => {
    const cases = [
      ['kimi', 'kimi-oauth', 'TOMNY_KIMI_OAUTH_CLIENT_ID'],
      ['muse', 'muse-oauth', 'TOMNY_MUSE_OAUTH_CLIENT_ID'],
    ] as const;
    const old = cases.map((c) => process.env[c[2]]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      cases.forEach((c) => delete process.env[c[2]]);
      const absent = createConfiguredProviderOAuthClients(account);
      cases.forEach(([kind, prefix]) => {
        expect(absent.get(prefix + ':one')).toBeUndefined();
        expect(providerOAuthConfiguration().find((p) => p.id === kind)?.configured).toBe(false);
      });
      cases.forEach((c) => (process.env[c[2]] = 'test-app-client'));
      const clients = createConfiguredProviderOAuthClients(account);
      cases.forEach(([kind, prefix]) => {
        const first = clients.get(prefix + ':one');
        expect(first).toBeDefined();
        expect(clients.get(prefix + ':two')).not.toBe(first);
        expect(providerOAuthConfiguration().find((p) => p.id === kind)?.configured).toBe(true);
      });
    } finally {
      cases.forEach((c, i) => {
        if (old[i] === undefined) delete process.env[c[2]];
        else process.env[c[2]] = old[i];
      });
    }
  });
  it('enables GitHub and Kimchi only with independent provider-approved configuration', () => {
    const keys = ['TOMNY_GITHUB_OAUTH_CLIENT_ID', 'TOMNY_KIMCHI_BROWSER_AUTH_ENABLED'] as const;
    const old = keys.map((key) => process.env[key]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      keys.forEach((key) => delete process.env[key]);
      const disabled = createConfiguredProviderOAuthClients(account);
      expect(disabled.get('github-copilot-oauth:one')).toBeUndefined();
      expect(disabled.get('kimchi-oauth:one')).toBeUndefined();
      process.env[keys[0]] = 'tomny-app-client';
      process.env[keys[1]] = '1';
      const enabled = createConfiguredProviderOAuthClients(account);
      for (const prefix of ['github-copilot-oauth', 'kimchi-oauth']) {
        expect(enabled.get(prefix + ':one')).toBeDefined();
        expect(enabled.get(prefix + ':two')).not.toBe(enabled.get(prefix + ':one'));
      }
      expect(providerOAuthConfiguration().find((p) => p.id === 'github')?.configured).toBe(true);
      expect(providerOAuthConfiguration().find((p) => p.id === 'kimchi')?.configured).toBe(true);
    } finally {
      keys.forEach((key, index) => {
        if (old[index] === undefined) delete process.env[key];
        else process.env[key] = old[index];
      });
    }
  });
  it('keeps Grok CLI authorization separate from public xAI API authorization', () => {
    const keys = ['TOMNY_GROK_CLI_OAUTH_CLIENT_ID', 'TOMNY_GROK_CLI_APPROVED'] as const;
    const old = keys.map((k) => process.env[k]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      keys.forEach((k) => delete process.env[k]);
      expect(createConfiguredProviderOAuthClients(account).get('grok-cli-oauth:one')).toBeUndefined();
      process.env[keys[0]] = 'approved-app';
      expect(createConfiguredProviderOAuthClients(account).get('grok-cli-oauth:one')).toBeUndefined();
      process.env[keys[1]] = '1';
      const clients = createConfiguredProviderOAuthClients(account);
      expect(clients.get('grok-cli-oauth:one')).toBeDefined();
      expect(clients.get('grok-cli-oauth:two')).not.toBe(clients.get('grok-cli-oauth:one'));
      expect(providerOAuthConfiguration().find((p) => p.id === 'grok-cli')?.configured).toBe(true);
    } finally {
      keys.forEach((k, i) => {
        if (old[i] === undefined) delete process.env[k];
        else process.env[k] = old[i];
      });
    }
  });
  it('loads user-owned Grok CLI client IDs from the protected config vault and evicts edited or cleared clients', async () => {
    const records = new Map<string, { kind: 'grok-cli'; clientId: string }>();
    const clientConfigVault = {
      list: vi.fn(async () => [...records.values()]),
      save: vi.fn(async (config: { kind: 'grok-cli'; clientId: string }) => { records.set(config.kind, config); }),
      remove: vi.fn(async (kind: 'grok-cli') => { records.delete(kind); }),
    };
    const session = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    const runtime = createProviderOAuthRuntime(session, { clientConfigVault: clientConfigVault as never });

    expect(runtime.clients.get('grok-cli-oauth:one')).toBeUndefined();
    expect((await runtime.configuration()).find((p) => p.id === 'grok-cli')?.configured).toBe(false);

    await runtime.saveClientConfig({ providerId: 'grok-cli', clientId: 'user-grok-client-123' });
    const first = runtime.clients.get('grok-cli-oauth:one');
    expect(first).toBeDefined();
    expect(await runtime.configuration()).toContainEqual({
      providerId: 'grok-cli',
      id: 'grok-cli',
      configured: true,
      source: 'saved',
      maskedClientId: 'user…-123',
      clientSource: 'user',
      clientIdHint: 'user…-123',
    });
    expect(JSON.stringify(await runtime.configuration())).not.toContain('user-grok-client-123');

    await runtime.saveClientConfig({ providerId: 'grok-cli', clientId: 'updated-grok-client-456' });
    const updated = runtime.clients.get('grok-cli-oauth:one');
    expect(updated).toBeDefined();
    expect(updated).not.toBe(first);
    expect(await runtime.configuration()).toContainEqual({
      providerId: 'grok-cli',
      id: 'grok-cli',
      configured: true,
      source: 'saved',
      maskedClientId: 'upda…-456',
      clientSource: 'user',
      clientIdHint: 'upda…-456',
    });

    await runtime.clearClientConfig('grok-cli');
    expect(runtime.clients.get('grok-cli-oauth:one')).toBeUndefined();
    expect((await runtime.configuration()).find((p) => p.id === 'grok-cli')?.configured).toBe(false);
  });

  it('requires approved iFlow registration and ClinePass opt-in and isolates account clients', () => {
    const keys = [
      'TOMNY_IFLOW_OAUTH_CLIENT_ID',
      'TOMNY_IFLOW_OAUTH_CLIENT_SECRET',
      'TOMNY_CLINEPASS_OAUTH_ENABLED',
    ] as const;
    const old = keys.map((k) => process.env[k]);
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never;
    try {
      keys.forEach((k) => delete process.env[k]);
      const absent = createConfiguredProviderOAuthClients(account);
      expect(absent.get('iflow-oauth:one')).toBeUndefined();
      expect(absent.get('clinepass-oauth:one')).toBeUndefined();
      process.env[keys[0]] = 'test-app-client';
      expect(createConfiguredProviderOAuthClients(account).get('iflow-oauth:one')).toBeUndefined();
      process.env[keys[1]] = 'test-app-secret';
      process.env[keys[2]] = '1';
      const clients = createConfiguredProviderOAuthClients(account);
      for (const prefix of ['iflow-oauth', 'clinepass-oauth']) {
        expect(clients.get(prefix + ':one')).toBeDefined();
        expect(clients.get(prefix + ':two')).not.toBe(clients.get(prefix + ':one'));
      }
      expect(clients.get('clinepass-oauth:one')).not.toBe(clients.get('cline-oauth:one'));
    } finally {
      keys.forEach((k, i) => {
        if (old[i] === undefined) delete process.env[k];
        else process.env[k] = old[i];
      });
    }
  });
  it('registers only the configured provider identity when a client ID is supplied', () => {
    process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID = 'tomny-client-id';
    const clients = createConfiguredProviderOAuthClients({ requireOnlineSession: vi.fn() } as never);
    expect([...clients.keys()]).toEqual([OPENAI_PROVIDER_ID]);
    const first = clients.get('openai-oauth:account-1');
    expect(first).toBeDefined();
    expect(clients.get('openai-oauth:account-1')).toBe(first);
    expect(clients.get('openai-oauth:account-2')).not.toBe(first);
    expect(clients.get('unregistered-provider')).toBeUndefined();
  });

  it('restores a personal registration before the first model lookup and falls back to default only after clear', async () => {
    process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID = 'deployment-default-0000';
    const records = new Map([
      ['codex', { kind: 'codex' as const, clientId: 'personal-client-1234' }],
    ]);
    const configVault = {
      list: vi.fn(async () => [...records.values()]),
      save: vi.fn(),
      remove: vi.fn(async (kind: string) => { records.delete(kind); }),
    };
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor-a' })) } as never;
    const runtime = createProviderOAuthRuntime(account, { clientConfigVault: configVault });
    const coldDefault = runtime.clients.get('openai-oauth:account-1');
    expect(coldDefault).toBeDefined();
    await runtime.ensureLoaded();
    const personal = runtime.clients.get('openai-oauth:account-1');
    expect(personal).toBeDefined();
    expect(personal).not.toBe(coldDefault);
    expect((await runtime.configuration()).find((p) => p.id === 'codex')).toMatchObject({
      source: 'saved',
      maskedClientId: 'pers…1234',
    });
    expect(JSON.stringify(await runtime.configuration())).not.toContain('personal-client-1234');
    await runtime.clearClientConfig('codex');
    expect(runtime.clients.get('openai-oauth:account-1')).not.toBe(personal);
    expect((await runtime.configuration()).find((p) => p.id === 'codex')).toMatchObject({
      source: 'default',
      maskedClientId: 'depl…0000',
    });
  });
  it('resolves Gemini credential and personal quota project together before any settings screen is opened', async () => {
    process.env.TOMNY_GOOGLE_OAUTH_CLIENT_ID = 'deployment-client-1234';
    process.env.TOMNY_GOOGLE_QUOTA_PROJECT = 'deployment-project';
    const providerId = 'gemini-api-oauth:fixture-1';
    const configVault = {
      list: vi.fn(async () => [{ kind: 'gemini-api' as const, clientId: 'personal-client-1234', quotaProject: 'personal-project' }]),
      save: vi.fn(),
      remove: vi.fn(),
    };
    const tokenVault = {
      load: vi.fn(async () => ({ providerId, accessToken: 'fixture-access-value', expiresAt: Date.now() + 3600_000, scope: 'fixture-scope' })),
      save: vi.fn(),
      remove: vi.fn(),
    };
    const runtime = createProviderOAuthRuntime(
      { requireOnlineSession: () => ({ accountId: 'actor-a' }) } as never,
      { clientConfigVault: configVault, tokenVault }
    );
    await expect(runtime.resolveModelCredential(providerId)).resolves.toEqual({
      credential: 'fixture-access-value',
      googleQuotaProject: 'personal-project',
    });
    expect(tokenVault.load).toHaveBeenCalledWith(providerId);
  });
  it('returns only the active account registration and rejects a retained client after account switch', async () => {
    delete process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID;
    let actor = 'actor-a';
    const configVault = {
      list: vi.fn(async () => actor === 'actor-a'
        ? [{ kind: 'codex' as const, clientId: 'personal-client-1234' }]
        : []),
      save: vi.fn(),
      remove: vi.fn(),
    };
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: actor })) } as never;
    const runtime = createProviderOAuthRuntime(account, { clientConfigVault: configVault });
    await runtime.ensureLoaded();
    const personal = runtime.clients.get('openai-oauth:account-1')!;
    expect(personal).toBeDefined();
    actor = 'actor-b';
    await runtime.ensureLoaded();
    expect(runtime.clients.get('openai-oauth:account-1')).toBeUndefined();
    await expect(personal.status()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect((await runtime.configuration()).find((p) => p.id === 'codex')?.source).toBe('missing');
  });
  it('restores user-owned client registrations for every provider exposing Client ID configuration', async () => {
    const { OAUTH_PROVIDER_CATALOG, providerOAuthClientFields } = await import('@/common/models/providerOAuthCatalog');
    const presets = OAUTH_PROVIDER_CATALOG.filter((p) => providerOAuthClientFields(p.id));
    expect(presets).toHaveLength(13);
    const entries = presets.map((p) => {
      const fields = providerOAuthClientFields(p.id)!;
      return {
        kind: p.id,
        clientId: 'personal-' + p.id + '-1234',
        ...(fields.clientSecret === 'required' ? { clientSecret: 'fixture-secret' } : {}),
        ...(fields.quotaProject ? { quotaProject: 'test-project-123' } : {}),
      };
    });
    const configVault = { list: vi.fn(async () => entries), save: vi.fn(), remove: vi.fn() };
    const runtime = createProviderOAuthRuntime(
      { requireOnlineSession: () => ({ accountId: 'actor-a' }) } as never,
      { clientConfigVault: configVault }
    );
    await runtime.ensureLoaded();
    const config = await runtime.configuration();
    for (const p of presets) {
      expect(config.find((c) => c.providerId === p.id)).toMatchObject({ configured: true, source: 'saved' });
      expect(runtime.clients.get(p.prefix + ':fixture-1')).toBeDefined();
    }
    expect(JSON.stringify(config)).not.toContain('fixture-secret');
    for (const entry of entries) expect(JSON.stringify(config)).not.toContain(entry.clientId);
  });
  it('supports per-provider user-supplied OAuth client IDs in the encrypted runtime store', async () => {
    delete process.env.TOMNY_OPENAI_OAUTH_CLIENT_ID;
    let stored: Array<{ kind: string; clientId: string; clientSecret?: string; quotaProject?: string; scope?: string }> = [];
    const clientConfigVault = {
      list: vi.fn(async () => stored as never),
      save: vi.fn(async (cfg: { kind: string; clientId: string; clientSecret?: string; quotaProject?: string; scope?: string }) => {
        stored = [...stored.filter((c) => c.kind !== cfg.kind), cfg];
      }),
      remove: vi.fn(async (kind: string) => {
        stored = stored.filter((c) => c.kind !== kind);
      }),
    };
    const account = { requireOnlineSession: vi.fn(() => ({ accountId: 'actor-1' })) } as never;
    const runtime = createProviderOAuthRuntime(account, { clientConfigVault });
    expect(runtime.clients.get('openai-oauth:u1')).toBeUndefined();

    const afterSave = await runtime.saveClientConfig({ providerId: 'codex', clientId: 'app_user_12345678' });
    const codexCfg = afterSave.find((c) => c.id === 'codex');
    expect(codexCfg?.configured).toBe(true);
    expect(codexCfg?.clientSource).toBe('user');
    expect(codexCfg?.clientIdHint).toBe('app_…5678');
    expect(runtime.clients.get('openai-oauth:u1')).toBeDefined();

    await expect(runtime.saveClientConfig({ providerId: 'cline', clientId: 'nope' })).rejects.toThrow(
      'PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED'
    );
    const { providerOAuthClientFields } = await import('@/common/models/providerOAuthCatalog');
    expect(providerOAuthClientFields('grok-cli')).toEqual({});
    // GLM uses the approved project-token registration, not a generic OAuth client ID.
    expect(providerOAuthClientFields('glm')).toBeUndefined();
    await expect(runtime.saveClientConfig({ providerId: 'glm', clientId: 'not-a-glm-client' })).rejects.toThrow(
      'PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED'
    );
    await expect(
      runtime.saveClientConfig({ providerId: 'gemini-api', clientId: 'id', clientSecret: 'sec', quotaProject: 'Bad!' })
    ).rejects.toThrow('PROVIDER_OAUTH_PROJECT_INVALID');

    const afterClear = await runtime.clearClientConfig('codex');
    expect(afterClear.find((c) => c.id === 'codex')?.configured).toBe(false);
    expect(runtime.clients.get('openai-oauth:u1')).toBeUndefined();
  });
});
