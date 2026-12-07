import { hasVerifiedDevSignedPackageProvenance } from './provenance';
import type { PackageListing } from './types';

/** Fixed identity and minimum permissions of the independently installed Social surface. */
export const SOCIAL_PACKAGE_ID = 'com.tomni.social';
export const SOCIAL_MODULE_ID = 'social';
export const SOCIAL_PACKAGE_PERMISSIONS = [
  'network.access',
  'social.accounts.manage',
  'social.feed.read',
  'social.reels.read',
  'social.messages.read',
  'social.messages.send',
] as const;

/** A catalog offer or an unsigned/local artifact is not authority to activate the native host. */
export const canActivateSocialPackage = (listing: PackageListing): boolean => {
  const manifest = listing.installedManifest;
    return listing.state === 'installed' && listing.enabled === true && listing.compatible === true &&
    !listing.revoked &&
    (listing.installedTrust === 'signed-first-party' ||
      (listing.installedTrust === 'dev-signed' && hasVerifiedDevSignedPackageProvenance(listing))) &&
    manifest?.id === SOCIAL_PACKAGE_ID && manifest.publisherId === 'com.tomni' &&
    manifest.modules.some((module) => module.id === SOCIAL_MODULE_ID && module.runtime === 'trusted-react') &&
    SOCIAL_PACKAGE_PERMISSIONS.every((permission) => manifest.permissions.includes(permission));
};
