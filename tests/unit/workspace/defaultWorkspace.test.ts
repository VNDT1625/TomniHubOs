/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Default workspace resolution: remembered, Settings, and built-in folders, with stale-folder handling. */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createDefaultWorkspaceManager,
  DEFAULT_WORKSPACE_DIRNAME,
  normalizeWorkspacePath,
  type DefaultWorkspaceStore,
} from '@process/workspace/defaultWorkspace';
import type { DefaultWorkspaceStatus } from '@/common/config/storage';

const userData = path.resolve('tomny-test-userdata');
const builtin = path.join(userData, 'workspaces', DEFAULT_WORKSPACE_DIRNAME);
const scratch = path.join(userData, 'tomny-core', 'surface-workspaces');
const conversationId = '65b23f75-86ca-4afa-89cc-0f0d558d3129';
const projectA = path.join(userData, 'projects', 'alpha');
const projectB = path.join(userData, 'projects', 'beta');

/** In-memory disk and config: every rule is exercised without Electron. */
const createHarness = (initial: { remembered?: string; configured?: string; dirs?: string[] } = {}) => {
  const dirs = new Set((initial.dirs ?? []).map((dir) => path.resolve(dir)));
  const values: { remembered?: string; configured?: string } = {
    remembered: initial.remembered,
    configured: initial.configured,
  };
  const notices: DefaultWorkspaceStatus[] = [];
  const store: DefaultWorkspaceStore = {
    readRemembered: async () => values.remembered,
    writeRemembered: async (value) => {
      values.remembered = value;
    },
    readConfigured: async () => values.configured,
    writeConfigured: async (value) => {
      values.configured = value;
    },
  };
  const fs = {
    isDirectory: async (target: string) => dirs.has(path.resolve(target)),
    ensureDirectory: async (target: string) => {
      dirs.add(path.resolve(target));
    },
  };
  const create = () =>
    createDefaultWorkspaceManager({
      store,
      fs,
      builtinPath: builtin,
      ephemeralRoots: [scratch],
      onNotice: (status) => notices.push(status),
    });
  return { manager: create(), create, values, dirs, notices };
};

describe('default workspace resolution', () => {
  it('uses the built-in folder and creates it when nothing was chosen', async () => {
    const { manager, dirs, notices } = createHarness();

    const status = await manager.resolve();

    expect(status).toEqual({ path: builtin, source: 'builtin', builtinPath: builtin });
    expect(dirs.has(path.resolve(builtin))).toBe(true);
    expect(notices).toEqual([]);
  });

  it('prefers the remembered workspace while it still exists', async () => {
    const { manager } = createHarness({ remembered: projectA, dirs: [projectA] });

    const status = await manager.resolve();

    expect(status.source).toBe('remembered');
    expect(status.path).toBe(projectA);
  });

  it('falls back to the built-in folder and clears a deleted remembered workspace, with one notice', async () => {
    const { manager, values, notices } = createHarness({ remembered: projectA });

    const first = await manager.resolve();
    const second = await manager.resolve();

    expect(first.source).toBe('builtin');
    expect(first.path).toBe(builtin);
    expect(first.notice).toBe('rememberedMissing');
    expect(first.missingPath).toBe(projectA);
    expect(values.remembered).toBeUndefined();
    expect(second.notice).toBeUndefined();
    expect(notices).toHaveLength(1);
  });

  it('announces a missing Settings default once while it stays missing', async () => {
    const { manager, notices } = createHarness({ configured: projectB });

    await manager.resolve();
    await manager.resolve();

    expect(notices.map((notice) => notice.notice)).toEqual(['configuredMissing']);
  });

  it('uses the Settings default when nothing is remembered', async () => {
    const { manager } = createHarness({ configured: projectB, dirs: [projectB] });

    const status = await manager.resolve();

    expect(status).toEqual({
      path: projectB,
      source: 'configured',
      builtinPath: builtin,
      configuredPath: projectB,
    });
  });

  it('keeps a missing Settings default in place and uses the built-in folder until it returns', async () => {
    const { manager, values } = createHarness({ configured: projectB });

    const status = await manager.resolve();

    expect(status.source).toBe('builtin');
    expect(status.notice).toBe('configuredMissing');
    expect(status.configuredPath).toBe(projectB);
    expect(values.configured).toBe(projectB);
  });

  it('never hands out a per-conversation scratch folder, even when it exists on disk', async () => {
    const conversationFolder = path.join(scratch, 'chat', conversationId);
    const { manager, values } = createHarness({
      remembered: conversationFolder,
      dirs: [conversationFolder],
    });

    const status = await manager.resolve();

    expect(status.path).toBe(builtin);
    expect(status.path).not.toContain(conversationId);
    expect(status.missingPath).toBeUndefined();
    expect(values.remembered).toBeUndefined();
  });

  it('does not remember a scratch folder even when it is offered as attached', async () => {
    const conversationFolder = path.join(scratch, 'chat', conversationId);
    const { manager, values } = createHarness({ dirs: [conversationFolder] });

    await manager.rememberUsed(conversationFolder);

    expect(values.remembered).toBeUndefined();
  });

  it('resolves to the stable built-in folder, never a conversation id, when nothing was chosen', async () => {
    const { manager } = createHarness();

    const status = await manager.resolve();

    expect(status.path.includes(conversationId)).toBe(false);
    expect(path.basename(status.path)).toBe(DEFAULT_WORKSPACE_DIRNAME);
  });
});

