import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { referenceCoverage } from '@/common/models/providerReferenceCatalog';
import {
  API_KEY_PRESET_BY_ACCOUNT,
  REFERENCE_DUAL_AUTH_IDS,
  resolveApiKeyPresetEndpoint,
} from '@/common/models/providerAuthMethods';
import { MODEL_PLATFORMS } from '@/renderer/utils/model/modelPlatforms';

describe('9Router auth classification and API key presets', () => {
  it('matches actual upstream UI category, visibility and both auth modes for all reference handlers', () => {
    const coverage = referenceCoverage(new Set());
    for (const row of coverage.rows) {
      const file = readFileSync('vendor/model-gateway-engine/open-sse/providers/registry/' + row.id + '.js', 'utf8');
      const category = /^\s{2}category:\s*"([^"]+)"/mu.exec(file)?.[1];
      const modes = /^\s{2}authModes:\s*\[([^\]]*)\]/mu.exec(file)?.[1] || '';
      expect(row.upstreamCategory, row.id).toBe(category);
      expect(row.upstreamDualAuth, row.id).toBe(modes.includes('"oauth"') && modes.includes('"apikey"'));
      expect(row.upstreamHidden, row.id).toBe(/^\s{2}hidden:\s*true/mu.test(file));
    }
    expect(REFERENCE_DUAL_AUTH_IDS).toHaveLength(12);
  });
  it('offers real API key preset destinations and never labels missing Windsurf transport as usable', () => {
    for (const preset of Object.values(API_KEY_PRESET_BY_ACCOUNT))
      expect(
        MODEL_PLATFORMS.some((p) => p.value === preset),
        preset
      ).toBe(true);
    expect(MODEL_PLATFORMS.find((p) => p.value === 'Kimi-Code-Global')?.base_url).toBe('https://api.kimi.ai/coding/v1');
    expect(MODEL_PLATFORMS.find((p) => p.value === 'Nous-Portal')?.base_url).toBe(
      'https://inference-api.nousresearch.com/v1'
    );
    expect(MODEL_PLATFORMS.find((p) => p.value === 'Meta-Model-API')?.base_url).toBe('https://api.meta.ai/v1');
    expect(MODEL_PLATFORMS.find((p) => p.value === 'Xiaomi-MiMo')?.base_url).toBe('https://api.xiaomimimo.com/v1');
    expect(API_KEY_PRESET_BY_ACCOUNT).not.toHaveProperty('windsurf');
  });
  it('prevents a stale hidden URL from overriding a fixed API provider destination', () => {
    expect(resolveApiKeyPresetEndpoint('https://api.meta.ai/v1', 'https://other.test/v1', false)).toBe(
      'https://api.meta.ai/v1'
    );
    expect(resolveApiKeyPresetEndpoint(undefined, ' https://custom.test/v1 ', true)).toBe('https://custom.test/v1');
    expect(resolveApiKeyPresetEndpoint(undefined, 'https://other.test', false)).toBe('');
  });
});
