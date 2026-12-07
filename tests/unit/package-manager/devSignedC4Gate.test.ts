import { describe, expect, it } from 'vitest';
import type { PackageListing, PackageManifest } from '@/common/packages';
import {
  createC4SurfaceAiOperationDispatcher,
  createPackageRuntimeRegistry,
} from '@process/extensions/package-manager';
import { createSurfaceAiRuntimeTransportRegistry } from '@process/resources/packageCapability/surfaceAiRuntimeTransport';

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
const integrity = `sha256-${'c'.repeat(64)}`;
const manifest: PackageManifest = {
  schemaVersion: 1,
  id: 'com.tomni.c4-dev-surface',
  publisherId: 'com.tomni',
  name: 'Development Surface',
  description: 'A local development Surface for C4 trust-gate tests.',
  type: 'app',
  bundleKind: 'single',
  version: '1.0.0',
  engines: { tomni: '>=0.0.0' },
  modules: [{ id: 'surface', title: 'Surface', surface: 'apps/surface', pinnable: true, runtime: 'trusted-react', entrypoint: 'app.js' }],
  permissions: [],
  dependencies: [],
  tags: ['test'],
  buildProvenance,
  artifact: {
    integrity,
    sizeBytes: 42,
    signature: { algorithm: 'ed25519', keyId: 'tomni-store-dev-local', value: 'c2lnbmF0dXJl' },
  },
};
const listing: PackageListing = {
  manifest,
  delivery: 'downloaded-package',
  trust: 'dev-signed',
  state: 'installed',
  installedVersion: manifest.version,
  installedManifest: manifest,
  installedTrust: 'dev-signed',
  installedProvenance: {
    source: 'store',
    scope: 'optional',
    version: manifest.version,
    integrity,
    buildProvenance,
  },
  updateAvailable: false,
  compatible: true,
  enabled: true,
};
const identity = { packageId: manifest.id, packageVersion: manifest.version, publisherId: manifest.publisherId };
const readiness = {
  selection: {
    surface: identity,
    operation: { id: 'surface.read', capability: 'workspace.read', inputSchemaVersion: 1, dataClasses: ['workspace'], destinationIds: [] },
  },
  consent: {},
  runtime: { surface: identity, ownerId: 'renderer-1', runtimeId: 'runtime-1', moduleId: 'surface', artifactIntegrity: integrity },
} as never;
const makeDispatcher = (current: PackageListing) =>
  createC4SurfaceAiOperationDispatcher({
    service: {
      status: async () => structuredClone(current),
      contributions: async () => ({
        snapshot: { revision: 1, packageIds: [manifest.id], apps: [], activityGroups: [], subtabs: [], commands: [], settings: [] },
        diagnostics: [],
      }),
    } as never,
    runtimeRegistry: createPackageRuntimeRegistry(),
    transportRegistry: createSurfaceAiRuntimeTransportRegistry(),
    consentStore: {} as never,
    enabled: () => false,
    kernel: {} as never,
    trust: { trustBroker: {} as never, origin: 'tomny-dev-test' } as never,
    readiness,
  });

describe('C4 dev-signed provenance gate', () => {
  it('admits a dev-signed installed Surface only with matching signed build provenance', async () => {
    await expect(makeDispatcher(listing)).resolves.toBeDefined();
  });

  it.each([
    ['missing installed provenance', { installedProvenance: undefined }],
    ['wrong signing key', { installedManifest: { ...manifest, artifact: { ...manifest.artifact!, signature: { ...manifest.artifact!.signature, keyId: 'production-key' } } } }],
    ['mismatched install source', { installedProvenance: { ...listing.installedProvenance!, source: 'bundled' } }],
    ['mismatched install scope', { installedProvenance: { ...listing.installedProvenance!, scope: 'core' } }],
    ['mismatched install version', { installedProvenance: { ...listing.installedProvenance!, version: '9.9.9' } }],
    ['mismatched installed version', { installedVersion: '9.9.9' }],
    ['mismatched artifact integrity', { installedProvenance: { ...listing.installedProvenance!, integrity: `sha256-${'d'.repeat(64)}` } }],
    ['mismatched signed build evidence', { installedProvenance: { ...listing.installedProvenance!, buildProvenance: { ...buildProvenance, commitHash: 'b'.repeat(40) } } }],
  ])('rejects dev-signed C4 without %s', async (_label, patch) => {
    await expect(makeDispatcher({ ...listing, ...patch } as PackageListing)).rejects.toThrow('SURFACE_AI_ACCESS_SURFACE_UNAVAILABLE');
  });
});
