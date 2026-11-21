import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import {
  createGatewayWorkspaceSynchronizer,
  resolveGatewayWorkspaceRoot,
} from '@package-apps/ide/process/workspace/gatewayWorkspaceSync';

const repository = path.resolve('fixtures/tomni');
const parent = path.dirname(repository);
const another = path.resolve('fixtures/other');

describe('external MCP gateway workspace settings synchronization', () => {
  it('inherits the Settings default when the gateway still uses the repository fallback', () => {
    expect(
      resolveGatewayWorkspaceRoot({ gatewayRoot: repository, defaultRoot: parent, fallbackRoot: repository })
    ).toBe(parent);
    expect(resolveGatewayWorkspaceRoot({ gatewayRoot: undefined, defaultRoot: parent, fallbackRoot: repository })).toBe(
      parent
    );
  });

  it('preserves an explicit gateway override and rejects invalid configured paths', () => {
    expect(resolveGatewayWorkspaceRoot({ gatewayRoot: another, defaultRoot: parent, fallbackRoot: repository })).toBe(
      another
    );
    expect(
      resolveGatewayWorkspaceRoot({ gatewayRoot: '../relative', defaultRoot: 'relative', fallbackRoot: repository })
    ).toBe(repository);
  });

  it('rebinds a running rescue host only when the persisted folder changes', async () => {
    let saved = repository;
    const applyRoot = vi.fn(async () => {});
    const sync = createGatewayWorkspaceSynchronizer({
      initialRootPath: repository,
      readRequestedRoot: async () => saved,
      isDirectory: async () => true,
      applyRoot,
    });
    expect(await sync.syncOnce()).toBe(false);
    saved = parent;
    expect(await sync.syncOnce()).toBe(true);
    expect(sync.getAppliedRootPath()).toBe(parent);
    expect(await sync.syncOnce()).toBe(false);
    expect(applyRoot).toHaveBeenCalledTimes(1);
    expect(applyRoot).toHaveBeenCalledWith(parent);
  });

  it('never activates a missing path or a failed host restart, and retries safely', async () => {
    let exists = false;
    let fail = true;
    const errors = vi.fn();
    const applyRoot = vi.fn(async () => {
      if (fail) throw new Error('gateway could not restart');
    });
    const sync = createGatewayWorkspaceSynchronizer({
      initialRootPath: repository,
      readRequestedRoot: async () => parent,
      isDirectory: async () => exists,
      applyRoot,
      onError: errors,
    });
    expect(await sync.syncOnce()).toBe(false);
    expect(applyRoot).not.toHaveBeenCalled();
    exists = true;
    expect(await sync.syncOnce()).toBe(false);
    expect(sync.getAppliedRootPath()).toBe(repository);
    fail = false;
    expect(await sync.syncOnce()).toBe(true);
    expect(sync.getAppliedRootPath()).toBe(parent);
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it('serializes overlapping checks so the live gateway cannot restart twice', async () => {
    let release: (() => void) | undefined;
    const applyRoot = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const sync = createGatewayWorkspaceSynchronizer({
      initialRootPath: repository,
      readRequestedRoot: async () => parent,
      isDirectory: async () => true,
      applyRoot,
    });
    const first = sync.syncOnce();
    // Allow the asynchronous read and directory check to reach the apply step.
    await vi.waitFor(() => expect(applyRoot).toHaveBeenCalledTimes(1));
    expect(await sync.syncOnce()).toBe(false);
    release?.();
    expect(await first).toBe(true);
    expect(applyRoot).toHaveBeenCalledTimes(1);
  });
});