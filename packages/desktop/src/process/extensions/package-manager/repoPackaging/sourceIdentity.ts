import { parseSource, sanitizeSubdirectory } from './sourceResolver';
import type { RepoSourceInfo } from './types';

export type InstalledRepoIdentity = Readonly<{ id: string; provenance?: { kind: string; url?: string; subdirectory?: string } }>;
const originKey = (url: string, subdirectory?: string): string | undefined => {
  try {
    const parsed = parseSource(url);
    if (parsed.kind !== 'git') return undefined;
    const canonical = parsed.host === 'github.com' ? parsed.cloneUrl.toLowerCase() : parsed.cloneUrl;
    return JSON.stringify([canonical, sanitizeSubdirectory(subdirectory) ?? parsed.subdirectory ?? '']);
  } catch { return undefined; }
};

/** Keep a legacy identity only when there is exactly one installed, verified local
 * package with matching remote origin. Never guess by name, version or folder. */
export const findInstalledRepoIdentity = (source: RepoSourceInfo, installed: readonly InstalledRepoIdentity[]): string | undefined => {
  if (source.kind !== 'git') return undefined;
  const key = originKey(source.display, source.subdirectory);
  if (!key) return undefined;
  const ids = [...new Set(installed.filter(item => item.provenance?.kind === 'git' && item.provenance.url &&
    originKey(item.provenance.url, item.provenance.subdirectory) === key).map(item => item.id))];
  return ids.length === 1 ? ids[0] : undefined;
};
