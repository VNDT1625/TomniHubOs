/**
 * Two devices, one account (docs/platform/store-app-sync-design.md section 12, integration rows "Uninstall on device A"
 * and "Reporting seam"). Each device has its own package root and its own library runtime. Both report to one account
 * client double. An uninstall on device A must leave device B's files and record untouched, and each committed Store
 * change must produce exactly one intent for the device that made it.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {},
  dialog: {},
  ipcMain: {},
  MessageChannelMain: {},
  safeStorage: {},
}));

import { packageSignaturePayload, type PackageCatalogEntry, type PackageManifest } from '@/common/packages';
import type { LibraryRow } from '@/common/packages/libraryContract';
import type { AccountLibrarySyncClient } from '@process/extensions/package-manager/library/accountLibrarySync';
import { createTomniCatalogProvider } from '@process/extensions/package-manager/catalog-federation/providers';
import { DeviceState } from '@process/extensions/package-manager/library/deviceState';
import { SyncOutbox } from '@process/extensions/package-manager/library/syncOutbox';
import {
  computeArtifactIntegrity,
  createPackageManagerService,
  JsonPackageStateStore,
} from '@process/extensions/package-manager';
import { createLibraryAccountRuntime } from '@process/extensions/package-manager/packageBridge';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const PACKAGE_ID = 'org.example.two-device-app';
const VERSION = '1.0.0';
const KEY_ID = 'two-device-fixture-key';
const SOURCE = 'module.exports = 1;';
const ARTIFACT_URL = 'http://127.0.0.1:9/two-device-app-1.0.0.tomni-package.json';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const DEVICE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEVICE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN = 'two-device-token-sentinel-0123456789';
const NOW = Date.parse('2026-10-16T10:00:00.000Z');

type SentIntent = { deviceId: string; state: string; packageId: string };

/** A Store artifact signed by a key the test pins, built the way the catalog ships it. */
const signedStoreArtifact = async () => {
  const stage = await mkdtemp(path.join(os.tmpdir(), 'tomni-two-device-stage-'));
  roots.push(stage);
  await mkdir(path.join(stage, 'source'), { recursive: true });
  await writeFile(path.join(stage, 'source', 'index.js'), SOURCE);
  const artifact = await computeArtifactIntegrity(stage);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const unsigned = {
    schemaVersion: 1,
    id: PACKAGE_ID,
    publisherId: 'com.community',
    name: 'Two device fixture',
    description: 'Two-device isolation fixture',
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
  return { manifest, bundle, trustedKeys };
};

type Artifact = Awaited<ReturnType<typeof signedStoreArtifact>>;

const exists = (target: string): Promise<boolean> =>
  access(target).then(
    () => true,
    () => false,
  );

/** One device: its own package root, state file and service. Nothing is shared with the other device. */
const deviceFixture = async (artifact: Artifact, deviceId: string) => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), `tomni-two-device-${deviceId.slice(0, 1)}-`));
  roots.push(rootDir);
  const store = new JsonPackageStateStore(path.join(rootDir, 'installed.json'));
  await store.initialize();
  const entry: PackageCatalogEntry = {
    manifest: artifact.manifest,
    delivery: 'downloaded-package',
    trust: 'signed-store',
    artifactUrl: ARTIFACT_URL,
  };
  const service = createPackageManagerService({
    rootDir,
    appVersion: '1.2.0',
    catalog: [entry],
    stateStore: store,
    trustedKeys: artifact.trustedKeys,
    allowLocalArtifactUrls: true,
    readArtifactBytes: async () => Buffer.from(JSON.stringify(artifact.bundle)),
  });
  await service.initialize();
  return { rootDir, store, service, payload: path.join(rootDir, 'packages', PACKAGE_ID, VERSION), deviceId };
};

type Device = Awaited<ReturnType<typeof deviceFixture>>;

