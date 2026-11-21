import { generateKeyPairSync, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packageSignaturePayload, type PackageCatalogEntry, type PackageManifest } from '@/common/packages';
import {
  computeArtifactIntegrity,
  createPackageManagerService,
  JsonPackageStateStore,
  type PackageRecordCommittedEvent,
} from '@process/extensions/package-manager';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const PACKAGE_ID = 'com.community.record-commit-fixture';
const VERSION = '1.0.0';
const KEY_ID = 'record-commit-fixture-key';
const SOURCE = 'module.exports = 1;';
const ARTIFACT_URL = 'http://127.0.0.1:9/record-commit-fixture-1.0.0.tomni-package.json';

/** A Store artifact signed by a key the test pins, built the way the catalog ships it. */
const signedStoreArtifact = async () => {
  const stage = await mkdtemp(path.join(os.tmpdir(), 'tomni-record-commit-stage-'));
  roots.push(stage);
  await mkdir(path.join(stage, 'source'), { recursive: true });
  await writeFile(path.join(stage, 'source', 'index.js'), SOURCE);
  const artifact = await computeArtifactIntegrity(stage);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const unsigned: PackageManifest = {
    schemaVersion: 1,
    id: PACKAGE_ID,
    publisherId: 'com.community',
    name: 'Record commit fixture',
    description: 'Post-commit record event fixture',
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
 * A Store package installed on disk whose payload folder is missing. The record is seeded before the service starts,
 * so the first startup turns it into `needs-download`. The service is not initialized here.
 */
const setup = async (options: { withArtifactUrl?: boolean; readBytes?: () => Promise<Buffer | undefined> } = {}) => {
  const { withArtifactUrl = true } = options;
  const artifact = await signedStoreArtifact();
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'tomni-record-commit-'));
  roots.push(rootDir);
  const filePath = path.join(rootDir, 'installed.json');
  const seed = new JsonPackageStateStore(filePath);
  await seed.initialize();
  await seed.save({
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
  const store = new JsonPackageStateStore(filePath);
  const service = createPackageManagerService({
    rootDir,
    appVersion: '1.2.0',
    catalog: [entry],
    stateStore: store,
    trustedKeys: artifact.trustedKeys,
    allowLocalArtifactUrls: true,
    readArtifactBytes: readBytes,
  });
  const payload = path.join(rootDir, 'packages', PACKAGE_ID, VERSION);
  return { service, store, payload, readBytes };
};

/** Subscribes, then starts the service: the record ends up `needs-download` and nothing is downloaded. */
const startedWithMissingPayload = async (options?: Parameters<typeof setup>[0]) => {
  const fixture = await setup(options);
  const events: PackageRecordCommittedEvent[] = [];
  fixture.service.onRecordCommitted((event) => events.push(event));
  await fixture.service.initialize();
  return { ...fixture, events };
};

const STORE_EVENT_FIELDS = { version: VERSION, trust: 'signed-store', delivery: 'downloaded-package' } as const;

describe('Store install and uninstall commit events', () => {
  it('emits installed only after the record is committed, with its trust and delivery', async () => {
    const { service, store } = await setup();
    const observed: Array<{ event: PackageRecordCommittedEvent; stateAtEmit: string | undefined }> = [];
    service.onRecordCommitted((event) => observed.push({ event, stateAtEmit: store.get(PACKAGE_ID)?.state }));
    await service.initialize();

    await service.redownloadPackage(PACKAGE_ID);

    expect(observed).toEqual([
      {
        event: { id: PACKAGE_ID, kind: 'installed', ...STORE_EVENT_FIELDS },
        stateAtEmit: 'installed',
      },
    ]);
  });

  it('emits removed after an uninstall has removed the record', async () => {
    const { service, store, events } = await startedWithMissingPayload();
    const removedAtEmit: Array<string | undefined> = [];
    service.onRecordCommitted((event) => {
      if (event.kind === 'removed') removedAtEmit.push(store.get(PACKAGE_ID)?.state);
    });

    await service.uninstall(PACKAGE_ID);

    expect(events.filter((event) => event.kind === 'removed')).toEqual([
      { id: PACKAGE_ID, kind: 'removed', ...STORE_EVENT_FIELDS },
    ]);
    expect(removedAtEmit).toEqual([undefined]);
    expect(store.get(PACKAGE_ID)).toBeUndefined();
  });

  it('emits nothing when the download fails, and the package stays needs-download with no payload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, payload, events } = await startedWithMissingPayload({ readBytes: async () => undefined });

    await expect(service.redownloadPackage(PACKAGE_ID)).rejects.toThrow();

    expect(events).toEqual([]);
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'needs-download', enabled: false });
    await expect(access(payload)).rejects.toThrow();
  });

  it('does not revert a committed install when a record listener throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, store } = await setup();
    service.onRecordCommitted(() => {
      throw new Error('listener failure');
    });
    await service.initialize();

    await expect(service.redownloadPackage(PACKAGE_ID)).resolves.toMatchObject({ state: 'installed' });

    expect(store.get(PACKAGE_ID)).toMatchObject({ state: 'installed' });
  });

  it('stops delivering events after the subscription is removed', async () => {
    const { service, events } = await startedWithMissingPayload();
    const removed: PackageRecordCommittedEvent[] = [];
    const off = service.onRecordCommitted((event) => removed.push(event));
    off();

    await service.uninstall(PACKAGE_ID);

    expect(removed).toEqual([]);
    expect(events).toEqual([expect.objectContaining({ kind: 'removed' })]);
  });
});

