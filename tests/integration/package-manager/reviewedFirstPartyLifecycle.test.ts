import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRST_PARTY_PACKAGE_CATALOG, FIRST_PARTY_PACKAGE_TRUSTED_KEYS } from '@/common/packages';
import { createPackageManagerService } from '@process/extensions/package-manager';

const entries = FIRST_PARTY_PACKAGE_CATALOG.filter(entry => entry.delivery === 'downloaded-package');

describe('reviewed first-party Store archives on isolated disk', () => {
  it('covers all nine reviewed 1.0.1 packages and legacy Calculator', () => {
    expect(entries.map(entry => entry.manifest.id).sort()).toEqual([
      'automation-studio', 'browser', 'company', 'design-studio', 'document-studio',
      'ide', 'knowledge', 'pet', 'runtime-pilot', 'calculator',
    ].map(id => 'com.tomni.' + id).sort());
  });
  it.each(entries.map(entry => [entry.manifest.id, entry] as const))('%s: install, verify entrypoint, disable, re-enable, remove', async (id, entry) => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomny-reviewed-lifecycle-'));
    try {
      const filename = new URL(entry.artifactUrl!).pathname.split('/').pop()!;
            const bytes = await readFile(path.resolve('store-artifacts', filename));
      // Use the explicit loopback fixture transport, not a forged remote catalog authority.
      const localUrl = 'http://127.0.0.1:9/' + filename;
      const createService = () => createPackageManagerService({
        rootDir: root, appVersion: '1.0.1', catalog: [{ ...entry, artifactUrl: localUrl }],
        allowLocalArtifactUrls: true,
        trustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
        firstPartyTrustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
        readArtifactBytes: async url => url === localUrl ? bytes : undefined,
        isPackageSandboxActive: () => false,
        reservePackageSandboxMutation: () => ({ release: () => undefined }),
      });
      let service = createService();
      await service.initialize();
      expect(await service.status(id)).toMatchObject({ state: 'available' });
      expect(await service.install(id)).toMatchObject({ state: 'installed', enabled: true });
      for (const module of entry.manifest.modules) {
        if (module.entrypoint) expect((await service.readAsset(id, module.entrypoint)).content.length).toBeGreaterThan(0);
      }
      service = createService();
      await service.initialize();
      expect(await service.disable(id)).toMatchObject({ enabled: false });
      expect(await service.enable(id)).toMatchObject({ enabled: true });
      expect(await service.uninstall(id)).toMatchObject({ state: 'available' });
      await expect(access(path.join(root, 'packages', id))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 90_000);
});
