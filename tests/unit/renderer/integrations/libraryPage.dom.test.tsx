import type {
  HubFileResult,
  LibraryEntrySummary,
  LibraryNativeAPI,
} from '@/common/integrations/library/libraryContracts';
import LibraryPage from '@/renderer/pages/integrations/library';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const entry = (overrides: Partial<LibraryEntrySummary>): LibraryEntrySummary => ({
  id: 'e1',
  name: 'plan.md',
  path: 'C:\\docs\\plan.md',
  extension: '.md',
  addedAt: 1,
  missing: false,
  ...overrides,
});
const ok = <T,>(data: T): HubFileResult<T> => ({ ok: true, data });

let api: { [K in keyof LibraryNativeAPI]: ReturnType<typeof vi.fn> };
let entries: LibraryEntrySummary[];

beforeEach(() => {
  entries = [entry({}), entry({ id: 'e2', name: 'budget.xlsx', path: 'D:\\money\\budget.xlsx', missing: true })];
  api = {
    list: vi.fn(async () => ok(entries)),
    add: vi.fn().mockResolvedValue(ok([])),
    addFromView: vi.fn(),
    repick: vi.fn(),
    remove: vi.fn().mockResolvedValue(ok(null)),
  };
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { library: api } });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: undefined });
});

const Where: React.FC = () => {
  const location = useLocation();
  return <div data-testid='where'>{`${location.pathname}${location.search}`}</div>;
};
const renderLibrary = () =>
  render(
    <MemoryRouter initialEntries={['/library']}>
      <Routes>
        <Route path='/library' element={<LibraryPage />} />
        <Route path='*' element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

describe('Library page', () => {
  it('lists documents by path and flags a missing file with a re-pick action instead of Open', async () => {
    renderLibrary();
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('plan.md')).toBeTruthy();
    expect(within(rows[0]!).getByText('C:\\docs\\plan.md')).toBeTruthy();
    expect(within(rows[0]!).getByText('guid.hubHome.library.open')).toBeTruthy();
    expect(within(rows[0]!).queryByText('guid.hubHome.library.missing')).toBeNull();
    expect(within(rows[1]!).getByText('guid.hubHome.library.missing')).toBeTruthy();
    expect(within(rows[1]!).getByText('guid.hubHome.library.repick')).toBeTruthy();
    expect(within(rows[1]!).queryByText('guid.hubHome.library.open')).toBeNull();
  });

  it('opens a document in the centre viewer by Library id, never by path', async () => {
    renderLibrary();
    fireEvent.click(await screen.findByText('guid.hubHome.library.open'));
    expect((await screen.findByTestId('where')).textContent).toBe('/file-viewer?src=library&id=e1');
  });

  it('re-picks a missing file through Main and reloads the list', async () => {
    api.repick.mockImplementation(async () => {
      entries = [entry({}), entry({ id: 'e2', name: 'budget-2026.xlsx', path: 'D:\\new\\budget-2026.xlsx' })];
      return ok(entries[1]);
    });
    renderLibrary();
    fireEvent.click(await screen.findByText('guid.hubHome.library.repick'));
    expect(api.repick).toHaveBeenCalledWith({ entryId: 'e2' });
    expect(await screen.findByText('budget-2026.xlsx')).toBeTruthy();
    expect(screen.queryByText('guid.hubHome.library.missing')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('does not treat a cancelled picker as an error', async () => {
    api.repick.mockResolvedValue({ ok: false, code: 'CANCELLED' });
    renderLibrary();
    fireEvent.click(await screen.findByText('guid.hubHome.library.repick'));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a duplicate message and a generic message for failed actions', async () => {
    api.repick.mockResolvedValueOnce({ ok: false, code: 'INVALID_REQUEST' });
    renderLibrary();
    fireEvent.click(await screen.findByText('guid.hubHome.library.repick'));
    expect((await screen.findByRole('alert')).textContent).toBe('guid.hubHome.library.errors.duplicate');
    api.remove.mockResolvedValueOnce({ ok: false, code: 'IO_ERROR' });
    fireEvent.click(screen.getAllByText('guid.hubHome.library.remove')[0]!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('guid.hubHome.library.errors.generic'));
  });

  it('adds files through the native picker held by Main and reloads', async () => {
    renderLibrary();
    await screen.findAllByRole('listitem');
    entries = [...entries, entry({ id: 'e3', name: 'new.txt', path: 'C:\\new.txt' })];
    fireEvent.click(screen.getByText('guid.hubHome.library.add'));
    expect(api.add).toHaveBeenCalledWith();
    expect(await screen.findByText('new.txt')).toBeTruthy();
  });

  it('removes an entry from the Library by id', async () => {
    renderLibrary();
    const rows = await screen.findAllByRole('listitem');
    fireEvent.click(within(rows[0]!).getByText('guid.hubHome.library.remove'));
    expect(api.remove).toHaveBeenCalledWith({ entryId: 'e1' });
  });

  it('filters by name or path', async () => {
    renderLibrary();
    await screen.findAllByRole('listitem');
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.library.searchPlaceholder'), {
      target: { value: 'money budget' },
    });
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText('budget.xlsx')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.library.searchPlaceholder'), {
      target: { value: 'zzz' },
    });
    expect(await screen.findByText('guid.hubHome.library.noMatches')).toBeTruthy();
  });

    it('finds Vietnamese text in file contents using only opaque Library IDs', async () => {
    const read = vi.fn(async () => ok({ content: { kind: 'text', text: 'Đồ án tốt nghiệp', truncated: false } }));
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { library: api, fileViewer: { read } } });
    renderLibrary();
    await screen.findAllByRole('listitem');
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.library.searchPlaceholder'), { target: { value: 'do an tot nghiep' } });
    fireEvent.click(screen.getByText('guid.hubHome.library.searchContent'));
    await waitFor(() => expect(screen.getByText('plan.md')).toBeTruthy());
    expect(read).toHaveBeenCalledExactlyOnceWith({ ref: { kind: 'library', id: 'e1' } });
    expect(screen.queryByText('budget.xlsx')).toBeNull();
    expect(screen.getByText('guid.hubHome.library.contentSummary')).toBeTruthy();
  });

    it('edits tags through Main and filters by the saved Vietnamese label', async () => {
    const setTags = vi.fn(async ({ entryId, tags }: { entryId: string; tags: string[] }) => {
      entries = entries.map((item) => item.id === entryId ? { ...item, tags } : item);
      return ok(entries[0]!);
    });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { library: { ...api, setTags } } });
    renderLibrary();
    const rows = await screen.findAllByRole('listitem');
    fireEvent.click(within(rows[0]!).getByText('guid.hubHome.library.tags'));
    fireEvent.change(screen.getByLabelText('guid.hubHome.library.tags'), { target: { value: 'Đồ án, IT' } });
    fireEvent.click(screen.getByText('guid.hubHome.library.saveTags'));
    expect(await screen.findByText('Đồ án · IT')).toBeTruthy();
    expect(setTags).toHaveBeenCalledWith({ entryId: 'e1', tags: ['Đồ án', 'IT'] });
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.library.searchPlaceholder'), { target: { value: 'do an' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

    it('filters by exact tag and requires confirmation before a global merge', async () => {
    entries = [entry({ tags: ['Work'] }), entry({ id: 'e2', name: 'other.md', tags: ['School'] })];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const replaceTag = vi.fn(async () => {
      entries = entries.map((item) => ({ ...item, tags: ['School'] }));
      return ok(1);
    });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { library: { ...api, replaceTag } } });
    renderLibrary();
    await screen.findAllByRole('listitem');
    fireEvent.change(screen.getByLabelText('guid.hubHome.library.allTags'), { target: { value: 'Work' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.library.renameTag'), { target: { value: 'School' } });
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.library.renameTag' }));
    expect(replaceTag).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.library.renameTag' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    expect(replaceTag).toHaveBeenCalledExactlyOnceWith({ from: 'Work', to: 'School' });
    confirm.mockRestore();
  });

  it('explains an empty Library and a failed load', async () => {
    entries = [];
    const empty = renderLibrary();
    expect(await screen.findByTestId('library-empty')).toBeTruthy();
    empty.unmount();
    api.list.mockResolvedValue({ ok: false, code: 'IO_ERROR' });
    renderLibrary();
    expect((await screen.findByRole('alert')).textContent).toBe('guid.hubHome.library.errors.generic');
  });
});
