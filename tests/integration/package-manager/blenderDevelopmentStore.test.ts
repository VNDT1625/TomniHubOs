/** E2E Store admission of the reviewed, locally signed Blender support artifact. No Blender is started. */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePackageManifest } from '@/common/packages';
import { createPackageManagerService } from '@process/extensions/package-manager/PackageManagerService';

const packageId = 'com.tomni.connector.blender';
const name = 'com.tomni.connector.blender-0.1.0.dev.tomny';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('Blender support local development Store transport', () => {
  it('lists, verifies, installs and enables the real signed .tomny archive', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-blender-store-'));
    roots.push(root);
    const metadata = JSON.parse(
      await readFile(path.resolve('store-artifacts/first-party-package-metadata.dev.json'), 'utf8')
    ) as {
      keyId: string;
      publicKey: string;
      packages: Array<{ artifactUrl: string; manifest: unknown }>;
    };
    const published = metadata.packages.find(({ manifest }) => (manifest as { id: string }).id === packageId);
    expect(published).toBeDefined();
    expect(published?.artifactUrl).toBe(name);
    const manifest = parsePackageManifest(published!.manifest);
    const url = 'http://127.0.0.1:9/api/packages/artifacts/' + name;
    const bytes = await readFile(path.resolve('store-artifacts', name));
    const fetched: string[] = [];
    const service = createPackageManagerService({
      rootDir: root,
      appVersion: '1.0.0',
      catalog: [{ delivery: 'downloaded-package', trust: 'signed-first-party', manifest, artifactUrl: url }],
      trustedKeys: { [metadata.keyId]: metadata.publicKey },
      firstPartyTrustedKeys: { [metadata.keyId]: metadata.publicKey },
      allowLocalArtifactUrls: true,
      readArtifactBytes: async (received) => {
        fetched.push(received);
        return received === url ? bytes : undefined;
      },
    });
    await service.initialize();
    expect((await service.list()).find((item) => item.manifest.id === packageId)).toMatchObject({
      state: 'available',
      delivery: 'downloaded-package',
      trust: 'signed-first-party',
    });
    expect(fetched).toHaveLength(0);
    const installed = await service.install(packageId);
    expect(installed).toMatchObject({ state: 'installed' });
    expect(fetched).toEqual([url]);
    const enabled = await service.enable(packageId);
    expect(enabled).toMatchObject({ state: 'installed', enabled: true });
        expect((await service.list({ installedOnly: true })).some((item) => item.manifest.id === packageId)).toBe(true);
    expect(JSON.parse((await service.readAsset(packageId, 'adapter/adapter.json')).content)).toHaveProperty('connections');
    await expect(service.disable(packageId)).resolves.toMatchObject({ enabled: false });
    await expect(service.enable(packageId)).resolves.toMatchObject({ enabled: true });
    await expect(service.uninstall(packageId)).resolves.toMatchObject({ state: 'available' });
    expect((await service.list({ installedOnly: true })).some(item => item.manifest.id === packageId)).toBe(false);
  });
});
