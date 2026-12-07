import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PackageBuildProvenance, PackageCatalogEntry, PackageInstallProvenance, PackageManifest } from '@/common/packages';
import { packageSignaturePayload } from '@/common/packages';
import {
  computeArtifactIntegrity,
  createPackageManagerService,
  JsonPackageStateStore,
} from '@process/extensions/package-manager';

const LOCAL_DEV_STORE_KEY_ID = 'tomni-store-dev-local';
const BUILD_PROVENANCE: PackageBuildProvenance = {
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
};
const roots: string[] = [];

const tempRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-store-audit-'));
  roots.push(root);
  return root;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const createSignedEntry = async (options: {
  id: string;
  publisherId: string;
  keyId: string;
  trust: 'dev-signed' | 'signed-store';
  runtime: 'trusted-react' | 'sandboxed-web';
}): Promise<{ entry: PackageCatalogEntry; publicKey: string; sourceDirectory: string }> => {
  const sourceDirectory = await tempRoot();
  const entrypoint = options.runtime === 'sandboxed-web' ? 'index.html' : 'app.js';
  const payload = options.runtime === 'sandboxed-web' ? '<main>ready</main>' : 'export const ready = true;\n';
  await writeFile(path.join(sourceDirectory, entrypoint), payload);
  const artifact = await computeArtifactIntegrity(sourceDirectory);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const unsignedManifest: PackageManifest = {
    schemaVersion: 1,
    id: options.id,
    publisherId: options.publisherId,
    name: 'Store lifecycle audit fixture',
    description: 'Ephemeral signed package for lifecycle regression tests.',
    type: 'app',
    bundleKind: 'single',
    version: '1.0.0',
    engines: { tomni: '>=0.0.0' },
    modules: [
      {
        id: 'main',
        title: 'Main',
        surface: 'audit/main',
        pinnable: true,
        runtime: options.runtime,
        entrypoint,
      },
    ],
    ...(options.runtime === 'trusted-react'
      ? { contributions: { version: 1 as const, apps: [{ id: 'main', title: 'Audit fixture', moduleId: 'main' }] } }
      : {}),
    permissions: [],
    dependencies: [],
    tags: ['audit'],
    buildProvenance: BUILD_PROVENANCE,
    artifact: {
      ...artifact,
      signature: { algorithm: 'ed25519', keyId: options.keyId, value: '' },
    },
  };
  const manifest: PackageManifest = {
    ...unsignedManifest,
    artifact: {
      ...unsignedManifest.artifact!,
      signature: {
        ...unsignedManifest.artifact!.signature,
        value: sign(null, Buffer.from(packageSignaturePayload(unsignedManifest)), privateKey).toString('base64'),
      },
    },
  };
  await writeFile(path.join(sourceDirectory, 'tomny-package.json'), JSON.stringify(manifest));
  return {
    entry: {
      manifest,
      delivery: 'downloaded-package',
      trust: options.trust,
      artifactUrl: 'https://store.example.test/' + options.id + '.tomny',
      sourceDirectory,
    },
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    sourceDirectory,
  };
};

