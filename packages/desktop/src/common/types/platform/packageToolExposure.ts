import type { IMcpServer } from '@/common/config/storage';

/** Discovery-only opt-in. This key never grants launch, connector consent or tool execution. */
export const PACKAGE_TOOL_CATALOG = 'omni_package_catalog';
export const PACKAGE_TOOL_CALL = 'omni_package_tool_call';
/** Execution opt-in is separate from discovery and bound to the installed version. */
export const packageExecutionPermission = (entry: Pick<IMcpServer, 'id' | 'extension'>) =>
  'package-execute:' + entry.id + ':' + encodeURIComponent(entry.extension?.version ?? 'unknown');
export const packageCatalogPermission = (registryId: string) => 'package-catalog:' + registryId;
export const isPackageCatalogEntry = (entry: Pick<IMcpServer, 'id' | 'enabled'>): boolean =>
  entry.enabled && /^(?:package:|pkgconn:)[a-zA-Z0-9_.:-]{1,200}$/u.test(entry.id);
