/**
 * Live public Store install/uninstall/reinstall smoke with an isolated temporary profile.
 * This MUST NOT use Electron's real userData, and it requires a public signed catalog.
 * Usage: bun scripts/package-apps/storePublicLifecycleSmoke.ts
 */
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PACKAGE_CATALOG_URL,
  FIRST_PARTY_PACKAGE_CATALOG,
  FIRST_PARTY_PACKAGE_SIGNING_POLICIES,
  FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
} from '../../packages/desktop/src/common/packages/catalog';
import { createPackageManagerService } from '../../packages/desktop/src/process/extensions/package-manager/PackageManagerService';
import { createRemotePackageCatalogLoader } from '../../packages/desktop/src/process/extensions/package-manager/remoteCatalog';

const PACKAGE_ID = 'com.tomni.browser';
const VERSION = '1.0.1';
const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-store-public-smoke-'));

try {
  const loadCatalog = createRemotePackageCatalogLoader({
    url: DEFAULT_PACKAGE_CATALOG_URL,
    cachePath: path.join(root, 'catalog-cache.json'),
    fallbackCatalog: FIRST_PARTY_PACKAGE_CATALOG,
    trustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
    signingPolicies: FIRST_PARTY_PACKAGE_SIGNING_POLICIES,
    isPackaged: true,
  });
  const entries = await loadCatalog();
  const browser = entries.find((entry) => entry.manifest.id === PACKAGE_ID);
  if (browser?.manifest.version !== VERSION || browser.delivery !== 'downloaded-package') {
    throw new Error('Public Store did not provide the new signed Browser release.');
  }
  const service = createPackageManagerService({
    rootDir: root,
    appVersion: '1.0.0',
    catalog: FIRST_PARTY_PACKAGE_CATALOG,
    catalogLoader: loadCatalog,
    trustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
    firstPartyTrustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
  });
  await service.initialize();
  const target = path.join(root, 'packages', PACKAGE_ID, VERSION, 'app.js');
  const first = await service.install(PACKAGE_ID);
  if (first.state !== 'installed' || first.installedVersion !== VERSION) {
            throw new Error(`Browser install status: ${JSON.stringify({ state: first.state, version: first.installedVersion, lastError: first.lastError })}`);
  }
  await access(target);
  await service.uninstall(PACKAGE_ID);
  const removed = await service.status(PACKAGE_ID);
  if (removed.state !== 'available') throw new Error('Uninstalled Browser remains installed.');
  const existsAfterDelete = await access(target).then(() => true, () => false);
  if (existsAfterDelete) throw new Error('Uninstall left the Browser executable behind.');
  const again = await service.install(PACKAGE_ID);
  if (again.state !== 'installed' || again.installedVersion !== VERSION) {
    throw new Error('Reinstall from Store did not restore signed Browser.');
  }
  await access(target);
  console.log(JSON.stringify({
    ok: true, publicCatalog: DEFAULT_PACKAGE_CATALOG_URL, packageId: PACKAGE_ID,
    version: VERSION, stages: ['catalog', 'install', 'uninstall', 'reinstall'],
    temporaryProfileRemovedAfterTest: true,
  }));
} finally {
  await rm(root, { recursive: true, force: true });
}
// Electron package services retain process-level handles; this isolated CLI has completed its audit.
process.exit(0);

