import type { IMcpServer } from '@/common/config/storage';
import { redactSecretText } from '@process/agentRuntime/agentMesh/security/secretFirewall';
import { qualifyRegistryToolName } from '@process/capabilityMap/registryCatalog';
import { isPackageCatalogEntry, packageCatalogPermission } from '@/common/types/platform/packageToolExposure';

import { parsePackageConnectionMcpId,legacyPackageMcpOwner } from '@process/resources/mcpRegistry/packageMcpSync';
import { packageAvailability, packageCapabilityReady, type ReadPackageStatus } from './packageCapabilityAvailability';

/** Registry rows can lag an uninstall; re-check ownership against Package Manager. */
export async function liveExternalPackageEntries(entries: readonly IMcpServer[], read?: ReadPackageStatus): Promise<IMcpServer[]> {
  const candidates=entries.filter(entry=>isPackageCatalogEntry(entry));
  const live=await Promise.all(candidates.map(async entry=>{
        const id=parsePackageConnectionMcpId(entry.id)?.packageId ?? legacyPackageMcpOwner(entry.id);
    if(!id || !entry.extension?.version)return false;
    return packageCapabilityReady(await packageAvailability(id,read,'connector',entry.extension.version));
  }));
  return candidates.filter((_,index)=>live[index]);
}

/** Pure metadata projection. Never reveal URLs, headers, env, schemas, or launch configuration. */
export function projectExternalPackageCatalog(entries: readonly IMcpServer[], permission: (name: string) => boolean | undefined) {
  if (permission('capability:packages') === false) return [];
  const clean = (value: string, max: number) => redactSecretText(value.slice(0, max)).text.replaceAll(/[\r\n\t]+/gu, ' ');
  const selected = entries.filter(entry => isPackageCatalogEntry(entry) && permission(packageCatalogPermission(entry.id)) === true);
  return selected.slice(0, 64).map(entry => ({
    registryId: entry.id,
    name: clean(entry.name, 64),
    executable: false as const,
    tools: (entry.tools ?? []).slice(0, 128).flatMap(tool => {
      const name = qualifyRegistryToolName(entry.name, tool.name);
      return name && permission(name) !== false ? [{ name, bareTool: tool.name, description: clean(tool.description ?? '', 240) }] : [];
    }),
  }));
}
