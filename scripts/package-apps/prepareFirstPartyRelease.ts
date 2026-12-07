/**
 * Prepare and audit a signed first-party Store draft. No publication or reviewer approval occurs here.
 * Usage: TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH=... bun scripts/package-apps/prepareFirstPartyRelease.ts [--local-only]
 */
import { createHash, createPublicKey } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  FIRST_PARTY_PACKAGE_CATALOG,
  FIRST_PARTY_PACKAGE_SIGNING_POLICIES,
  FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
  parsePackageManifest,
  type PackageCatalogEntry,
} from '../../packages/desktop/src/common/packages';
import {
  computeArtifactIntegrity,
  verifyArtifactSignature,
} from '../../packages/desktop/src/process/extensions/package-manager/artifactSecurity';
import { extractVerifiedArtifactBytes } from '../../packages/desktop/src/process/extensions/package-manager/packageDownloader';
import {
  parseRemotePackageCatalog,
  signRemotePackageCatalog,
} from '../../packages/desktop/src/process/extensions/package-manager/remoteCatalog';
import { decideAutomatedPackageReview } from '../../packages/desktop/src/process/extensions/package-manager/catalog-federation/validation';
import { createPublicationReviewRecord, inspectPackageArtifactForAutomatedReview } from './publish';
import {
  releaseApprovalDigest,
  verifyAuthenticatedReleaseApproval,
  verifyGithubDraftReleaseAssets,
} from './releaseApproval';
import { PRODUCTION_SIGNING_KEY_ID } from './signing';
import {
  FIRST_PARTY_RELEASE_TARGETS,
  firstPartyReleaseArtifactName,
  assertFirstPartyReleaseCatalog,
  assertLocalOnlyCatalogSigningAllowed,
} from './firstPartyReleaseTargets';

const ROOT = path.resolve('.');
const OUTPUT = path.join(ROOT, '.tmp', 'store-release-20261208');
const ASSETS = path.join(ROOT, 'store-artifacts');

const RELEASE = 'https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1';

type ReviewResult = {
  packageId: string;
  version: string;
  disposition: 'auto-approved' | 'human-review-required';
  fingerprint: string;
    reasons: readonly string[];
  artifactIntegrity: string;
  archiveSha256: string;
  permissions: readonly string[];
  runtimes: readonly string[];
};

const readSignedZip = async ([id, version]: (typeof FIRST_PARTY_RELEASE_TARGETS)[number]): Promise<{
  entry: PackageCatalogEntry;
  review: ReviewResult;
  decision: ReturnType<typeof decideAutomatedPackageReview>;
}> => {
  const fileName = firstPartyReleaseArtifactName(id, version);
  const bytes = await readFile(path.join(ASSETS, fileName));
  const archive = await JSZip.loadAsync(bytes);
  const manifestEntry = archive.file('tomny-package.json');
  if (!manifestEntry) throw new Error(`${fileName}: missing package manifest`);
  const manifest = parsePackageManifest(JSON.parse(await manifestEntry.async('string')) as unknown);
  if (manifest.id !== id || manifest.version !== version) throw new Error(`${fileName}: wrong package identity`);
  if (manifest.artifact?.signature.keyId !== PRODUCTION_SIGNING_KEY_ID) {
    throw new Error(`${fileName}: must be signed by the current production key`);
  }
  verifyArtifactSignature(manifest, FIRST_PARTY_PACKAGE_TRUSTED_KEYS);

  const extracted = await mkdtemp(path.join(os.tmpdir(), 'tomny-release-verified-'));
  try {
    await extractVerifiedArtifactBytes(bytes, extracted, {
      expectedManifest: manifest,
      trustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
      allowLocalDevelopment: false,
    });
    const actual = await computeArtifactIntegrity(extracted, undefined, { setupOutputs: 'reject' });
    if (actual.integrity !== manifest.artifact.integrity || actual.sizeBytes !== manifest.artifact.sizeBytes) {
      throw new Error(`${fileName}: payload integrity differs from signed manifest`);
    }
  } finally {
    await rm(extracted, { recursive: true, force: true });
  }
  const contents = await Promise.all(
    Object.values(archive.files)
      .filter((file) => !file.dir && file.name !== 'tomny-package.json')
      .map(async (file) => ({ name: file.name, content: await file.async('nodebuffer') }))
  );
  const review = decideAutomatedPackageReview({
    manifest,
    inspection: inspectPackageArtifactForAutomatedReview(contents),
  });
  return {
    entry: {
      manifest,
      trust: 'signed-first-party',
      delivery: 'downloaded-package',
      artifactUrl: `${RELEASE}/${fileName}`,
      ...(manifest.mainContributions ? { mainContributions: manifest.mainContributions } : {}),
    },
    review: {
      packageId: id,
      version: manifest.version,
      disposition: review.disposition,
      fingerprint: review.fingerprint,
            reasons: review.reasons,
      artifactIntegrity: manifest.artifact.integrity,
      archiveSha256: `sha256-${createHash('sha256').update(bytes).digest('hex')}`,
      permissions: manifest.permissions,
      runtimes: manifest.modules.map((module) => module.runtime ?? 'unknown'),
    },
    decision: review,
  };
};

