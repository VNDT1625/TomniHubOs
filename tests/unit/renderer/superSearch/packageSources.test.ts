// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PackageSearchSourceContribution, RegisteredPackageContribution } from '@/common/packages';
import { DEFAULT_CONFIG } from '@/renderer/components/layout/SuperSearch/engine/config';
import { ProviderUnavailableError } from '@/renderer/components/layout/SuperSearch/engine/types';
import { useSuperSearch } from '@/renderer/components/layout/SuperSearch/useSuperSearch';
import {
  createPackageSearchProviders,
  getPackageSearchSourceAdapters,
  onPackageSearchSourceAdaptersChanged,
  registerPackageSearchSourceAdapter,
  type PackageSearchSourceAdapter,
  type PackageSearchSourceResult,
} from '@/renderer/components/layout/SuperSearch/providers/packageSources';

const contribution: RegisteredPackageContribution<PackageSearchSourceContribution> = {
  id: 'feed',
  sourceId: 'social-feed',
  adapterId: 'social-feed-v1',
  requiredPermission: 'social.feed.read',
  key: 'com.tomni.social/feed',
  packageId: 'com.tomni.social',
  packageVersion: '1.0.0',
};

const result = (id: string, overrides: Partial<PackageSearchSourceResult> = {}): PackageSearchSourceResult => ({
  id,
  title: `Post ${id}`,
  attribution: 'Facebook · @authorized-account',
  updatedAt: '2026-12-07T12:00:00.000Z',
  url: `https://www.facebook.com/posts/${id}`,
  score: 0.9,
  ...overrides,
});

const adapter = (
  search: PackageSearchSourceAdapter['search'] = vi.fn(async () => [result('post-1')])
): PackageSearchSourceAdapter => ({
  adapterId: 'social-feed-v1',
  sourceId: 'social-feed',
  label: 'Social Feed',
  search,
});

