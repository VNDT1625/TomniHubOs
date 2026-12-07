import { describe, expect, it, vi } from 'vitest';

import {
  createProviderDestinationAuthority,
    ProviderDestinationAuthorityError,
  resolveChatDestination,
  resolveProviderModelListDestination,
} from '@process/services/security/providerExecution/providerDestinationAuthority';

describe('ProviderDestinationAuthority', () => {
  it('keeps 9Router-compatible root, /v1 and full URLs consistent with discovery',()=>{
    for(const endpoint of ['http://127.0.0.1:20128','http://127.0.0.1:20128/v1','http://127.0.0.1:20128/v1/']){
      const binding={providerId:'router',version:1,endpoint,isFullUrl:false,platform:'openai'};
      expect(resolveChatDestination(binding)).toBe('http://127.0.0.1:20128/v1/chat/completions');
      expect(resolveProviderModelListDestination(binding)).toBe('http://127.0.0.1:20128/v1/models');
    }
    expect(resolveChatDestination({endpoint:'https://router.example/custom/api',isFullUrl:false,platform:'openai'})).toBe('https://router.example/custom/api/chat/completions');
    expect(resolveChatDestination({endpoint:'https://router.example/custom/chat',isFullUrl:true,platform:'openai'})).toBe('https://router.example/custom/chat');
    expect(resolveChatDestination({endpoint:'http://user:password@127.0.0.1:20128',isFullUrl:false,platform:'openai'})).toContain('user:password@');
    expect(
      resolveProviderModelListDestination({
        providerId: 'openai-oauth:test',
        version: 1,
        endpoint: 'https://chatgpt.com/backend-api/codex/responses',
        isFullUrl: true,
        platform: 'codex',
      })
    ).toBe('https://chatgpt.com/backend-api/codex/models?client_version=0.104.0');
  });
  it('binds destination evidence to the live Main account and saved provider revision', async () => {
    let accountId = 'account-1';
    const source = {
      getDestinationBinding: vi.fn(async () => ({
        providerId: 'provider-1',
        endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
        isFullUrl: true,
        version: 4,
      })),
    };
    const authority = createProviderDestinationAuthority({ actorId: () => accountId, providerStore: source });

    const admission = await authority.admit('provider-1');
    expect(admission).toMatchObject({
      accountId: 'account-1',
      providerId: 'provider-1',
      hostname: '127.0.0.1',
      version: 4,
    });
    await expect(authority.assertCurrent(admission)).resolves.toBeUndefined();

    accountId = 'account-2';
    await expect(authority.assertCurrent(admission)).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
    await expect(authority.admit('provider-1')).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
  });

  it('fails closed after the saved endpoint revision changes or a destination is revoked', async () => {
    let binding = {
      providerId: 'provider-1',
      endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
      isFullUrl: true,
      version: 1,
    };
    const authority = createProviderDestinationAuthority({
      actorId: () => 'account-1',
      providerStore: { getDestinationBinding: vi.fn(async () => binding) },
    });
    const admission = await authority.admit('provider-1');

    binding = { ...binding, endpoint: 'http://127.0.0.1:11435/v1/chat/completions', version: 2 };
    await expect(authority.assertCurrent(admission)).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);

    binding = { ...binding, endpoint: 'http://127.0.0.1:11434/v1/chat/completions', version: 1 };
    authority.revoke(admission);
    await expect(authority.admit('provider-1')).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
  });

  it('admits media only against the saved provider, exact model route and live account', async () => {
    let binding = {
      providerId: 'provider-1',
      endpoint: 'https://api.openai.com/v1',
      isFullUrl: false,
      platform: 'openai',
      version: 1,
    };
    const authority = createProviderDestinationAuthority({
      actorId: () => 'account-1',
      providerStore: { getDestinationBinding: vi.fn(async () => binding) },
    });
    const route = { kind: 'tts' as const, modelId: 'tts-1' };
    const admission = await authority.admit('provider-1', 'media', route);

    expect(admission).toMatchObject({
      purpose: 'media',
      destination: 'https://api.openai.com/v1/audio/speech',
      mediaRoute: route,
    });
    expect(authority.allowsProviderExecution({
      accountId: 'account-1',
      providerId: 'provider-1',
      hostname: 'api.openai.com',
    })).toBe(true);
    await expect(authority.assertCurrent(admission)).resolves.toBeUndefined();
    await expect(authority.admit('provider-1', 'media')).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);

    binding = { ...binding, endpoint: 'https://api.openai.com/v2', version: 2 };
    await expect(authority.assertCurrent(admission)).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
    authority.revoke(admission);
    expect(authority.allowsProviderExecution({
      accountId: 'account-1',
      providerId: 'provider-1',
      hostname: 'api.openai.com',
    })).toBe(false);
  });

  it('denies legacy or missing saved destination evidence', async () => {
    const authority = createProviderDestinationAuthority({
      actorId: () => 'account-1',
      providerStore: { getDestinationBinding: vi.fn(async () => undefined) },
    });

    await expect(authority.admit('provider-1')).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
  });

  it('expires authority evidence instead of turning a saved host into a permanent allowlist', async () => {
    let now = 100;
    const authority = createProviderDestinationAuthority({
      actorId: () => 'account-1',
      now: () => now,
      evidenceTtlMs: 10,
      providerStore: {
        getDestinationBinding: vi.fn(async () => ({
          providerId: 'provider-1',
          endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
          isFullUrl: true,
          version: 1,
        })),
      },
    });
    const admission = await authority.admit('provider-1');

    expect(
      authority.allowsProviderExecution({ accountId: 'account-1', providerId: 'provider-1', hostname: '127.0.0.1' })
    ).toBe(true);
    now = 110;
    expect(
      authority.allowsProviderExecution({ accountId: 'account-1', providerId: 'provider-1', hostname: '127.0.0.1' })
    ).toBe(false);
    await expect(authority.assertCurrent(admission)).rejects.toBeInstanceOf(ProviderDestinationAuthorityError);
  });
});
