import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { REFERENCE_ALTERNATIVE_ROUTES, REFERENCE_NATIVE_AGENTS } from '@/common/models/providerAlternativeRoutes';
import {
  ROUTER_REFERENCE_PROVIDERS,
  TOMNY_ADDITIONAL_PROVIDERS,
  referenceCoverage,
  orderedOAuthPresets,
} from '@/common/models/providerReferenceCatalog';
import {
  OAUTH_PROVIDER_CATALOG,
  oauthPresetForAccount,
  matchesOAuthProviderBinding,
  oauthPresetBaseUrl,
} from '@/common/models/providerOAuthCatalog';

describe('OAuth provider catalog and binding', () => {
  it('matches the vendored 9Router registry exactly and does not inflate coverage with extras', () => {
    const upstream = readFileSync('vendor/model-gateway-engine/src/lib/oauth/providers/index.js', 'utf8');
    const block = /const PROVIDERS = \{([\s\S]*?)\};/u.exec(upstream)?.[1];
    expect(block).toBeTruthy();
    const ids = block!
      .split('\n')
      .map((line) => line.trim().match(/^(?:"([^"]+)"|([A-Za-z][\w-]*))(?:\s*:\s*\w+)?,?$/u))
      .filter(Boolean)
      .map((m) => m![1] ?? m![2]);
    expect(ROUTER_REFERENCE_PROVIDERS.map(([id]) => id)).toEqual(ids);
    expect(ids).toHaveLength(28);
    expect(new Set(ids).size).toBe(28);
    expect(
      OAUTH_PROVIDER_CATALOG.every((p) => ids.includes(p.id) || TOMNY_ADDITIONAL_PROVIDERS.some((id) => id === p.id))
    ).toBe(true);
    const coverage = referenceCoverage(new Set(['chatgpt', 'cline']));
    expect(coverage.total).toBe(28);
    expect(coverage.implemented).toBe(OAUTH_PROVIDER_CATALOG.length - 4);
    expect(coverage.configured).toBe(1);
    expect(coverage.rows.find((p) => p.id === 'cursor')?.status).toBe('not-integrated');
    expect(coverage.rows.filter((p) => !p.adapter).every((p) => !!p.blocker)).toBe(true);
    expect(
      coverage.rows
        .filter((p) => !p.adapter)
        .map((p) => p.id)
        .sort()
    ).toEqual(Object.keys(REFERENCE_ALTERNATIVE_ROUTES).sort());
    expect(coverage.rows.filter((p) => !p.adapter).every((p) => !!p.alternative)).toBe(true);
    expect(new Set(REFERENCE_NATIVE_AGENTS.map((p) => p.referenceId)).size).toBe(8);
    expect(REFERENCE_ALTERNATIVE_ROUTES.zed.route).toBe('gateway-client');
    expect(coverage.rows.find((p) => p.id === 'antigravity')?.blocker?.kind).toBe('restricted');
    expect(
      orderedOAuthPresets()
        .slice(-4)
        .map((p) => p.id)
    ).toEqual(TOMNY_ADDITIONAL_PROVIDERS);
  });
  it('resolves all implemented account identities to distinct fixed endpoints', () => {
    expect(OAUTH_PROVIDER_CATALOG).toHaveLength(22);
    for (const p of OAUTH_PROVIDER_CATALOG) {
      const id = p.prefix + ':account-1';
      const binding = {
        id,
        platform: p.platform,
        auth_type: 'oauth' as const,
        base_url: oauthPresetBaseUrl(p, 'tomny-test-project'),
        is_full_url: p.fullUrl,
      };
      expect(oauthPresetForAccount(id)).toBe(p);
      expect(matchesOAuthProviderBinding(binding)).toBe(true);
      expect(matchesOAuthProviderBinding({ ...binding, base_url: 'https://example.test/v1' })).toBe(false);
      expect(matchesOAuthProviderBinding({ ...binding, auth_type: 'api-key' })).toBe(false);
      expect(matchesOAuthProviderBinding({ ...binding, is_full_url: !p.fullUrl })).toBe(false);
    }
  });
  it('rejects malformed project identifiers and path escapes', () => {
    const p = OAUTH_PROVIDER_CATALOG.find((p) => p.id === 'vertex-ai')!;
    expect(() => oauthPresetBaseUrl(p, '../other')).toThrow();
    const binding = {
      id: 'vertex-ai-oauth:account-1',
      platform: p.platform,
      auth_type: 'oauth' as const,
      base_url: oauthPresetBaseUrl(p, 'tomny-test-project'),
      is_full_url: false,
    };
    expect(matchesOAuthProviderBinding({ ...binding, base_url: binding.base_url + '?redirect=example.test' })).toBe(
      false
    );
    expect(matchesOAuthProviderBinding({ ...binding, id: 'gemini-api-oauth:account-1' })).toBe(false);
    expect(oauthPresetForAccount('vertex-ai-oauth:../bad')).toBeUndefined();
  });
});
