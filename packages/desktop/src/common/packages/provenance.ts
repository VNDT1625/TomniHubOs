import { packageBuildProvenanceSchema } from './manifest';
import type { PackageBuildProvenance, PackageListing } from './types';

const DEV_SIGNING_KEY_ID = 'tomni-store-dev-local';
const EXPECTED_SOURCE_REPOSITORY = 'https://github.com/VNDT1625/TomniHubOs';
const EXPECTED_BUILDER = 'tomny-package-apps-build@1';

const sameBuildProvenance = (left: PackageBuildProvenance, right: PackageBuildProvenance): boolean =>
  left.sourceRepository === right.sourceRepository &&
  left.commitHash === right.commitHash &&
  left.buildTime === right.buildTime &&
  left.builder === right.builder &&
  left.verificationChain.length === right.verificationChain.length &&
  left.verificationChain.every((step, index) => step === right.verificationChain[index]);

const isExpectedSourceRepository = (value: string): boolean => {
  try {
        const url = new URL(value);
    const withoutGitSuffix = url.pathname.endsWith('.git') ? url.pathname.slice(0, -4) : url.pathname;
    const repository = withoutGitSuffix.endsWith('/') ? withoutGitSuffix.slice(0, -1) : withoutGitSuffix;
    return url.protocol === 'https:' &&
      url.origin === 'https://github.com' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      repository.toLowerCase() === EXPECTED_SOURCE_REPOSITORY.replace('https://github.com', '').toLowerCase();
  } catch {
    return false;
  }
};

/**
 * Validates the durable identity of a dev-signed package, whether it is enabled
 * or awaiting activation. The PackageManager verifies the Ed25519 signature
 * before assigning the dev-signed trust tier; this function never promotes raw catalog data.
 */
export const hasVerifiedDevSignedPackageIdentity = (listing: PackageListing): boolean => {
  const manifest = listing.installedManifest;
  const installed = listing.installedProvenance;
  if (
    listing.state !== 'installed' ||
    listing.revoked === true ||
    listing.installedTrust !== 'dev-signed' ||
    listing.delivery !== 'downloaded-package' ||
    !manifest ||
    manifest.id !== listing.manifest.id ||
    manifest.publisherId !== 'com.tomni' ||
    !manifest.id.startsWith('com.tomni.') ||
    !installed ||
    installed.source !== 'store' ||
    installed.scope !== 'optional' ||
    installed.version !== manifest.version ||
    listing.installedVersion !== manifest.version
  ) {
    return false;
  }

  const artifact = manifest.artifact;
  const signature = artifact?.signature;
  if (
    !artifact ||
    !/^sha256-[a-f0-9]{64}$/u.test(artifact.integrity) ||
    installed.integrity !== artifact.integrity ||
    signature?.algorithm !== 'ed25519' ||
    signature.keyId !== DEV_SIGNING_KEY_ID ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(signature.value)
  ) {
    return false;
  }

  const signedBuild = packageBuildProvenanceSchema.safeParse(manifest.buildProvenance);
  const installedBuild = packageBuildProvenanceSchema.safeParse(installed.buildProvenance);
  if (!signedBuild.success || !installedBuild.success) return false;

  const build = signedBuild.data;
  return (
    isExpectedSourceRepository(build.sourceRepository) &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(build.commitHash) &&
    Number.isFinite(Date.parse(build.buildTime)) &&
    build.builder === EXPECTED_BUILDER &&
    sameBuildProvenance(build, installedBuild.data)
  );
};

/** C4 runtime access additionally requires the exact verified package to be enabled. */
export const hasVerifiedDevSignedPackageProvenance = (listing: PackageListing): boolean =>
  listing.enabled === true && hasVerifiedDevSignedPackageIdentity(listing);
