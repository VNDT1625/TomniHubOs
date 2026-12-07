import type { PackageListing } from '@/common/packages';
import { SHARED_CAPABILITY_GROUPS, type SharedCapabilityGroup } from '@/common/types/platform/sharedCapabilityGroups';

/** Fixed native hosts are bound to reviewed package identities, not catalog offers. */
export const PACKAGE_CAPABILITY_OWNERS: Partial<Record<SharedCapabilityGroup, string>> = {
  browser: 'com.tomni.browser',
  office: 'com.tomni.document-studio',
  automation: 'com.tomni.automation-studio',
  music: 'com.tomni.music-studio',
  knowledge: 'com.tomni.knowledge',
};
export type PackageCapabilityState = 'system' | 'ready' | 'not-installed' | 'inactive' | 'unavailable';
export type PackageCapabilityAvailability = { state: PackageCapabilityState; packageId?: string };
export type ReadPackageStatus = (id: string) => Promise<PackageListing | undefined>;
export const readCapabilityPackage: ReadPackageStatus = async id => {
  const { getPackageManagerService } = await import('../extensions/package-manager/packageBridge');
  const rows = await getPackageManagerService().list({ installedOnly: true, includeUnhealthy: true });
  return rows.find(row => row.manifest.id === id);
};
export async function packageAvailability(id: string, read: ReadPackageStatus = readCapabilityPackage, mode: 'fixed' | 'connector' = 'fixed', version?: string): Promise<PackageCapabilityAvailability> {
  try {
    const row = await read(id);
    if (!row || !row.installedVersion) return { state: 'not-installed', packageId: id };
    if (row.state !== 'installed' || !row.enabled || row.revoked || !row.compatible ||
                row.installedManifest?.id !== id || (version !== undefined && row.installedVersion !== version) ||
        (mode === 'fixed' ? row.installedTrust !== 'signed-first-party' || row.installedManifest.publisherId !== 'com.tomni' :
          !['signed-first-party','signed-store','local-built'].includes(row.installedTrust ?? '')))
      return { state: 'inactive', packageId: id };
    return { state: 'ready', packageId: id };
  } catch {
    return { state: 'unavailable', packageId: id };
  }
}
export const capabilityAvailability = (group: SharedCapabilityGroup, read?: ReadPackageStatus): Promise<PackageCapabilityAvailability> => {
  const id = PACKAGE_CAPABILITY_OWNERS[group];
  return id ? packageAvailability(id, read) : Promise.resolve({state:'system'});
};
export const packageCapabilityReady = (status: PackageCapabilityAvailability) => status.state === 'system' || status.state === 'ready';
export const packageCapabilityError = (status: PackageCapabilityAvailability) => ({
  error: status.state === 'not-installed' ? 'PACKAGE_NOT_INSTALLED' : status.state === 'inactive' ? 'PACKAGE_NOT_ACTIVE' : 'PACKAGE_STATUS_UNAVAILABLE',
  packageId: status.packageId,
  message: status.state === 'not-installed' ? 'Chưa cài package. Install this package from Tomny Store.' : 'Package is not active. Check installation, enable it or repair it in Tomny Store.',
});
export function groupForPackageHost(server: string): SharedCapabilityGroup | undefined {
  return (Object.keys(PACKAGE_CAPABILITY_OWNERS) as SharedCapabilityGroup[]).find(group => SHARED_CAPABILITY_GROUPS[group].server === server);
}
