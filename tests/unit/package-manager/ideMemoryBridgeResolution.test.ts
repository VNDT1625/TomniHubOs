import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buildProvider: vi.fn(() => ({ provider: vi.fn() })),
}));

vi.mock('@office-ai/platform', () => ({
  bridge: { buildProvider: mocks.buildProvider },
}));
vi.mock('@process/userUnderstanding/sessionMemoryStore', () => ({
  getSessionMemoryStore: vi.fn(),
}));
vi.mock('@package-apps/ide/process/data/memory/repoSecretStore', () => ({
  getRepoSecretStore: vi.fn(),
}));

// This is the exact package alias used by the Main bridge. Importing it here
// guards the build-time path resolution that a runtime require() could not use.
import { IDE_MEMORY_CHANNELS, registerIdeMemoryBridge } from '@package-apps/ide/process/data/memory/ideMemoryBridge';

describe('IDE memory bridge package alias', () => {
  it('resolves the IDE package module and registers every typed IPC provider', () => {
    expect(typeof registerIdeMemoryBridge).toBe('function');
    expect(IDE_MEMORY_CHANNELS.snapshot).toBe('ide.memory-snapshot');
    expect(IDE_MEMORY_CHANNELS.repoSecretReveal).toBe('ide.repo-secret-reveal');

    registerIdeMemoryBridge();

    expect(mocks.buildProvider).toHaveBeenCalledTimes(13);
    expect(mocks.buildProvider.mock.calls.map(([channel]) => channel)).toEqual([
      'ide.memory-snapshot',
      'ide.memory-clear',
      'ide.memory-remember',
      'ide.repo-secret-list',
      'ide.repo-secret-scopes',
      'ide.repo-secret-save',
      'ide.repo-secret-declare',
      'ide.repo-secret-combo-list',
      'ide.repo-secret-combo-save',
      'ide.repo-secret-combo-remove',
      'ide.repo-secret-remove',
      'ide.repo-secret-reveal',
      'ide.repo-secret-render-markers',
    ]);
  });
});
