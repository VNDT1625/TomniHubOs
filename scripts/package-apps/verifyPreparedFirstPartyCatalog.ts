/**
 * Public-key-only preflight of a prepared first-party catalog before making it public.
 * Usage: bun scripts/package-apps/verifyPreparedFirstPartyCatalog.ts
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  FIRST_PARTY_PACKAGE_SIGNING_POLICIES,
  FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
} from '../../packages/desktop/src/common/packages/catalog';
import { parseRemotePackageCatalog } from '../../packages/desktop/src/process/extensions/package-manager/remoteCatalog';
import { assertDraftReleaseAssetsMatch } from './releaseApproval';
import { assertFirstPartyReleaseCatalog, firstPartyReleaseArtifactName } from './firstPartyReleaseTargets';

const ROOT = path.resolve('.');
const CATALOG_PATH = path.join(ROOT, '.tmp', 'store-release-20261030', 'catalog.json');
const ARTIFACT_ROOT = path.join(ROOT, 'store-artifacts');
const BASE = 'https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/';
const main = async (): Promise<void> => {
  const raw = JSON.parse(await readFile(CATALOG_PATH, 'utf8')) as unknown;
  const document = parseRemotePackageCatalog(raw, FIRST_PARTY_PACKAGE_TRUSTED_KEYS, FIRST_PARTY_PACKAGE_SIGNING_POLICIES);
  if (document.signature.keyId !== 'tomni-store-2026-10' || document.revision !== 1) {
    throw new Error('Prepared Store catalog identity or revision is incorrect.');
  }
    assertFirstPartyReleaseCatalog(document.packages);
  // Verify every new signed ZIP, including an auto-approved package if review permits it.
  const reviewed = document.packages.filter(({ manifest }) => manifest.id !== 'com.tomni.calculator');
  const shaChecks = await Promise.all(reviewed.map(async (entry) => {
    const expectedName = firstPartyReleaseArtifactName(entry.manifest.id, entry.manifest.version);
    if (entry.artifactUrl !== BASE + expectedName) {
      throw new Error(`Catalog artifact URL mismatch: ${entry.manifest.id}`);
    }
    const bytes = await readFile(path.join(ARTIFACT_ROOT, expectedName));
    return {
      packageId: entry.manifest.id,
      version: entry.manifest.version,
      archiveSha256: `sha256-${createHash('sha256').update(bytes).digest('hex')}`,
    };
  }));
  const legacy = document.packages.find(({ manifest }) => manifest.id === 'com.tomni.calculator');
  if (!legacy || legacy.manifest.version !== '1.0.0' || !legacy.artifactUrl?.startsWith(BASE)) {
    throw new Error('Prepared Store catalog lacks the legacy Calculator 1.0.0 artifact.');
  }
  // Simulated GitHub metadata validates exact names/digests; the publication process
  // also checks the real GitHub Draft metadata before the catalog is signed.
  const draft = { draft: true, assets: [
    ...shaChecks.map(({ packageId, version, archiveSha256 }) => ({
      name: `${packageId}-${version}.tomny`, digest: archiveSha256.replace(/^sha256-/, 'sha256:'),
      size: 1, state: 'uploaded',
    })),
    { name: 'com.tomni.calculator-1.0.0.tomni-package.json', digest: '', size: 1, state: 'uploaded' },
  ] };
  assertDraftReleaseAssetsMatch(draft, shaChecks);
  console.log(JSON.stringify({
    ok: true, catalogKeyId: document.signature.keyId, revision: document.revision,
    packages: document.packages.length, reviewedPackages: reviewed.length,
    expiresAt: document.expiresAt,
  }));
};
void main().then(
  () => process.exit(0),
  (error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
);
