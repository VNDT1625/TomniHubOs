import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  configGet: vi.fn(),
  configSet: vi.fn(),
  listModels: vi.fn(),
  selectModel: vi.fn(),
  getDecisionModelStatus: vi.fn(),
  handleDecisionModel: vi.fn(),
}));

vi.mock('electron', () => ({
  dialog: {
    showMessageBox: vi.fn(),
    showOpenDialog: vi.fn(),
  },
}));
vi.mock('@process/utils/initStorage', () => ({
  ProcessConfig: { get: mocks.configGet, set: mocks.configSet },
}));
vi.mock('@process/system/localModelLibraryService', () => ({
  downloadGguf: vi.fn(),
  importGguf: vi.fn(),
  lookupHuggingFace: vi.fn(),
  publishToOllama: vi.fn(),
}));
vi.mock('@process/system/automaticDecisionModel', () => ({
  getDecisionModelStatus: mocks.getDecisionModelStatus,
  handleDecisionModel: mocks.handleDecisionModel,
}));
vi.mock('@process/system/ollamaLocalModelSource', () => ({
  ollamaLocalModelSource: vi.fn(() => ({
    listModels: mocks.listModels,
    selectModel: mocks.selectModel,
  })),
}));

import { handleLocalModelLibrary } from '@process/system/localModelLibraryBridge';

describe('local model library bridge', () => {
  let persisted: { enabled: boolean; folder: string; models: never[]; defaultModel?: string };

  beforeEach(() => {
    vi.clearAllMocks();
    persisted = { enabled: false, folder: 'C:/models', models: [] };
    mocks.configGet.mockImplementation(async (_key: string) => persisted);
    mocks.configSet.mockImplementation(async (_key: string, value: unknown) => {
      persisted = value as typeof persisted;
    });
    mocks.listModels.mockResolvedValue({ sourceKind: 'local', status: 'not-ready', models: [] });
    mocks.selectModel.mockResolvedValue({ ok: false, code: 'LOCAL_MODEL_NOT_FOUND' });
    mocks.getDecisionModelStatus.mockResolvedValue({
      selected: 'none',
      installed: false,
      running: false,
      installing: false,
      installFailed: false,
    });
  });

  it('returns the persisted library with decision and local-source status', async () => {
    await expect(handleLocalModelLibrary({ action: 'get' })).resolves.toEqual({
      enabled: false,
      folder: 'C:/models',
      models: [],
      decision: {
        selected: 'none',
        installed: false,
        running: false,
        installing: false,
        installFailed: false,
      },
      localSource: { sourceKind: 'local', status: 'not-ready', models: [] },
    });
  });

  it('persists an enable action and returns the refreshed snapshot', async () => {
    const result = await handleLocalModelLibrary({ action: 'enable', enabled: true });

    expect(mocks.configSet).toHaveBeenCalledWith('ai.localModelLibrary', {
      enabled: true,
      folder: 'C:/models',
      models: [],
      defaultModel: undefined,
    });
    expect(result.enabled).toBe(true);
    expect(result.localSource).toEqual({ sourceKind: 'local', status: 'not-ready', models: [] });
  });
});
