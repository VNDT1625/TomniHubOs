import { describe, expect, it } from 'vitest';

import { claimRouteImportReload } from '@renderer/components/layout/routeImportRecovery';

const createStorage = () => {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
  };
};

describe('lazy route import recovery', () => {
  it('does not reload on a normal component failure', () => {
    const storage = createStorage();
    expect(claimRouteImportReload(new Error('Cannot read properties of undefined'), storage, 1_000)).toBe(false);
  });

  it('allows one reload for a transient Vite module fetch failure, then stops a reload loop', () => {
    const storage = createStorage();
    const original = new TypeError(
      'Failed to fetch dynamically imported module: http://localhost:5173/pages/conversation/index.tsx?t=1'
    );
    const newerVersion = new TypeError(
      'Failed to fetch dynamically imported module: http://localhost:5173/pages/conversation/index.tsx?t=2'
    );
    expect(claimRouteImportReload(original, storage, 1_000)).toBe(true);
    expect(claimRouteImportReload(newerVersion, storage, 2_000)).toBe(false);
    expect(claimRouteImportReload(original, storage, 61_001)).toBe(true);
  });

  it('permits recovery for a distinct module and recognises other chunk loading errors', () => {
    const storage = createStorage();
    expect(claimRouteImportReload(new Error('ChunkLoadError: Loading chunk 123 failed'), storage, 1_000)).toBe(true);
    expect(
      claimRouteImportReload(
        new Error('Failed to fetch dynamically imported module: http://localhost:5173/pages/guid/index.tsx'),
        storage,
        2_000
      )
    ).toBe(true);
  });

  it('fails closed when session storage is unavailable', () => {
    const deniedStorage = {
      getItem: (_key: string): string | null => {
        throw new Error('Storage unavailable');
      },
      setItem: (_key: string, _value: string) => {
        throw new Error('Storage unavailable');
      },
    };
    expect(
      claimRouteImportReload(
        new Error('Failed to fetch dynamically imported module: http://localhost:5173/pages/conversation/index.tsx'),
        deniedStorage,
        1_000
      )
    ).toBe(false);
  });
});