const main = async (): Promise<void> => {
  // Audit is public-key-only. Never sign a publication catalog containing an
  // executable Package App that still requires authoritative review.
  const verified = await Promise.all(FIRST_PARTY_RELEASE_TARGETS.map(readSignedZip));
  const report = {
    catalogKeyId: PRODUCTION_SIGNING_KEY_ID,
    publicationApproved: verified.every(({ review }) => review.disposition === 'auto-approved'),
    packages: verified.map(({ review }) => review),
  };
  await mkdir(OUTPUT, { recursive: true });
    await writeFile(path.join(OUTPUT, 'review-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const auditDigest = releaseApprovalDigest(report);
  await writeFile(path.join(OUTPUT, 'review-digest.txt'), `${auditDigest}\n`);
  if (process.argv.includes('--audit-only')) {
    console.log(JSON.stringify({
      auditedPackages: verified.length,
      approved: report.publicationApproved,
      humanReviewRequired: verified.filter(({ review }) => review.disposition === 'human-review-required').length,
            reportPath: path.join(OUTPUT, 'review-report.json'),
      reviewDigest: auditDigest,
    }));
    return;
  }
  const localOnly = process.argv.includes('--local-only');
  if (localOnly) assertLocalOnlyCatalogSigningAllowed(report.publicationApproved);
  const issueNumber = Number(process.env.TOMNI_STORE_REVIEW_ISSUE_NUMBER);
  const commentId = Number(process.env.TOMNI_STORE_REVIEW_COMMENT_ID ?? '0');
  const evidence = report.publicationApproved
    ? undefined
    : localOnly
      ? undefined
      : await verifyAuthenticatedReleaseApproval(report, issueNumber, commentId);
  // Public preparation still requires a verified GitHub Draft and reviewer approval.
  // Local-only preparation is allowed only for an entirely auto-approved artifact set.
  if (!localOnly) await verifyGithubDraftReleaseAssets(report.packages);
  const signingPath = process.env.TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH?.trim();
  if (!signingPath) throw new Error('Production signer path must be configured.');
  const privateKey = await readFile(path.resolve(signingPath), 'utf8');
  const trustedPublic = FIRST_PARTY_PACKAGE_TRUSTED_KEYS[PRODUCTION_SIGNING_KEY_ID];
  if (!trustedPublic || createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString() !== trustedPublic) {
    throw new Error('Catalog signing key does not match the Core public trust anchor.');
  }
  const calculator = FIRST_PARTY_PACKAGE_CATALOG.find((entry) => entry.manifest.id === 'com.tomni.calculator');
  if (!calculator || !calculator.artifactUrl || calculator.manifest.version !== '1.0.0') {
    throw new Error('Previously signed Calculator fallback is missing.');
  }
    const catalogEntries: PackageCatalogEntry[] = [
    ...verified.map(({ entry, decision }) => ({
      ...entry,
      publicationReview: createPublicationReviewRecord(
        decision,
        entry.manifest.artifact!.integrity,
        evidence?.reviewedAt ?? new Date().toISOString(),
        evidence?.reviewerId
      ),
    })),
    calculator,
  ];
    assertFirstPartyReleaseCatalog(catalogEntries);
  const issuedAt = new Date();
  const signed = signRemotePackageCatalog({
    schemaVersion: 1,
    revision: 1,
    issuedAt: issuedAt.toISOString(),
            // GitHub-hosted catalogs expire after seven days; sign and replace before expiry.
    expiresAt: new Date(issuedAt.getTime() + 7 * 24 * 60 * 60_000).toISOString(),
    packages: catalogEntries,
  }, PRODUCTION_SIGNING_KEY_ID, privateKey);
  const parsed = parseRemotePackageCatalog(
    signed,
    FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
    FIRST_PARTY_PACKAGE_SIGNING_POLICIES,
  );
  if (parsed.packages.length !== catalogEntries.length) throw new Error('Signed catalog is missing a package.');
  await mkdir(OUTPUT, { recursive: true });
  await writeFile(path.join(OUTPUT, 'catalog.json'), `${JSON.stringify(signed, null, 2)}\n`, { mode: 0o600 });
  
  console.log(JSON.stringify({
    catalogPath: path.join(OUTPUT, 'catalog.json'),
    auditReportPath: path.join(OUTPUT, 'review-report.json'),
    signedPackages: verified.length,
    catalogPackages: parsed.packages.length,
    localOnly,
    autoApproved: verified.filter(({ review }) => review.disposition === 'auto-approved').length,
    humanReviewRequired: verified.filter(({ review }) => review.disposition === 'human-review-required').length,
  }));
};

void main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
);
