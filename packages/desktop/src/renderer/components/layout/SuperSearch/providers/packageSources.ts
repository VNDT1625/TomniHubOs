/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PackageSearchSourceContribution, RegisteredPackageContribution } from '@/common/packages';
import { ProviderUnavailableError, type SearchHit, type SearchProvider } from '../engine/types';

export type PackageSearchSourceResult = Readonly<{
  /** Stable post/document id within this source. */
  id: string;
  title: string;
  /** Platform and account/source attribution; required at the host boundary. */
  attribution: string;
  /** ISO-8601 timestamp used to expose result freshness. */
  updatedAt: string;
  /** Only public HTTPS destinations are accepted. */
  url: string;
  score: number;
  subtitle?: string;
}>;

/** Narrow, data-only adapter ABI. It cannot contribute renderer components or executable actions. */
export type PackageSearchSourceAdapter = Readonly<{
  adapterId: string;
  sourceId: string;
  /** Already localized for the active UI locale. */
  label: string;
  search: (query: string, limit: number, abortSignal: AbortSignal) => Promise<readonly PackageSearchSourceResult[]>;
}>;

const MAX_QUERY_LENGTH = 512;
const MAX_RESULTS = 8;
const MAX_TIMEOUT_MS = 5_000;
const adapters = new Map<string, PackageSearchSourceAdapter>();
const listeners = new Set<() => void>();

const isIdentifier = (value: string): boolean => /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u.test(value);
const notifyChanged = (): void => {
  for (const listener of listeners) listener();
};

/**
 * Trusted package/host wiring registers a data adapter here. Registration alone
 * grants nothing: providers are exposed only when the installed-package
 * contribution registry also reports the matching enabled, permission-granted declaration.
 */
export const registerPackageSearchSourceAdapter = (adapter: PackageSearchSourceAdapter): (() => void) => {
  if (!isIdentifier(adapter.adapterId) || !isIdentifier(adapter.sourceId) || !adapter.label.trim() || adapter.label.length > 100) {
    throw new Error('PACKAGE_SEARCH_SOURCE_ADAPTER_INVALID');
  }
  if (adapters.has(adapter.adapterId)) throw new Error('PACKAGE_SEARCH_SOURCE_ADAPTER_DUPLICATE');
  adapters.set(adapter.adapterId, adapter);
  notifyChanged();
  return () => {
    if (adapters.get(adapter.adapterId) !== adapter) return;
    adapters.delete(adapter.adapterId);
    notifyChanged();
  };
};

export const getPackageSearchSourceAdapters = (): ReadonlyMap<string, PackageSearchSourceAdapter> => new Map(adapters);

export const onPackageSearchSourceAdaptersChanged = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const boundedText = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : undefined;
};

const safePublicUrl = (value: unknown): string | undefined => {
  const text = boundedText(value, 2_048);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    const host = url.hostname.toLowerCase();
    const octets = host.split('.').map(Number);
    const isIpv4 = octets.length === 4 && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255);
    const [first = -1, second = -1] = octets;
    const isPrivateIpv4 = isIpv4 && (
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 100 && second >= 64 && second <= 127) ||
      first >= 224
    );
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('[') ||
      host.includes(':') ||
      isPrivateIpv4
    ) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
};

