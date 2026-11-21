/**
 * File-opening preferences are user choices, not package permissions.
 * The Core viewer remains the initial/default handler even after package installation.
 */
import { configService } from '@/common/config/configService';
import type { PackageListing } from '@/common/packages';
import { packageClient } from '@/renderer/pages/hub/packageClient';

export const FILE_ASSOCIATIONS_KEY = 'files.defaultApps' as const;
export type FileOpener = 'quick-view' | 'system' | 'ask' | `package:${string}:${string}`;
export type FileAssociationSettings = {
  defaults: Record<string, FileOpener>;
  editors: Record<string, FileOpener>;
  declined: Record<string, string>;
};
export type FileEditorCandidate = {
  opener: FileOpener; packageId: string; moduleId: string; name: string;
  fidelity?: 'full' | 'partial'; maxBytes?: number;
};

const DEFAULT_SETTINGS: FileAssociationSettings = { defaults: {}, editors: {}, declined: {} };
const EXTENSION = /^\.[a-z0-9][a-z0-9+_-]{0,19}$/;
const PACKAGE_OPENER = /^package:([a-z0-9][a-z0-9._-]{0,127}):([a-z0-9][a-z0-9._-]{0,127})$/;

export const fileExtension = (name: string): string => {
  const last = name.toLowerCase().split(/[\\/]/).pop() ?? '';
  const i = last.lastIndexOf('.');
  const extension = i > 0 ? last.slice(i) : '';
  return EXTENSION.test(extension) ? extension : '';
};

export const isFileOpener = (value: unknown): value is FileOpener =>
  value === 'quick-view' || value === 'system' || value === 'ask' ||
  (typeof value === 'string' && PACKAGE_OPENER.test(value));

const readMap = (value: unknown, opener: boolean): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, item]) =>
    EXTENSION.test(key) && typeof item === 'string' && item.length <= 280 &&
    (!opener || isFileOpener(item))
  ));
};

export const normalizeFileAssociations = (value: unknown): FileAssociationSettings => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_SETTINGS;
  const raw = value as Record<string, unknown>;
  return {
    defaults: readMap(raw.defaults, true) as Record<string, FileOpener>,
    editors: readMap(raw.editors, true) as Record<string, FileOpener>,
    declined: readMap(raw.declined, false),
  };
};

export const loadFileAssociations = async (): Promise<FileAssociationSettings> => {
  await configService.whenReady();
  return normalizeFileAssociations(configService.get(FILE_ASSOCIATIONS_KEY));
};

export const saveFileAssociations = async (settings: FileAssociationSettings): Promise<void> =>
  configService.set(FILE_ASSOCIATIONS_KEY, normalizeFileAssociations(settings));

export const openerFor = (settings: FileAssociationSettings, ext: string): FileOpener =>
  settings.defaults[ext] ?? 'quick-view';

export const openerIdentity = (opener: FileOpener): { packageId: string; moduleId: string } | null => {
  const parts = PACKAGE_OPENER.exec(opener);
  return parts ? { packageId: parts[1], moduleId: parts[2] } : null;
};

/**
 * The v1 package contract has no public fileHandlers entry. The signed first-party
 * Document Studio is a narrow compatibility adapter, NOT an inference from
 * package title, category or workspace.write.
 *
 * v2 contributed handlers can be registered here once their signed admission
 * and host file-session API are implemented.
 */
export const editorsFromListings = (listings: readonly PackageListing[], extension: string): FileEditorCandidate[] => {
  if (!EXTENSION.test(extension)) return [];
  const candidates: FileEditorCandidate[] = [];
  for (const listing of listings) {
    const manifest = listing.installedManifest;
        if (!manifest || listing.state !== 'installed' || !listing.enabled || !listing.compatible ||
        listing.revoked || !['signed-first-party', 'signed-store', 'local-built'].includes(listing.installedTrust ?? '')) continue;
        // Generic signed manifest handlers: category/name/permission alone never prove Edit support.
    const declared = manifest.contributions?.fileHandlers ?? [];
    for (const handler of declared) {
      const fileType = handler.types.find((type) => type.extensions.includes(extension) && type.actions.includes('edit'));
      const module = manifest.modules.find((item) => item.id === handler.moduleId);
      if (!fileType || !module || !manifest.permissions.includes('workspace.read') ||
          !manifest.permissions.includes('workspace.write')) continue;
            const trusted = module.runtime === 'trusted-react' && listing.installedTrust === 'signed-first-party';
      const sandboxed = module.runtime === 'sandboxed-web' && !!module.entrypoint?.endsWith('.html');
      if (!trusted && !sandboxed) continue;
      if (candidates.some((candidate) => candidate.packageId === manifest.id && candidate.moduleId === module.id)) continue;
      candidates.push({
        opener: `package:${manifest.id}:${module.id}`, packageId: manifest.id,
        moduleId: module.id, name: manifest.name, fidelity: fileType.fidelity, maxBytes: fileType.maxBytes,
      });
    }
    // Preserve the verified first-party v1 editor until its signed artifact ships a handler.
        if (declared.length || listing.installedTrust !== 'signed-first-party' || manifest.id !== 'com.tomni.document-studio' ||
        !['.docx', '.xlsx', '.pptx'].includes(extension)) continue;
    const module = manifest.modules.find((item) => item.id === 'document' && item.runtime === 'trusted-react');
    if (module) candidates.push({
      opener: `package:${manifest.id}:${module.id}`, packageId: manifest.id,
      moduleId: module.id, name: 'Tomny Editor', fidelity: 'partial',
    });
  }
  return candidates;
};

export const findFileEditors = async (extension: string): Promise<FileEditorCandidate[]> => {
  try {
    const listings = await packageClient.list({ type: 'app', installedOnly: true });
    return editorsFromListings(listings, extension);
  } catch {
    return [];
  }
};
