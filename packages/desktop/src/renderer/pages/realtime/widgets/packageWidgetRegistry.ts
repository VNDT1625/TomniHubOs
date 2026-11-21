import type { PackageListing } from '@/common/packages';
import type { RealtimeSource } from '@/common/types/platform/realtimeContent';

export type InstalledRealtimeWidget = Readonly<{
  key: string;
  packageId: string;
  title: string;
  source: Exclude<RealtimeSource, 'news'>;
  order: number;
}>;
export type ChosenPackageWidget = Readonly<{ key: string; collapsed: boolean }>;
const STORAGE_KEY = 'tomni.realtime.packageWidgets.v1';
const VALID_KEY = /^[a-z0-9]+(?:[.-][a-z0-9]+)+\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const KNOWN_SOURCES = new Set(['weather', 'market', 'github', 'huggingface']);

/**
 * Renderer displays only signed, reviewed, enabled *installed artifact* declarations.
 * A catalog offer, disabled or revoked package cannot become a running widget.
 * Content itself always comes from a preapproved Main source, never from package JS.
 */
export const eligiblePackageRealtimeWidgets = (listings: readonly PackageListing[]): InstalledRealtimeWidget[] => {
  const result: InstalledRealtimeWidget[] = [];
  const seen = new Set<string>();
  for (const listing of listings) {
    const manifest = listing.installedManifest;
    if (
      listing.state !== 'installed' ||
      !listing.enabled ||
      !listing.compatible ||
      listing.revoked ||
      !manifest ||
      !manifest.artifact ||
      !listing.installedPublicationReview ||
      listing.installedVersion !== manifest.version ||
      listing.manifest.id !== manifest.id ||
      (listing.installedTrust !== 'signed-first-party' && listing.installedTrust !== 'signed-store')
    )
      continue;
    for (const item of (manifest.contributions?.realtimeWidgets ?? []).slice(0, 8)) {
      const key = `${manifest.id}/${item.id}`;
      if (!VALID_KEY.test(key) || seen.has(key) || !KNOWN_SOURCES.has(item.source)) continue;
      seen.add(key);
      result.push({
        key,
        packageId: manifest.id,
        title: item.title.slice(0, 120),
        source: item.source,
        order: item.order ?? 0,
      });
    }
  }
  return result.toSorted((a, b) => a.order - b.order || a.key.localeCompare(b.key)).slice(0, 64);
};

/** Stored IDs are only preferences; stale IDs confer neither trust nor access. */
export const parseChosenPackageWidgets = (raw: unknown): ChosenPackageWidget[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: ChosenPackageWidget[] = [];
  for (const value of raw.slice(0, 64)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    if (typeof record.key !== 'string' || !VALID_KEY.test(record.key) || seen.has(record.key)) continue;
    seen.add(record.key);
    result.push({ key: record.key, collapsed: record.collapsed === true });
  }
  return result;
};
export const readChosenPackageWidgets = (): ChosenPackageWidget[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === null ? [] : parseChosenPackageWidgets(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
};
export const saveChosenPackageWidgets = (items: readonly ChosenPackageWidget[]): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parseChosenPackageWidgets(items)));
  } catch {
    /* Preferences are optional. */
  }
};
