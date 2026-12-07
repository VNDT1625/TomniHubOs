import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { canActivateSocialPackage, SOCIAL_PACKAGE_ID, SOCIAL_MODULE_ID, SOCIAL_PACKAGE_PERMISSIONS } from '@/common/packages/socialPackage';
import { createSocialRuntimeLease } from '@/process/services/social/socialRuntimeLease';
import { parsePackageManifest } from '@/common/packages';
import type { PackageListing } from '@/common/packages/types';

const manifest = parsePackageManifest({
  schemaVersion: 1, id: SOCIAL_PACKAGE_ID, publisherId: 'com.tomni',
  name: 'Social', description: 'Optional social workspace', type: 'app',
  bundleKind: 'single', version: '1.0.0', engines: { tomni: '>=0.0.0' },
  modules: [{ id: SOCIAL_MODULE_ID, title: 'Social', surface: 'apps/social', pinnable: true, runtime: 'trusted-react', entrypoint: 'app.js' }],
  permissions: [...SOCIAL_PACKAGE_PERMISSIONS], dependencies: [],
  contributions: { version: 1, apps: [{ id: SOCIAL_MODULE_ID, title: 'Social', moduleId: SOCIAL_MODULE_ID }] },
  tags: ['social'],
});
const installed = { state: 'installed', enabled: true, compatible: true, revoked: false, installedTrust: 'signed-first-party', installedManifest: manifest } as unknown as PackageListing;
const buildProvenance = {
  sourceRepository: 'https://github.com/VNDT1625/TomniHubOs',
  commitHash: 'a'.repeat(40),
  buildTime: '2026-12-07T14:00:00.000Z',
  builder: 'tomny-package-apps-build@1',
  verificationChain: [
    'source-repository-resolved',
    'commit-hash-resolved',
    'artifact-integrity-computed',
    'signature-verified',
  ],
} as const;
const artifactIntegrity = `sha256-${'c'.repeat(64)}`;
const devManifest = parsePackageManifest({
  ...manifest,
  buildProvenance,
  artifact: {
    integrity: artifactIntegrity,
    sizeBytes: 42,
    signature: { algorithm: 'ed25519', keyId: 'tomni-store-dev-local', value: 'c2lnbmF0dXJl' },
  },
});
const devInstalled = {
  ...installed,
  installedTrust: 'dev-signed',
  installedVersion: '1.0.0',
  installedManifest: devManifest,
  installedProvenance: {
    source: 'store',
    scope: 'optional',
    version: '1.0.0',
    integrity: artifactIntegrity,
    buildProvenance,
  },
} as unknown as PackageListing;

describe('Social package activation boundary', () => {
  it('accepts only the installed first-party manifest with its complete permissions', () => {
    expect(canActivateSocialPackage(installed)).toBe(true);
    for (const delta of [
      { state: 'available' }, { enabled: false }, { compatible: false },
      { revoked: true }, { installedTrust: 'local-unsigned' },
      { installedManifest: undefined },
      { installedManifest: { ...manifest, id: 'com.tomni.other' } },
      { installedManifest: { ...manifest, publisherId: 'other' } },
      { installedManifest: { ...manifest, permissions: [] } },
      { installedManifest: { ...manifest, modules: [] } },
    ]) {
            expect(canActivateSocialPackage({ ...installed, ...delta } as PackageListing)).toBe(false);
    }
  });
  it('admits a dev-signed Social package only with matching signed build and installed provenance', () => {
    expect(canActivateSocialPackage(devInstalled)).toBe(true);
    const invalidListings = [
      { installedProvenance: undefined },
      { installedProvenance: { ...devInstalled.installedProvenance, source: 'bundled' } },
      { installedProvenance: { ...devInstalled.installedProvenance, scope: 'core' } },
      { installedProvenance: { ...devInstalled.installedProvenance, version: '2.0.0' } },
      { installedProvenance: { ...devInstalled.installedProvenance, integrity: `sha256-${'d'.repeat(64)}` } },
      { installedManifest: { ...devManifest, artifact: { ...devManifest.artifact!, signature: { ...devManifest.artifact!.signature, keyId: 'production-key' } } } },
      { installedManifest: { ...devManifest, buildProvenance: { ...buildProvenance, builder: 'untrusted-builder' } } },
    ];
    for (const patch of invalidListings) {
      expect(canActivateSocialPackage({ ...devInstalled, ...patch } as PackageListing)).toBe(false);
    }
  });
  it('does not expose the Social renderer or service as unconditional core startup', () => {
    const read = (p: string) => readFileSync(p, 'utf8');
    expect(read('packages/desktop/src/process/bridge/index.ts')).not.toContain('registerSocialBridge');
    expect(read('packages/desktop/src/renderer/components/layout/Router.tsx')).not.toContain("import('@renderer/pages/social')");
    expect(read('scripts/package-apps/build.ts')).toContain('packages/package-apps/social/src/entry.tsx');
    expect(read('packages/desktop/src/process/extensions/package-manager/packageBridge.ts')).toContain('canActivateSocialPackage');
  });
});
describe('Social runtime lease', () => {
  it('rejects queued and new work after revocation', async () => {
    const lease = createSocialRuntimeLease();
    const action = vi.fn(async () => 1);
    const rejected = expect(lease.run(action)).rejects.toThrow();
    await lease.close();
    await rejected;
    await expect(lease.run(action)).rejects.toThrow();
    expect(action).not.toHaveBeenCalled();
  });
  it('drains admitted work before closing resources and leaves a new activation independent', async () => {
    const lease = createSocialRuntimeLease();
    let finish!: (value: number) => void;
    const work = lease.run(() => new Promise<number>(resolve => { finish = resolve; }));
    await Promise.resolve();
    let closed = false;
    const closing = lease.close().then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    await expect(lease.run(async () => 0)).rejects.toThrow();
    finish(42);
    await expect(work).resolves.toBe(42);
    await closing;
    expect(closed).toBe(true);
    await expect(createSocialRuntimeLease().run(async () => 7)).resolves.toBe(7);
  });
});
