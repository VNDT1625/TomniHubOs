import { describe, expect, it } from 'vitest';
import {
  OAUTH_PROVIDER_CATALOG,
  oauthPresetForAccount,
  providerOAuthClientFields,
} from '@/common/models/providerOAuthCatalog';

describe('wave 2 device provider preset coverage', () => {
  it('keeps Muse on its own Meta device preset and optional scope contract', () => {
    const preset = oauthPresetForAccount('muse-oauth:account-1');
    expect(preset).toMatchObject({
      id: 'muse',
      prefix: 'muse-oauth',
      platform: 'muse',
      baseUrl: 'https://api.meta.ai/v1',
      flow: 'device',
    });
    expect(providerOAuthClientFields('muse')).toEqual({ scope: 'optional' });
  });

  it('keeps MiniMax Code CN and Global on distinct device endpoints and account prefixes', () => {
    const cn = oauthPresetForAccount('minimax-code-oauth:account-1');
    const global = oauthPresetForAccount('minimax-code-global-oauth:account-1');
    expect(cn).toMatchObject({
      id: 'minimax-code',
      baseUrl: 'https://agent.minimax.cn/mavis/api/v1/llm/v1/messages',
      flow: 'device',
    });
    expect(global).toMatchObject({
      id: 'minimax-code-global',
      baseUrl: 'https://agent.minimax.io/mavis/api/v1/llm/v1/messages',
      flow: 'device',
    });
    expect(cn?.baseUrl).not.toBe(global?.baseUrl);
    expect(providerOAuthClientFields('minimax-code')).toEqual({});
    expect(providerOAuthClientFields('minimax-code-global')).toEqual({});
  });

  it('keeps Nous Portal on the Nous inference host and its own device account identity', () => {
    const preset = oauthPresetForAccount('nous-oauth:account-1');
    expect(preset).toMatchObject({
      id: 'nous',
      prefix: 'nous-oauth',
      platform: 'nous',
      baseUrl: 'https://inference-api.nousresearch.com/v1',
      flow: 'device',
    });
    expect(providerOAuthClientFields('nous')).toEqual({});
    expect(OAUTH_PROVIDER_CATALOG.filter((item) => item.id === 'nous')).toHaveLength(1);
  });
});
