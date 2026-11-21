import { describe, expect, it } from 'vitest';

import {
  resolveReadyLocalTtsEngine,
  type LocalTtsConfig,
  type LocalTtsEngine,
  type LocalTtsModelStatus,
  type LocalTtsModelState,
} from '@/common/types/provider/localVoice';

const config = (overrides: Partial<LocalTtsConfig> = {}): LocalTtsConfig => ({
  enabled: true,
  engine: 'auto',
  voice: 'F1',
  speed: 1,
  steps: 8,
  ...overrides,
});

const model = (engine: LocalTtsEngine, state: LocalTtsModelState): LocalTtsModelStatus => ({
  engine,
  available: true,
  state,
  version: state === 'ready' ? 'v1' : null,
  installedBytes: 0,
  totalBytes: 1,
  voices: ['F1', 'M1'],
  languages: [],
  progress: null,
  error: null,
});

describe('resolveReadyLocalTtsEngine', () => {
  it('stays off while the user has not enabled the on-device voice', () => {
    expect(resolveReadyLocalTtsEngine(config({ enabled: false }), 'vi-VN', [model('korva', 'ready')])).toBeNull();
  });

  it('routes Vietnamese to KorvaTTS when that model is ready', () => {
    expect(resolveReadyLocalTtsEngine(config(), 'vi-VN', [model('korva', 'ready')])).toBe('korva');
  });

  it('never substitutes Supertonic for a not-ready KorvaTTS in auto mode', () => {
    const models = [model('korva', 'not-installed'), model('supertonic3', 'ready')];
    expect(resolveReadyLocalTtsEngine(config(), 'vi-VN', models)).toBeNull();
  });

  it('honours an explicit engine preference', () => {
    const models = [model('korva', 'not-installed'), model('supertonic3', 'ready')];
    expect(resolveReadyLocalTtsEngine(config({ engine: 'supertonic3' }), 'vi-VN', models)).toBe('supertonic3');
  });

  it('rejects languages the preferred engine cannot speak', () => {
    expect(resolveReadyLocalTtsEngine(config({ engine: 'korva' }), 'en-US', [model('korva', 'ready')])).toBeNull();
  });

  it('falls back to system speech for unsupported languages', () => {
    expect(resolveReadyLocalTtsEngine(config(), 'zh-CN', [model('supertonic3', 'ready')])).toBeNull();
  });

  it('serves English through Supertonic 3 once it is ready', () => {
    expect(resolveReadyLocalTtsEngine(config(), 'en-US', [model('supertonic3', 'verifying')])).toBeNull();
    expect(resolveReadyLocalTtsEngine(config(), 'en-US', [model('supertonic3', 'ready')])).toBe('supertonic3');
  });
});
