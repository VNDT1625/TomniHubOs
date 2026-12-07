import { describe, expect, it } from 'vitest';
import type { PackageListing, PackageManifest } from '@/common/packages';
import { canEnablePackageListing } from '@/renderer/pages/hub/storePresentation';

const completeProvenance = {
  sourceRepository: 'https://github.com/VNDT1625/TomniHubOs',
  commitHash: 'a'.repeat(40),
  buildTime: '2026-12-08T00:00:00.000Z',
  builder: 'tomny-package-apps-build@1',
  verificationChain: [
    'source-repository-resolved',
    'commit-hash-resolved',
    'artifact-integrity-computed',
    'signature-verified',
  ],
} as const;
const integrity = `sha256-${'c'.repeat(64)}`;
const devManifest: PackageManifest = {
  schemaVersion: 1,
  id: 'com.tomni.example',
  publisherId: 'com.tomni',
  name: 'Example',
  description: 'Dev-signed fixture',
  type: 'app',
  bundleKind: 'single',
  version: '1.0.0',
  engines: { tomni: '>=1.0.0' },
  modules: [{ id: 'main', title: 'Main', surface: 'example/main', pinnable: true }],
  permissions: [],
  dependencies: [],
  tags: ['test'],
  buildProvenance: completeProvenance,
  artifact: {
    integrity,
    sizeBytes: 42,
    signature: { algorithm: 'ed25519', keyId: 'tomni-store-dev-local', value: 'c2lnbmF0dXJl' },
  },
};

const baseListing = (overrides: Partial<PackageListing> = {}): PackageListing =>
  ({
    manifest: devManifest,
    delivery: 'downloaded-package',
    trust: 'signed-store',
    state: 'installed',
    updateAvailable: false,
    compatible: true,
    enabled: false,
    ...overrides,
  }) as PackageListing;

const validDevListing = (overrides: Partial<PackageListing> = {}): PackageListing =>
  baseListing({
    trust: 'dev-signed',
    installedTrust: 'dev-signed',
    installedVersion: devManifest.version,
    installedManifest: devManifest,
    installedProvenance: {
      source: 'store',
      scope: 'optional',
      version: devManifest.version,
      integrity,
      buildProvenance: completeProvenance,
    },
    ...overrides,
  });

describe('Store activation admission display', () => {
  it('blocks dev-signed activation when durable provenance is missing or incomplete', () => {
    expect(canEnablePackageListing(validDevListing({ installedProvenance: undefined }))).toBe(false);
    expect(canEnablePackageListing(validDevListing({ installedManifest: undefined }))).toBe(false);
    expect(
      canEnablePackageListing(
        validDevListing({
          installedProvenance: {
            ...validDevListing().installedProvenance!,
            buildProvenance: { ...completeProvenance, builder: '' },
          },
        })
      )
    ).toBe(false);
    expect(
      canEnablePackageListing(
        validDevListing({
          installedProvenance: {
            ...validDevListing().installedProvenance!,
            buildProvenance: {
              ...completeProvenance,
              verificationChain: completeProvenance.verificationChain.slice(0, 3) as unknown as typeof completeProvenance.verificationChain,
            },
          },
        })
      )
    ).toBe(false);
  });

  it('allows dev-signed activation only with exact source, scope, version, integrity and build evidence', () => {
    expect(canEnablePackageListing(validDevListing())).toBe(true);
    expect(
      canEnablePackageListing(
        validDevListing({ installedProvenance: { ...validDevListing().installedProvenance!, source: 'bundled' } })
      )
    ).toBe(false);
    expect(
      canEnablePackageListing(
        validDevListing({ installedProvenance: { ...validDevListing().installedProvenance!, scope: 'core' } })
      )
    ).toBe(false);
    expect(
      canEnablePackageListing(
        validDevListing({ installedProvenance: { ...validDevListing().installedProvenance!, version: '9.9.9' } })
      )
    ).toBe(false);
    expect(
      canEnablePackageListing(
        validDevListing({ installedProvenance: { ...validDevListing().installedProvenance!, integrity: `sha256-${'d'.repeat(64)}` } })
      )
    ).toBe(false);
    expect(canEnablePackageListing(validDevListing({ installedVersion: '9.9.9' }))).toBe(false);
  });

  it('blocks quarantined, failed, revoked and incompatible listings regardless of trust', () => {
    expect(canEnablePackageListing(baseListing({ state: 'quarantined' }))).toBe(false);
    expect(canEnablePackageListing(baseListing({ state: 'failed' }))).toBe(false);
    expect(canEnablePackageListing(baseListing({ installedTrust: 'unsigned-revoked' }))).toBe(false);
    expect(canEnablePackageListing(baseListing({ compatible: false }))).toBe(false);
    expect(canEnablePackageListing(baseListing({ revoked: true }))).toBe(false);
  });
});