describe('Store package lifecycle audit', () => {
  it('keeps dev-signed trust isolated and quarantines a persisted record without durable provenance', async () => {
    const rootDir = await tempRoot();
    const id = 'com.tomni.audit-dev';
    const fixture = await createSignedEntry({
      id,
      publisherId: 'com.tomni',
      keyId: LOCAL_DEV_STORE_KEY_ID,
      trust: 'dev-signed',
      runtime: 'trusted-react',
    });
    const stateFile = path.join(rootDir, 'installed.json');
    const trustedKeys = { [LOCAL_DEV_STORE_KEY_ID]: fixture.publicKey };
    const createService = (stateStore: JsonPackageStateStore) =>
      createPackageManagerService({
        rootDir,
        appVersion: '1.2.0',
        catalog: [fixture.entry],
        stateStore,
        trustedKeys,
        allowLocalArtifactUrls: true,
      });
    const stateStore = new JsonPackageStateStore(stateFile);
    await stateStore.initialize();
        const service = createService(stateStore);
    await service.initialize();
    const installedListing = await service.install(id);
    expect(installedListing).toMatchObject({
      state: 'installed',
      enabled: true,
      trust: 'dev-signed',
      installedVersion: '1.0.0',
      installedTrust: 'dev-signed',
      installedProvenance: {
        source: 'store',
        scope: 'optional',
        version: '1.0.0',
        integrity: fixture.entry.manifest.artifact?.integrity,
        buildProvenance: BUILD_PROVENANCE,
      },
    });

    const restartedStore = new JsonPackageStateStore(stateFile);
    const restarted = createService(restartedStore);
    await restarted.initialize();
    await expect(restarted.status(id)).resolves.toMatchObject({
      state: 'installed',
      enabled: true,
      installedTrust: 'dev-signed',
    });

    const persisted = restartedStore.get(id);
    expect(persisted?.provenance).toBeDefined();
    const incomplete = structuredClone(persisted!);
    delete incomplete.provenance;
    await restartedStore.save(incomplete);
    const incompleteRestart = createService(new JsonPackageStateStore(stateFile));
    await incompleteRestart.initialize();
    await expect(incompleteRestart.status(id)).resolves.toMatchObject({
      state: 'quarantined',
      enabled: false,
      installedTrust: 'dev-signed',
      lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
    });
  });

  it.each(['sourceRepository', 'commitHash', 'buildTime', 'builder', 'verificationChain'] as const)(
    'quarantines a dev-signed install when persisted provenance omits %s',
    async (missingField) => {
      const rootDir = await tempRoot();
      const id = 'com.tomni.audit-dev-' + missingField.toLowerCase();
      const fixture = await createSignedEntry({
        id,
        publisherId: 'com.tomni',
        keyId: LOCAL_DEV_STORE_KEY_ID,
        trust: 'dev-signed',
        runtime: 'trusted-react',
      });
      const stateFile = path.join(rootDir, 'installed.json');
      const createService = (stateStore: JsonPackageStateStore) =>
        createPackageManagerService({
          rootDir,
          appVersion: '1.2.0',
          catalog: [fixture.entry],
          stateStore,
          trustedKeys: { [LOCAL_DEV_STORE_KEY_ID]: fixture.publicKey },
          allowLocalArtifactUrls: true,
        });
      const stateStore = new JsonPackageStateStore(stateFile);
      await stateStore.initialize();
      const service = createService(stateStore);
      await service.initialize();
      await expect(service.install(id)).resolves.toMatchObject({ state: 'installed', trust: 'dev-signed' });

      const persisted = stateStore.get(id);
      expect(persisted?.provenance?.buildProvenance).toEqual(BUILD_PROVENANCE);
      const incompleteBuild = { ...persisted!.provenance!.buildProvenance } as unknown as Record<string, unknown>;
      delete incompleteBuild[missingField];
      await stateStore.save({
        ...persisted!,
        provenance: {
          ...persisted!.provenance!,
          buildProvenance: incompleteBuild as unknown as PackageBuildProvenance,
        },
      });

      const restarted = createService(new JsonPackageStateStore(stateFile));
      await restarted.initialize();
      await expect(restarted.status(id)).resolves.toMatchObject({
        state: 'quarantined',
        enabled: false,
        installedTrust: 'dev-signed',
        lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
      });
    }
  );

  it.each([
    ['source', { source: 'bundled' }],
    ['scope', { scope: 'core' }],
    ['version', { version: '9.9.9' }],
    ['integrity', { integrity: `sha256-${'d'.repeat(64)}` }],
  ] as Array<[string, Partial<PackageInstallProvenance>]>)(
    'quarantines a dev-signed install when persisted %s does not match the signed artifact',
    async (field, patch) => {
      const rootDir = await tempRoot();
      const id = `com.tomni.audit-provenance-${field}`;
      const fixture = await createSignedEntry({
        id,
        publisherId: 'com.tomni',
        keyId: LOCAL_DEV_STORE_KEY_ID,
        trust: 'dev-signed',
        runtime: 'trusted-react',
      });
      const stateFile = path.join(rootDir, 'installed.json');
      const createService = (stateStore: JsonPackageStateStore) =>
        createPackageManagerService({
          rootDir,
          appVersion: '1.2.0',
          catalog: [fixture.entry],
          stateStore,
          trustedKeys: { [LOCAL_DEV_STORE_KEY_ID]: fixture.publicKey },
          allowLocalArtifactUrls: true,
        });
      const stateStore = new JsonPackageStateStore(stateFile);
      await stateStore.initialize();
      const service = createService(stateStore);
      await service.initialize();
      await expect(service.install(id)).resolves.toMatchObject({ state: 'installed', enabled: true, trust: 'dev-signed' });

      const persisted = stateStore.get(id);
      expect(persisted?.provenance).toBeDefined();
      await stateStore.save({
        ...persisted!,
        provenance: { ...persisted!.provenance!, ...patch },
      });

      const restarted = createService(new JsonPackageStateStore(stateFile));
      await restarted.initialize();
      await expect(restarted.status(id)).resolves.toMatchObject({
        state: 'quarantined',
        enabled: false,
        installedTrust: 'dev-signed',
        lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
      });
    }
  );

  it('rejects the local development signing key when a catalog labels it as production signed-store trust', async () => {
    const rootDir = await tempRoot();
    const fixture = await createSignedEntry({
      id: 'com.tomni.audit-key-tier',
      publisherId: 'com.tomni',
      keyId: LOCAL_DEV_STORE_KEY_ID,
      trust: 'dev-signed',
      runtime: 'trusted-react',
    });
    expect(() =>
      createPackageManagerService({
        rootDir,
        appVersion: '1.2.0',
        catalog: [{ ...fixture.entry, trust: 'signed-store' }],
        trustedKeys: { [LOCAL_DEV_STORE_KEY_ID]: fixture.publicKey },
        allowLocalArtifactUrls: true,
      })
    ).toThrow(/local development Store key as production trust/i);
  });

  it('moves a missing signed Store payload to needs-download and repairs it disabled before explicit re-enable', async () => {
    const rootDir = await tempRoot();
    const id = 'org.example.audit-redownload';
    const version = '1.0.0';
    const fixture = await createSignedEntry({
      id,
      publisherId: 'org.example',
      keyId: 'store-audit-key',
      trust: 'signed-store',
      runtime: 'sandboxed-web',
    });
    const stateFile = path.join(rootDir, 'installed.json');
    const createService = (stateStore: JsonPackageStateStore) =>
      createPackageManagerService({
        rootDir,
        appVersion: '1.2.0',
        catalog: [fixture.entry],
        stateStore,
        trustedKeys: { 'store-audit-key': fixture.publicKey },
        isPackageSandboxActive: () => false,
        reservePackageSandboxMutation: () => ({ release: () => undefined }),
      });
    const stateStore = new JsonPackageStateStore(stateFile);
    await stateStore.initialize();
    const service = createService(stateStore);
    await service.initialize();
    await expect(service.install(id)).resolves.toMatchObject({ state: 'installed', enabled: true });

    await rm(path.join(rootDir, 'packages', id, version), { recursive: true, force: true });
    const restarted = createService(new JsonPackageStateStore(stateFile));
    await restarted.initialize();
    await expect(restarted.status(id)).resolves.toMatchObject({
      state: 'needs-download',
      enabled: false,
      lastError: 'PACKAGE_PAYLOAD_MISSING',
    });

    const repaired = await restarted.redownloadPackage(id);
    expect(repaired.state).toBe('installed');
    expect(repaired.enabled).toBe(false);
    expect(repaired.lastError).toBeUndefined();
    await expect(restarted.enable(id)).resolves.toMatchObject({ state: 'installed', enabled: true });
  });
});