describe('default workspace settings and persistence', () => {
  it('remembers an attached folder and forgets only the matching one', async () => {
    const { manager, values } = createHarness({ dirs: [projectA, projectB] });

    await manager.rememberUsed(projectA);
    expect(values.remembered).toBe(projectA);

    await manager.forgetRemembered(projectB);
    expect(values.remembered).toBe(projectA);

    await manager.forgetRemembered(projectA);
    expect(values.remembered).toBeUndefined();

    await manager.rememberUsed(projectB);
    await manager.forgetRemembered();
    expect(values.remembered).toBeUndefined();
  });

  it('ignores a remembered folder that does not exist', async () => {
    const { manager, values } = createHarness();

    await manager.rememberUsed(projectA);

    expect(values.remembered).toBeUndefined();
  });

  it('persists the Settings default across a restart and returns to built-in on reset', async () => {
    const harness = createHarness({ dirs: [projectB] });

    const configured = await harness.manager.setConfigured(projectB);
    expect(configured.source).toBe('configured');

    const afterRestart = harness.create();
    expect((await afterRestart.resolve()).path).toBe(projectB);

    const reset = await afterRestart.setConfigured(null);
    expect(reset.source).toBe('builtin');
    expect(harness.values.configured).toBeUndefined();
  });

  it('rejects a Settings default that is relative, inside scratch storage, or missing', async () => {
    const { manager, values } = createHarness();

    await expect(manager.setConfigured('relative/folder')).rejects.toThrow('absolute folder');
    await expect(manager.setConfigured(path.join(scratch, 'chat', conversationId))).rejects.toThrow('absolute folder');
    await expect(manager.setConfigured(projectA)).rejects.toThrow('does not exist');
    expect(values.configured).toBeUndefined();
  });
});

describe('normalizeWorkspacePath', () => {
  it('accepts an absolute folder and rejects relative, control-character, over-long, and non-string values', () => {
    expect(normalizeWorkspacePath(projectA, [scratch])).toBe(path.resolve(projectA));
    expect(normalizeWorkspacePath('relative', [scratch])).toBeUndefined();
    expect(normalizeWorkspacePath(`${projectA}\u0001`, [scratch])).toBeUndefined();
    expect(normalizeWorkspacePath(path.join(userData, 'x'.repeat(3000)), [scratch])).toBeUndefined();
    expect(normalizeWorkspacePath(42, [scratch])).toBeUndefined();
  });

  it('excludes the scratch root and its children, but not a sibling that only shares its name prefix', () => {
    expect(normalizeWorkspacePath(scratch, [scratch])).toBeUndefined();
    expect(normalizeWorkspacePath(path.join(scratch, 'chat', conversationId), [scratch])).toBeUndefined();
    const sibling = `${scratch}-old`;
    expect(normalizeWorkspacePath(sibling, [scratch])).toBe(path.resolve(sibling));
  });
});
