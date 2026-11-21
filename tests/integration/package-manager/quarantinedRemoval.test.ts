import { generateKeyPairSync, sign } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { packageSignaturePayload, type PackageManifest } from '@/common/packages';
import {
  computeArtifactIntegrity,
  createPackageManagerService,
  JsonPackageStateStore,
} from '@process/extensions/package-manager';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const PACKAGE_ID = 'com.community.quarantine-removal';
const VERSION = '1.0.0';
const KEY_ID = 'quarantine-removal-key';

/**
 * A signed package whose record is quarantined with PACKAGE_PAYLOAD_INCONSISTENT because a shipped file was rewritten
 * after signing. Its catalog entry is still known.
 */
const quarantinedPackage = async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'tomny-quarantine-removal-'));
  roots.push(rootDir);
  const payload = path.join(rootDir, 'packages', PACKAGE_ID, VERSION);
  await mkdir(path.join(payload, 'source'), { recursive: true });
  await writeFile(path.join(payload, 'source', 'index.js'), 'process.stdin.resume();');

  const artifact = await computeArtifactIntegrity(payload);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const unsigned: PackageManifest = {
    schemaVersion: 1,
    id: PACKAGE_ID,
    publisherId: 'com.community',
    name: 'Quarantine removal fixture',
    description: 'Quarantined package removal fixture',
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
  await writeFile(path.join(payload, 'tomny-package.json'), JSON.stringify(manifest));

  const filePath = path.join(rootDir, 'installed.json');
  const store = new JsonPackageStateStore(filePath);
  await store.initialize();
  await store.save({
    id: PACKAGE_ID,
    version: VERSION,
    state: 'quarantined',
    delivery: 'downloaded-package',
    enabled: false,
    installedAt: 1_000,
    updatedAt: 2_000,
    manifest,
    trust: 'signed-store',
    provenance: { source: 'store', scope: 'optional', version: VERSION, integrity: artifact.integrity },
    lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
  } as never);
  // Rewrite a shipped file after signing: the payload no longer matches the signed integrity.
  await writeFile(path.join(payload, 'source', 'index.js'), 'rewritten by the package itself');

  const trustedKeys = { [KEY_ID]: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const createService = () =>
    createPackageManagerService({
      rootDir,
      appVersion: '1.2.0',
      catalog: [{ manifest, delivery: 'downloaded-package', trust: 'signed-store', sourceDirectory: payload }],
      stateStore: new JsonPackageStateStore(filePath),
      trustedKeys,
    });
  const persistedRecords = async () =>
    (JSON.parse(await readFile(filePath, 'utf8')) as { packages: Array<Record<string, unknown>> }).packages;
  return { payload, createService, persistedRecords };
};

const exists = (target: string) =>
  access(target).then(
    () => true,
    () => false
  );

describe('removing a quarantined package', () => {
  it('lists it only when the Plugins view asks for unhealthy packages, and never as enabled', async () => {
    const { createService } = await quarantinedPackage();
    const service = createService();
    await service.initialize();

    const plain = await service.list({ installedOnly: true });
    expect(plain.map((listing) => listing.manifest.id)).not.toContain(PACKAGE_ID);

    const unhealthy = await service.list({ installedOnly: true, includeUnhealthy: true });
    expect(unhealthy).toEqual([
      expect.objectContaining({
        manifest: expect.objectContaining({ id: PACKAGE_ID }),
        state: 'quarantined',
        enabled: false,
        lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
      }),
    ]);
  });

  it('removes the payload, the installed record and its listing state, and announces the removal', async () => {
    const { payload, createService, persistedRecords } = await quarantinedPackage();
    const service = createService();
    await service.initialize();
    const events: Array<{ id: string; state: string }> = [];
    service.onStateChanged((event) => events.push({ id: event.id, state: event.state }));

    const listing = await service.uninstall(PACKAGE_ID);

    expect(listing).toMatchObject({ state: 'available', enabled: false });
    expect(await exists(payload)).toBe(false);
    expect((await persistedRecords()).find((record) => record.id === PACKAGE_ID)).toBeUndefined();
    // The connection registry drops this package's connection records and MCP catalog entries on 'available'.
    expect(events).toContainEqual({ id: PACKAGE_ID, state: 'available' });
  });
});