/** Account client double shared by both devices. Records every intent with the device that sent it. */
const recordingAccount = () => {
  const sent: SentIntent[] = [];
  const client: AccountLibrarySyncClient = {
    applyIntent: vi.fn(async (_session, input) => {
      const intent = input as SentIntent;
      sent.push({ deviceId: intent.deviceId, state: intent.state, packageId: intent.packageId });
      return { ok: true as const, value: {} as LibraryRow };
    }),
    readSnapshot: vi.fn(async () => ({ ok: true as const, value: [] as readonly LibraryRow[] })),
    readOnboarding: vi.fn(async () => ({ ok: true as const, value: null })),
    readDeviceRows: vi.fn(async () => ({ ok: true as const, value: [] as readonly LibraryRow[] })),
  };
  const session = {
    snapshot: () => ({ phase: 'authenticated' as const, accountId: ACCOUNT }),
    requireOnlineSession: () => ({ accessToken: TOKEN, accountId: ACCOUNT }),
  };
  /** Subscribes the device's library runtime to its own service. */
  const attach = (device: Device): void => {
    createLibraryAccountRuntime({
      packages: device.service as never,
      session: session as never,
      client,
      deviceState: new DeviceState({ directory: device.rootDir, now: () => NOW, createId: () => device.deviceId }),
      outbox: new SyncOutbox({ filePath: path.join(device.rootDir, 'outbox.json'), now: () => NOW }),
      ready: async () => {},
      now: () => NOW,
    }).subscribe();
  };
  return { sent, attach };
};

describe('two devices, one account: local isolation and reporting', () => {
  it('an uninstall on device A leaves device B files and record untouched', async () => {
    const artifact = await signedStoreArtifact();
    const deviceA = await deviceFixture(artifact, DEVICE_A);
    const deviceB = await deviceFixture(artifact, DEVICE_B);

    await deviceA.service.install(PACKAGE_ID);
    await deviceB.service.install(PACKAGE_ID);
    expect(deviceA.store.get(PACKAGE_ID)).toMatchObject({ state: 'installed', version: VERSION });
    expect(deviceB.store.get(PACKAGE_ID)).toMatchObject({ state: 'installed', version: VERSION });
    expect(await exists(deviceA.payload)).toBe(true);
    expect(await exists(deviceB.payload)).toBe(true);

    await deviceA.service.uninstall(PACKAGE_ID);

    expect(deviceA.store.get(PACKAGE_ID)).toBeUndefined();
    expect(await exists(deviceA.payload)).toBe(false);
    expect(deviceB.store.get(PACKAGE_ID)).toMatchObject({ state: 'installed', version: VERSION, enabled: true });
    expect(await exists(deviceB.payload)).toBe(true);
  });

  it('reports exactly one intent per committed change, from the device that made it, and never a removal from device B', async () => {
    const artifact = await signedStoreArtifact();
    const deviceA = await deviceFixture(artifact, DEVICE_A);
    const deviceB = await deviceFixture(artifact, DEVICE_B);
    const account = recordingAccount();
    account.attach(deviceA);
    account.attach(deviceB);

    await deviceA.service.install(PACKAGE_ID);
    await vi.waitFor(() => expect(account.sent).toHaveLength(1));
    await deviceB.service.install(PACKAGE_ID);
    await vi.waitFor(() => expect(account.sent).toHaveLength(2));
    await deviceA.service.uninstall(PACKAGE_ID);
    await vi.waitFor(() => expect(account.sent).toHaveLength(3));

    expect(account.sent).toEqual([
      { deviceId: DEVICE_A, state: 'installed', packageId: PACKAGE_ID },
      { deviceId: DEVICE_B, state: 'installed', packageId: PACKAGE_ID },
      { deviceId: DEVICE_A, state: 'removed', packageId: PACKAGE_ID },
    ]);
  });

  it('a federation caller (catalog provider) reports one intent for its install and one for its uninstall', async () => {
    const artifact = await signedStoreArtifact();
    const device = await deviceFixture(artifact, DEVICE_A);
    const account = recordingAccount();
    account.attach(device);
    const provider = createTomniCatalogProvider(device.service);
    const { install, uninstall } = provider;
    if (!install || !uninstall) throw new Error('catalog provider exposes no install actions');

    await install(PACKAGE_ID, 'ZZ', {} as never);
    await vi.waitFor(() => expect(account.sent).toHaveLength(1));
    await uninstall(PACKAGE_ID, 'ZZ', {} as never);
    await vi.waitFor(() => expect(account.sent).toHaveLength(2));

    expect(account.sent).toEqual([
      { deviceId: DEVICE_A, state: 'installed', packageId: PACKAGE_ID },
      { deviceId: DEVICE_A, state: 'removed', packageId: PACKAGE_ID },
    ]);
  });
});
