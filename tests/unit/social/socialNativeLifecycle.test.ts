import { afterEach, describe, expect, it, vi } from 'vitest';
import { socialChannels } from '@/common/types/social/socialChannels';
import { registerSocialBridge, disposeSocialBridge } from '@/process/services/social/socialBridge';
import { canActivateSocialPackage, SOCIAL_PACKAGE_ID, SOCIAL_MODULE_ID, SOCIAL_PACKAGE_PERMISSIONS } from '@/common/packages/socialPackage';
import { createFixedPackageActivationLifecycle } from '@/process/resources/packageProcessRuntime/fixedPackageActivationLifecycle';
import type { PackageListing, PackageStateChangedEvent } from '@/common/packages';

type Handler = (input?: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock('@office-ai/platform', () => ({
  bridge: { buildProvider: (channel: string) => ({ provider: (handler: Handler) => handlers.set(channel, handler) }) },
}));
const manifest = {
  id: SOCIAL_PACKAGE_ID, publisherId: 'com.tomni', version: '1.0.0',
  modules: [{ id: SOCIAL_MODULE_ID, runtime: 'trusted-react' }],
  permissions: [...SOCIAL_PACKAGE_PERMISSIONS],
};
const installed = {
  state: 'installed', enabled: true, compatible: true, revoked: false,
  installedVersion: '1.0.0', installedTrust: 'signed-first-party', installedManifest: manifest,
} as unknown as PackageListing;
afterEach(async () => {
  await disposeSocialBridge();
  handlers.clear();
});

describe('Social native IPC package lifecycle', () => {
  it.each(SOCIAL_PACKAGE_PERMISSIONS)('rejects a signed manifest missing %s', (permission) => {
    expect(canActivateSocialPackage({
      ...installed, installedManifest: { ...manifest, permissions: manifest.permissions.filter(p => p !== permission) },
    } as PackageListing)).toBe(false);
  });

  it('does not register until admitted, rejects all 22 channels when signed out or disabled, and reopens cleanly', async () => {
    let listing = { ...installed, state: 'available', enabled: false } as PackageListing;
    let authenticated = true;
    const listeners = new Set<(event: PackageStateChangedEvent) => void>();
    const requireAuthenticatedAccount = () => { if (!authenticated) throw Error('AUTH_REQUIRED'); };
    const lifecycle = createFixedPackageActivationLifecycle(SOCIAL_PACKAGE_ID, {
      packages: {
        status: async () => listing,
        onStateChanged: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      },
      canActivate: canActivateSocialPackage,
      activate: () => registerSocialBridge({ dbPath: ':memory:', requireAuthenticatedAccount }),
      deactivate: disposeSocialBridge,
    });
    try {
      await lifecycle.initialize();
      expect(handlers.size).toBe(0);
      listing = installed;
      await lifecycle.resume();
      const channels = Object.values(socialChannels);
      expect(channels).toHaveLength(22);
      expect([...handlers.keys()].sort()).toEqual([...channels].sort());
      const old = new Map(handlers);
      await expect(handlers.get(socialChannels.LIST_ACCOUNTS)!()).resolves.toEqual([]);
      authenticated = false;
      for (const channel of channels) {
        await expect(old.get(channel)!()).rejects.toThrow('AUTH_REQUIRED');
      }
      authenticated = true;
      await lifecycle.quiesce();
      for (const channel of channels) {
        await expect(old.get(channel)!()).rejects.toThrow('SOCIAL_PACKAGE_NOT_ACTIVE');
      }
      listing = { ...installed, enabled: false };
      await lifecycle.resume();
      await expect(handlers.get(socialChannels.LIST_ACCOUNTS)!()).rejects.toThrow('SOCIAL_PACKAGE_NOT_ACTIVE');
      listing = installed;
      await lifecycle.resume();
      await expect(handlers.get(socialChannels.LIST_ACCOUNTS)!()).resolves.toEqual([]);
      await expect(old.get(socialChannels.LIST_ACCOUNTS)!()).rejects.toThrow('SOCIAL_PACKAGE_NOT_ACTIVE');
      await lifecycle.quiesce();
      listing = { ...installed, state: 'available', enabled: false } as PackageListing;
      await lifecycle.resume();
      await expect(handlers.get(socialChannels.LIST_ACCOUNTS)!()).rejects.toThrow('SOCIAL_PACKAGE_NOT_ACTIVE');
    } finally {
      await lifecycle.dispose();
    }
  });
});
