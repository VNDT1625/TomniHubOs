import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadNativeCliModels, type NativeCliModelPorts } from
  '@/renderer/pages/guid/hooks/cliModelDiscovery';

const models: NativeCliModelPorts['listModels'] = vi.fn(async () => [
  { modelId: 'opencode/gpt-alpha', label: 'GPT Alpha', isDefault: false },
  { modelId: 'opencode/gpt-beta', label: 'GPT Beta', isDefault: true },
  { modelId: 'opencode/gpt-alpha', label: 'Duplicated', isDefault: false },
  { modelId: '', label: 'Invalid', isDefault: false },
]);

const ports = (): NativeCliModelPorts => ({
  listTargets: vi.fn(async () => [
    { id: 'opencode', available: true },
    { id: 'claude', available: false },
  ]),
  listModels: models,
  defaultWorkspace: vi.fn(async () => 'C:/Tomni/default-workspace'),
});

describe('native CLI model discovery', () => {
  beforeEach(() => vi.clearAllMocks());
  it('asks Main for the selected CLI + folder and maps its advertised model IDs', async () => {
    const backend = ports();
    const result = await loadNativeCliModels('opencode', 'C:/project', backend);
    expect(backend.listModels).toHaveBeenCalledWith({
      targetId: 'opencode', workspace: 'C:/project',
    });
    expect(result).toEqual({
      status: 'ready',
      info: {
        current_model_id: 'opencode/gpt-beta',
        current_model_label: 'GPT Beta',
        available_models: [
          { id: 'opencode/gpt-alpha', label: 'GPT Alpha' },
          { id: 'opencode/gpt-beta', label: 'GPT Beta' },
        ],
      },
    });
  });

  it('uses Main-resolved default workspace, not a provider base URL', async () => {
    const backend = ports();
    await loadNativeCliModels('opencode', '', backend);
    expect(backend.defaultWorkspace).toHaveBeenCalledOnce();
    expect(backend.listModels).toHaveBeenCalledWith({
      targetId: 'opencode', workspace: 'C:/Tomni/default-workspace',
    });
  });

  it('does not use models from a different, unavailable or unregistered CLI', async () => {
    const backend = ports();
    expect(await loadNativeCliModels('claude', 'C:/project', backend)).toEqual({
      status: 'unsupported', info: null,
    });
    expect(await loadNativeCliModels('made-up-provider', 'C:/project', backend)).toEqual({
      status: 'unsupported', info: null,
    });
    expect(backend.listModels).not.toHaveBeenCalled();
  });

  it('keeps CLI default when the ACP handshake exposes no model catalog', async () => {
    const backend = { ...ports(), listModels: vi.fn(async () => []) };
    expect(await loadNativeCliModels('opencode', 'C:/project', backend)).toEqual({
      status: 'unsupported', info: null,
    });
  });

    it('requests a fresh ACP catalog when the user clicks Refresh', async () => {
    const backend = ports();
    await loadNativeCliModels('opencode', 'C:/project', backend, true);
    expect(backend.listModels).toHaveBeenCalledWith({
      targetId: 'opencode', workspace: 'C:/project', refresh: true,
    });
  });

  it('does not claim discovery succeeded when Main reports an error', async () => {
    const backend = {
      ...ports(),
      listModels: vi.fn(async () => { throw new Error('CLI session failed'); }),
    };
    await expect(loadNativeCliModels('opencode', 'C:/project', backend)).rejects.toThrow('CLI session failed');
  });
});