describe('Store re-download is manual only', () => {
  it('does not download or emit a record event at startup', async () => {
    const { service, readBytes, events } = await startedWithMissingPayload();

    expect(readBytes).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'needs-download', enabled: false });
  });

  it('downloads only on an explicit request and leaves the package installed and disabled by default', async () => {
    const { service, store, readBytes, payload } = await startedWithMissingPayload();

    await expect(service.redownloadPackage(PACKAGE_ID)).resolves.toMatchObject({ state: 'installed', enabled: false });

    expect(readBytes).toHaveBeenCalledTimes(1);
    expect(readBytes).toHaveBeenCalledWith(ARTIFACT_URL);
    expect(store.get(PACKAGE_ID)).toMatchObject({ state: 'installed', enabled: false });
    await expect(readFile(path.join(payload, 'source', 'index.js'), 'utf8')).resolves.toBe(SOURCE);
  });

  it('enables after a successful install when asked, through the normal enable path', async () => {
    const { service, store } = await startedWithMissingPayload();

    await expect(service.redownloadPackage(PACKAGE_ID, { enable: true })).resolves.toMatchObject({
      state: 'installed',
      enabled: true,
    });

    expect(store.get(PACKAGE_ID)).toMatchObject({ state: 'installed', enabled: true });
  });

  it('keeps a package disabled and quarantined when the enable step rejects its payload', async () => {
    const { service, store, payload } = await setup();
    let tampered = false;
    // The install event fires after commit and before the enable step; changing the payload there makes the enable
    // step's own verification fail.
    service.onRecordCommitted(() => {
      if (tampered) return;
      tampered = true;
      writeFileSync(path.join(payload, 'source', 'index.js'), 'module.exports = "rewritten";');
    });
    await service.initialize();

    await expect(service.redownloadPackage(PACKAGE_ID, { enable: true })).resolves.toMatchObject({
      state: 'quarantined',
      enabled: false,
      lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
    });

    expect(store.get(PACKAGE_ID)).toMatchObject({ state: 'quarantined', enabled: false });
  });

  it('refuses a re-download for a package that is not waiting for one', async () => {
    const { service } = await startedWithMissingPayload();
    await service.redownloadPackage(PACKAGE_ID);

    await expect(service.redownloadPackage(PACKAGE_ID)).rejects.toThrow(/no missing Store payload/);
  });

  it('refuses a re-download for a package the catalog offers no artifact for', async () => {
    const { service, readBytes } = await startedWithMissingPayload({ withArtifactUrl: false });

    await expect(service.redownloadPackage(PACKAGE_ID)).rejects.toThrow(/no missing Store payload/);

    expect(readBytes).not.toHaveBeenCalled();
    await expect(service.status(PACKAGE_ID)).resolves.toMatchObject({ state: 'quarantined' });
  });
});
