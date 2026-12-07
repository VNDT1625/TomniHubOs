import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@process/experimentalCore/coreRegistry', () => ({
  clearExecutableResolutionCache: vi.fn(),
  detectCoreTargets: vi.fn(async () => []),
  resolveExecutableOnPath: vi.fn(async () => 'C:\\Tools\\agent.exe'),
}));

import { createAgentCatalogStore } from '@process/resources/agentCatalogStore';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('custom agent catalog store', () => {
  it('creates and reloads a custom ACP agent with its execution configuration', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'agent-catalog-'));
    directories.push(directory);
    const file = path.join(directory, 'agents.json');
    const store = createAgentCatalogStore(file);

    const created = await store.create({
      name: 'Research CLI',
      command: 'research-agent',
      args: ['--mode', 'safe'],
      env: [{ name: 'PROFILE', value: 'fixture' }],
      advanced: {
        description: 'Fixture custom agent',
        native_skills_dirs: ['C:\\Fixtures\\skills'],
        behavior_policy: { supports_side_question: false },
        yolo_id: 'fixture-policy',
      },
    });

    expect(created).toMatchObject({
      name: 'Research CLI',
      agent_source: 'custom',
      agent_type: 'acp',
      command: 'research-agent',
      args: ['--mode', 'safe'],
      env: [{ name: 'PROFILE', value: 'fixture' }],
      description: 'Fixture custom agent',
      native_skills_dirs: ['C:\\Fixtures\\skills'],
      behavior_policy: { supports_side_question: false },
      yolo_id: 'fixture-policy',
      available: true,
    });
    await expect(createAgentCatalogStore(file).list()).resolves.toEqual([created]);
  });

  it('updates a custom agent while preserving its enabled state and supports disabling it', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'agent-catalog-'));
    directories.push(directory);
    const file = path.join(directory, 'agents.json');
    const store = createAgentCatalogStore(file);
    const created = await store.create({ name: 'First', command: 'first-agent' });
    await store.setEnabled(created.id, false);

    const updated = await store.update(created.id, {
      name: 'Updated',
      command: 'updated-agent',
      args: ['--safe'],
    });

    expect(updated).toMatchObject({
      id: created.id,
      name: 'Updated',
      command: 'updated-agent',
      args: ['--safe'],
      enabled: false,
      available: true,
    });
    await expect(store.remove(created.id)).resolves.toBe(true);
    await expect(store.list()).resolves.toEqual([]);
  });
});