const normalizeResults = (
  raw: unknown,
  contribution: RegisteredPackageContribution<PackageSearchSourceContribution>,
  limit: number
): SearchHit[] => {
  if (!Array.isArray(raw)) throw new ProviderUnavailableError('Search source returned an invalid result list.');
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const item of raw.slice(0, Math.min(64, limit * 4))) {
    if (hits.length >= limit) break;
    if (typeof item !== 'object' || item === null) continue;
    const result = item as Record<string, unknown>;
    const id = boundedText(result.id, 128);
    const title = boundedText(result.title, 160);
    const attribution = boundedText(result.attribution, 120);
    const updatedAt = boundedText(result.updatedAt, 64);
    const timestamp = updatedAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(updatedAt) ? Date.parse(updatedAt) : Number.NaN;
    const url = safePublicUrl(result.url);
    const score = typeof result.score === 'number' && Number.isFinite(result.score) && result.score >= 0 && result.score <= 1
      ? result.score
      : undefined;
    if (
      !id ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id) ||
      !title ||
      !attribution ||
      !updatedAt ||
      !Number.isFinite(timestamp) ||
      !url ||
      score === undefined ||
      seen.has(id)
    ) continue;
    seen.add(id);
    const subtitle = [
      attribution,
      boundedText(result.subtitle, 180),
      new Date(timestamp).toLocaleString(),
    ].filter(Boolean).join(' · ').slice(0, 320);
    hits.push({
      id: `${contribution.packageId}:${contribution.sourceId}:${id}`,
      sourceId: contribution.sourceId,
      title,
      subtitle,
      score,
      icon: 'connected',
      action: { kind: 'url', url },
    });
  }
  return hits;
};

const createProvider = (
  contribution: RegisteredPackageContribution<PackageSearchSourceContribution>,
  adapter: PackageSearchSourceAdapter
): SearchProvider => ({
  source: {
    id: contribution.sourceId,
    kind: 'connected',
    label: adapter.label.trim(),
    defaultAlias: contribution.sourceId.replace(/[^a-z0-9]/giu, '').slice(0, 8) || 'pkg',
    includeInAllByDefault: true,
  },
  timeoutMs: MAX_TIMEOUT_MS + 250,
  search: async ({ query, limit, signal }) => {
    const normalizedQuery = query.trim();
    if (!normalizedQuery || signal.aborted) return [];
    if (normalizedQuery.length > MAX_QUERY_LENGTH) {
      throw new ProviderUnavailableError('Search query exceeds the supported limit.');
    }
    const boundedLimit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(limit)));
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort: ((reason?: unknown) => void) | undefined;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });
    const onAbort = (): void => {
      controller.abort();
      rejectAbort?.(new Error('PACKAGE_SEARCH_SOURCE_ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error('PACKAGE_SEARCH_SOURCE_TIMEOUT'));
      }, MAX_TIMEOUT_MS);
    });
    try {
      const raw = await Promise.race([
        adapter.search(normalizedQuery, boundedLimit, controller.signal),
        abortPromise,
        timeoutPromise,
      ]);
      if (signal.aborted) return [];
      return normalizeResults(raw, contribution, boundedLimit);
    } catch (error) {
      if (signal.aborted) return [];
      if (error instanceof Error && error.message === 'PACKAGE_SEARCH_SOURCE_TIMEOUT') {
        throw new ProviderUnavailableError('Search source timed out.');
      }
      if (error instanceof Error && (error.message === 'PERMISSION_DENIED' || error.message === 'CAPABILITY_PERMISSION_DENIED')) throw new ProviderUnavailableError('Permission required: ' + contribution.requiredPermission + '.');
      throw new ProviderUnavailableError('Search source failed.');
    } finally {
      if (timeout) clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
    }
  },
});

export const createPackageSearchProviders = (
  contributions: readonly RegisteredPackageContribution<PackageSearchSourceContribution>[],
  sourceAdapters: ReadonlyMap<string, PackageSearchSourceAdapter> = getPackageSearchSourceAdapters()
): SearchProvider[] => {
  const sourceIds = new Set<string>();
  const providers: SearchProvider[] = [];
  for (const contribution of contributions) {
    if (sourceIds.has(contribution.sourceId)) continue;
    const adapter = sourceAdapters.get(contribution.adapterId);
    if (!adapter || adapter.sourceId !== contribution.sourceId) continue;
    if (!adapter.label.trim() || adapter.label.length > 100) continue;
    sourceIds.add(contribution.sourceId);
    providers.push(createProvider(contribution, adapter));
  }
  return providers;
};
