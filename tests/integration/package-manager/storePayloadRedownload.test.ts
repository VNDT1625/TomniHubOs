import { generateKeyPairSync, sign } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packageSignaturePayload, type PackageCatalogEntry, type PackageManifest } from '@/common/packages';
import {
  computeArtifactIntegrity,
  createPackageManagerService,
  JsonPackageStateStore,
} from '@process/extensions/package-manager';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const PACKAGE_ID = 'com.community.store-redownload-fixture';
const VERSION = '1.0.0';
const KEY_ID = 'store-redownload-fixture-key';
const SOURCE = 'module.exports = 1;';
/** A loopback artifact: the local development transport serves its bytes, so the real download path runs. */
const ARTIFACT_URL = 'http://127.0.0.1:9/store-redownload-fixture-1.0.0.tomni-package.json';

/** A Store artifact signed by a key the test pins, built the way the catalog ships it. */
const signedStoreArtifact = async () => {
  const stage = await mkdtemp(path.join(os.tmpdir(), 'tomni-store-redownload-stage-'));
  roots.push(stage);
  await mkdir(path.join(stage, 'source'), { recursive: true });
  await writeFile(path.join(stage, 'source', 'index.js'), SOURCE);
  const artifact = await computeArtifactIntegrity(stage);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const unsigned: PackageManifest = {
    schemaVersion: 1,
    id: PACKAGE_ID,
    publisherId: 'com.community',
    name: 'Store redownload fixture',
    description: 'Store payload redownload fixture',
    type: 'agent-capsule',
    bundleKind: 'single',
    version: VERSION,
    engines: { tomni: '>=0.0.0' },
    modules: [],
    permissions: ['mcp.server.stdio'],
    dependencies: [],
    tags: ['mcp'],
    artifact: { ...artifact, signature: { algorithm: 'ed25519', keyId: KEY_ID, value: '' } },
  } as PackageManifest;
  const manifest: PackageManifest = {
    ...unsigned,
    artifact: {
      ...unsigned.artifact!,
      signature: {
        ...unsigned.artifact!.signature,
        value: sign(null, Buffer.from(packageSignaturePayload(unsigned)), privateKey).toString('base64'),
      },
    },
  };
  const bundle = {
    format: 'tomni-package-bundle-v1',
    manifest,
    files: { 'source/index.js': Buffer.from(SOURCE).toString('base64') },
  };
  const trustedKeys = { [KEY_ID]: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  return { manifest, bundle, trustedKeys, integrity: artifact.integrity };
};

/**
 * An installed Store package whose payload folder is gone. The catalog either offers the artifact (`withArtifactUrl`)
 * or only knows the package locally, as a repo-converted plugin does.
 */
const setup = async (options: { withArtifactUrl?: boolean; readBytes?: () => Promise<Buffer | undefined> } = {}) => {
  const { withArtifactUrl = true } = options;
  const artifact = await signedStoreArtifact();
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'tomni-store-redownload-'));
  roots.push(rootDir);
  const filePath = path.join(rootDir, 'installed.json');
  const store = new JsonPackageStateStore(filePath);
  await store.initialize();
  await store.save({
    id: PACKAGE_ID,
    version: VERSION,
    state: 'installed',
    delivery: 'downloaded-package',
    enabled: true,
    installedAt: 1_000,
    updatedAt: 2_000,
    manifest: artifact.manifest,
    trust: 'signed-store',
    provenance: { source: 'store', scope: 'optional', version: VERSION, integrity: artifact.integrity },
  } as never);
  const entry: PackageCatalogEntry = withArtifactUrl
    ? { manifest: artifact.manifest, delivery: 'downloaded-package', trust: 'signed-store', artifactUrl: ARTIFACT_URL }
    : { manifest: artifact.manifest, delivery: 'downloaded-package', trust: 'signed-store' };
  const readBytes = vi.fn(options.readBytes ?? (async () => Buffer.from(JSON.stringify(artifact.bundle))));
  const service = createPackageManagerService({
    rootDir,
    appVersion: '1.2.0',
    catalog: [entry],
    stateStore: new JsonPackageStateStore(filePath),
    trustedKeys: artifact.trustedKeys,
    allowLocalArtifactUrls: true,
    readArtifactBytes: readBytes,
  });
  const payload = path.join(rootDir, 'packages', PACKAGE_ID, VERSION);
  const persisted = async () =>
    (JSON.parse(await readFile(filePath, 'utf8')) as { packages: Array<Record<string, unknown>> }).packages.find(
      (record) => record.id === PACKAGE_ID
    );
  return { service, payload, readBytes, persisted };
};

describe('Store payload re-download', () => {
  it('marks a Store package with a missing payload needs-download instead of quarantining it', async () => {
    const { service, persisted } = await setup();

    await service.initialize();

    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({
      state: 'needs-download',
      enabled: false,
      lastError: 'PACKAGE_PAYLOAD_MISSING',
    });
    expect(await persisted()).toMatchObject({ state: 'needs-download', enabled: false });
    expect((await service.contributions()).diagnostics).toEqual([
      expect.objectContaining({ packageId: PACKAGE_ID, code: 'payload-missing' }),
    ]);
  });

  it('does not download at startup; the download happens only when the person asks for it', async () => {
    const { service, payload, readBytes, persisted } = await setup();
    await service.initialize();

    expect(readBytes).not.toHaveBeenCalled();
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'needs-download' });

    await expect(service.install(PACKAGE_ID)).resolves.toMatchObject({ state: 'installed' });

    expect(readBytes).toHaveBeenCalledWith(ARTIFACT_URL);
    expect(await persisted()).toMatchObject({ state: 'installed' });
    await expect(readFile(path.join(payload, 'source', 'index.js'), 'utf8')).resolves.toBe(SOURCE);
  });

  it('keeps the package needs-download when the request fails, leaves no partial payload, and rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, payload } = await setup({ readBytes: async () => undefined });
    await service.initialize();

    await expect(service.install(PACKAGE_ID)).rejects.toThrow();

    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'needs-download', enabled: false });
    await expect(access(payload)).rejects.toThrow();
  });

  it('removes the record and files when the person removes it, so the Store offers a normal download again', async () => {
    const { service, payload, readBytes, persisted } = await setup();
    await service.initialize();

    await service.uninstall(PACKAGE_ID);

    expect(readBytes).not.toHaveBeenCalled();
    expect(await persisted()).toBeUndefined();
    await expect(access(payload)).rejects.toThrow();
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'available', enabled: false });
    await expect(service.status(PACKAGE_ID)).resolves.not.toMatchObject({ state: 'needs-download' });
  });

  it('does not download again a package whose payload is present but changed', async () => {
    const { service, payload, readBytes, persisted } = await setup();
    await mkdir(path.join(payload, 'source'), { recursive: true });
    await writeFile(path.join(payload, 'source', 'index.js'), 'module.exports = "rewritten";');
    await service.initialize();

    expect(readBytes).not.toHaveBeenCalled();
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'quarantined', enabled: false });
    expect(await persisted()).toMatchObject({ state: 'quarantined', lastError: 'PACKAGE_PAYLOAD_INCONSISTENT' });
  });

  it('keeps quarantine for a package the catalog offers no artifact for, as a repo-converted plugin is', async () => {
    const { service, readBytes } = await setup({ withArtifactUrl: false });
    await service.initialize();

    expect(readBytes).not.toHaveBeenCalled();
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({
      state: 'quarantined',
      lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
    });
  });
});
