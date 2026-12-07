import { describe, expect, it, vi } from 'vitest';
import type { LibraryEntrySummary } from '@/common/integrations/library/libraryContracts';
import { createLibraryFilesProvider } from '@/renderer/components/layout/SuperSearch/providers/localCorpus';
import { ProviderUnavailableError } from '@/renderer/components/layout/SuperSearch/engine/types';

const entry = (overrides: Partial<LibraryEntrySummary> = {}): LibraryEntrySummary => ({
  id: 'library-entry-1',
  name: 'Thesis notes.md',
  path: 'C:/Users/Test/Documents/Thesis notes.md',
  extension: '.md',
  addedAt: 1,
  indexed: true,
  missing: false,
  ...overrides,
});

describe('Super Search Library file provider', () => {
  it('searches only indexed entries and opens the opaque Library reference', async () => {
    const searchContentIndex = vi.fn().mockResolvedValue({
      ok: true,
      data: { ids: ['library-entry-1', 'library-entry-1', 'not-in-library'], stale: 0, truncated: 0 },
    });
    const provider = createLibraryFilesProvider('Files', [
      entry(),
      entry({ id: 'not-indexed', name: 'Draft.txt', indexed: false }),
      entry({ id: 'missing', name: 'Moved.md', missing: true }),
    ], searchContentIndex);

    expect(provider?.source).toMatchObject({ id: 'files', kind: 'local', defaultAlias: 'file' });
    const hits = await provider!.search({ query: 'beam search', limit: 8, signal: new AbortController().signal });
    expect(searchContentIndex).toHaveBeenCalledWith({ query: 'beam search' });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: 'file:library-entry-1',
      sourceId: 'files',
      title: 'Thesis notes.md',
      subtitle: 'C:/Users/Test/Documents/Thesis notes.md',
      action: { kind: 'route', path: '/file-viewer?src=library&id=library-entry-1' },
    });
  });

  it('does not expose a provider when there is no indexed document or index API', () => {
    expect(createLibraryFilesProvider('Files', [entry({ indexed: false })], vi.fn())).toBeUndefined();
    expect(createLibraryFilesProvider('Files', [entry()], undefined)).toBeUndefined();
  });

  it('does not query after cancellation and discards results if cancellation happens in flight', async () => {
    const searchContentIndex = vi.fn().mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => resolve({ ok: true, data: { ids: ['library-entry-1'], stale: 0, truncated: 0 } }), 10);
    }));
    const provider = createLibraryFilesProvider('Files', [entry()], searchContentIndex)!;
    const before = new AbortController();
    before.abort();
    expect(await provider.search({ query: 'notes', limit: 5, signal: before.signal })).toEqual([]);
    expect(searchContentIndex).not.toHaveBeenCalled();

    const during = new AbortController();
    const pending = provider.search({ query: 'notes', limit: 5, signal: during.signal });
    during.abort();
    expect(await pending).toEqual([]);
  });

  it('fails closed when the Library index reports an error or invalid result ids', async () => {
    const unavailable = createLibraryFilesProvider('Files', [entry()], vi.fn().mockResolvedValue({ ok: false, code: 'DENIED' }))!;
    await expect(unavailable.search({ query: 'secret', limit: 5, signal: new AbortController().signal }))
      .rejects.toBeInstanceOf(ProviderUnavailableError);

    const invalid = createLibraryFilesProvider('Files', [entry()], vi.fn().mockResolvedValue({ ok: true, data: { ids: null } }))!;
    await expect(invalid.search({ query: 'secret', limit: 5, signal: new AbortController().signal }))
      .rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});
