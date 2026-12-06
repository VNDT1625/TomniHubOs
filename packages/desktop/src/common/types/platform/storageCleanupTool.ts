/** Shared capability declaration. Transport adapters do not own business logic or grant authority. */
export const STORAGE_CLEANUP_TOOL = {
  id: 'storage.cleanup',
  name: 'storage_cleanup',
  server: 'tomny-desktop-control',
  legacyExternalName: 'omni_storage_cleanup',
  scopes: ['project-builds', 'managed-cache', 'old-temp'],
  description: 'Request locally approved cleanup of ignored old project builds, expired Tomny cache/logs, or old temporary files. No arbitrary paths or commands. Old temp files move to Recycle Bin; this may not free disk space. Never retry a denial without new user instruction.',
  keywords: ['storage', 'cleanup', 'disk', 'cache', 'build', 'exe', 'dọn rác', 'dung lượng'],
  risk: 'destructive',
  requiresNativeApproval: true,
  access: { chat: 'surface-grant', externalMcp: 'explicit-opt-in', workflow: 'interactive-only' },
} as const;

export type StorageCleanupScope = (typeof STORAGE_CLEANUP_TOOL.scopes)[number];

export function storageCleanupExternalAllowed(read: (name: string) => boolean | undefined): boolean {
  const canonical = read(STORAGE_CLEANUP_TOOL.name);
  const legacy = read(STORAGE_CLEANUP_TOOL.legacyExternalName);
  // Preserve previous grants, but never use an alias to evade an explicit denial.
  return read('capability:desktop') !== false && canonical !== false && legacy !== false && (canonical === true || legacy === true);
}