const searchContext = (signal = new AbortController().signal, limit = 8) => ({
  query: 'project update',
  limit,
  signal,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('package Super Search source adapters', () => {
  it('discovers only a matching registered adapter for a package declaration', () => {
    const matching = adapter();
    expect(createPackageSearchProviders([contribution], new Map([[matching.adapterId, matching]])).map((item) => item.source))
      .toMatchObject([{ id: 'social-feed', label: 'Social Feed', kind: 'connected' }]);
    expect(createPackageSearchProviders([contribution], new Map())).toEqual([]);
    expect(createPackageSearchProviders([contribution], new Map([
      [matching.adapterId, { ...matching, sourceId: 'different-source' }],
    ]))).toEqual([]);
  });

  it('bounds result count, namespaces stable IDs, keeps attribution/freshness and deduplicates', async () => {
    const rows = Array.from({ length: 12 }, (_, index) => result(`post-${index}`));
    rows.splice(2, 0, result('post-0'));
    const search = vi.fn(async (_query: string, _limit: number, _signal: AbortSignal) => rows);
    const sourceAdapter = adapter(search);
    const provider = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]))[0]!;

    const hits = await provider.search(searchContext(undefined, 99));
    expect(search).toHaveBeenCalledWith('project update', 8, expect.any(AbortSignal));
    expect(hits).toHaveLength(8);
    expect(hits[0]).toMatchObject({
      id: 'com.tomni.social:social-feed:post-0',
      sourceId: 'social-feed',
      title: 'Post post-0',
      icon: 'connected',
      action: { kind: 'url', url: 'https://www.facebook.com/posts/post-0' },
    });
    expect(hits[0]?.subtitle).toContain('@authorized-account');
    expect(hits[0]?.subtitle).toContain('2026');
    expect(new Set(hits.map((hit) => hit.id)).size).toBe(hits.length);
  });

  it('drops invalid URLs, missing attribution/freshness, malformed IDs and out-of-range scores', async () => {
    const rows = [
      result('valid'),
      result('http', { url: 'http://example.com/post' }),
      result('private', { url: 'https://127.0.0.1/post' }),
      result('no-attribution', { attribution: '' }),
      result('bad-time', { updatedAt: 'not-a-date' }),
      result('bad-score', { score: 1.5 }),
      result('bad-id', { id: 'contains space' }),
    ];
    const sourceAdapter = adapter(vi.fn(async () => rows));
    const provider = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]))[0]!;
    const hits = await provider.search(searchContext());
    expect(hits.map((hit) => hit.id)).toEqual(['com.tomni.social:social-feed:valid']);
  });

  it('propagates cancellation to the adapter and returns no stale results', async () => {
    let adapterSignal: AbortSignal | undefined;
    const sourceAdapter = adapter((_query, _limit, signal) => new Promise((resolve) => {
      adapterSignal = signal;
      signal.addEventListener('abort', () => resolve([]), { once: true });
    }));
    const provider = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]))[0]!;
    const controller = new AbortController();
    const pending = provider.search(searchContext(controller.signal));
    controller.abort();
    expect(await pending).toEqual([]);
    expect(adapterSignal?.aborted).toBe(true);
  });

  it('times out an unresponsive adapter and aborts its signal', async () => {
    vi.useFakeTimers();
    let adapterSignal: AbortSignal | undefined;
    const sourceAdapter = adapter((_query, _limit, signal) => {
      adapterSignal = signal;
      return new Promise(() => {});
    });
    const provider = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]))[0]!;
    const pending = provider.search(searchContext());
    const rejection = expect(pending).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5_000);
    await rejection;
    expect(adapterSignal?.aborted).toBe(true);
  });

  it('isolates adapter failures as one unavailable provider', async () => {
    const sourceAdapter = adapter(vi.fn(async () => { throw new Error('private package detail'); }));
    const provider = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]))[0]!;
    await expect(provider.search(searchContext())).rejects.toBeInstanceOf(ProviderUnavailableError);
    await expect(provider.search(searchContext())).rejects.toThrow('Search source failed.');
  });

  it('notifies the host when trusted adapter registration is added and removed', () => {
    const changed = vi.fn();
    const unsubscribe = onPackageSearchSourceAdaptersChanged(changed);
    const sourceAdapter = adapter();
    const unregister = registerPackageSearchSourceAdapter(sourceAdapter);
    expect(getPackageSearchSourceAdapters().get(sourceAdapter.adapterId)).toBe(sourceAdapter);
    expect(changed).toHaveBeenCalledTimes(1);
    unregister();
    expect(getPackageSearchSourceAdapters().has(sourceAdapter.adapterId)).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('removing a package contribution aborts its in-flight search before private results can reappear', async () => {
    let adapterSignal: AbortSignal | undefined;
    const sourceAdapter = adapter((_query, _limit, signal) => new Promise((resolve) => {
      adapterSignal = signal;
      signal.addEventListener('abort', () => resolve([result('stale-private')]), { once: true });
    }));
    const activeProviders = createPackageSearchProviders([contribution], new Map([[sourceAdapter.adapterId, sourceAdapter]]));
    const { result: hook, rerender } = renderHook(
      ({ providers }) => useSuperSearch({ mode: 'hub', providers, config: { ...DEFAULT_CONFIG, enabled: { 'social-feed': true }, inAll: { 'social-feed': true } }, debounceMs: 1 }),
      { initialProps: { providers: activeProviders } }
    );
    act(() => hook.current.setQuery('project update'));
    await waitFor(() => expect(adapterSignal).toBeDefined());
    rerender({ providers: createPackageSearchProviders([], new Map([[sourceAdapter.adapterId, sourceAdapter]])) });
    expect(adapterSignal?.aborted).toBe(true);
    await waitFor(() => expect(hook.current.activeProviders).toEqual([]));
    expect(hook.current.rows).toEqual([]);
  });
});
