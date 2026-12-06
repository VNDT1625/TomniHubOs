import { ipcBridge } from '@/common';
import type { IConversationArtifact } from '@/common/adapter/ipcBridge';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ArtifactsPage from '@/renderer/pages/guid/shell/ArtifactsPage';
import { collectArtifactEntries, mergeArtifactEntries } from '@/renderer/pages/guid/shell/artifactsModel';

const navigateMock = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => navigateMock }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/renderer/pages/hub/packageClient', () => ({ packageClient: { list: vi.fn() } }));

const artifact = (id: string, createdAt: number, name: string): IConversationArtifact => ({
  id,
  conversation_id: 'c1',
  kind: 'skill_suggest',
  status: 'pending',
  payload: { cron_job_id: 'j', name, description: '' },
  created_at: createdAt,
  updated_at: createdAt,
});

describe('collectArtifactEntries', () => {
  it('never overwrites newer live revisions with an older list response', () => {
    const original = { artifact: artifact('a', 10, 'skill'), conversationId: 'c1', conversationName: 'Chat' };
    const newer = { ...original, artifact: { ...original.artifact, updated_at: 30, status: 'saved' as const } };
    expect(mergeArtifactEntries([newer], [original])).toEqual([newer]);
    expect(mergeArtifactEntries([original], [newer])).toEqual([newer]);
  });
  it('merges per-conversation records newest first and skips failing conversations', async () => {
    const entries = await collectArtifactEntries(
      [{ id: 'a', name: 'A' }, { id: 'b' }, { id: 'c', name: 'C' }],
      async (id) => {
        if (id === 'a') return [artifact('1', 10, 'old')];
        if (id === 'b') throw new Error('boom');
        return [artifact('2', 20, 'new')];
      }
    );
    expect(entries.map((entry) => entry.artifact.id)).toEqual(['2', '1']);
    expect(entries[0].conversationName).toBe('C');
  });
});

describe('ArtifactsPage', () => {
  beforeEach(() => {
    navigateMock.mockReset();
  });
  afterEach(() => cleanup());

  it('shows an honest empty state and never navigates to the Store', async () => {
    vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValue({ items: [] } as never);
    render(<ArtifactsPage />);
    expect(await screen.findByTestId('hub-artifacts-empty')).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
  });

    it('loads older conversation pages and filters loaded artifacts', async () => {
    const list = vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValueOnce({ items: [{ id: 'c1', name: 'First' }], has_more: true } as never).mockResolvedValueOnce({ items: [{ id: 'c2', name: 'Older' }], has_more: false } as never);
    vi.spyOn(ipcBridge.conversation.listArtifacts, 'invoke').mockImplementation(async ({ conversation_id }) => [artifact(conversation_id, 5, conversation_id === 'c1' ? 'New skill' : 'Old skill')]);
    render(<ArtifactsPage />);
    fireEvent.click(await screen.findByText('guid.hubHome.artifacts.loadMore'));
    expect(await screen.findByText('Old skill')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith({ cursor: 'c1', limit: 60 });
    fireEvent.change(screen.getByPlaceholderText('guid.hubHome.artifacts.search'), { target: { value: 'Old skill' } });
    expect(screen.queryByText('New skill')).toBeNull();
    expect(screen.getByText('Old skill')).toBeTruthy();
  });

    it('reports partial loading errors instead of pretending the library is empty', async () => {
    vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValue({ items: [{ id: 'c1', name: 'Chat' }] } as never);
    vi.spyOn(ipcBridge.conversation.listArtifacts, 'invoke').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([artifact('1', 5, 'Recovered skill')]);
    render(<ArtifactsPage />);
    expect(await screen.findByText('guid.hubHome.artifacts.partialFailure')).toBeTruthy();
    fireEvent.click(screen.getByText('guid.hubHome.artifacts.refresh'));
    expect(await screen.findByText('Recovered skill')).toBeTruthy();
    expect(screen.queryByText('guid.hubHome.artifacts.partialFailure')).toBeNull();
    fireEvent.change(screen.getByLabelText('guid.hubHome.artifacts.filterStatus'), { target: { value: 'saved' } });
    expect(screen.queryByText('Recovered skill')).toBeNull();
  });

    it('admits live events only for loaded conversations and preserves newer updates', async () => {
    let listener: ((value: IConversationArtifact) => void) | undefined;
    const off = vi.fn();
    const subscription = vi.spyOn(ipcBridge.conversation.artifactStream, 'on').mockImplementation((callback) => { listener = callback; return off; });
    vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValue({ items: [{ id: 'c1', name: 'Chat' }] } as never);
    vi.spyOn(ipcBridge.conversation.listArtifacts, 'invoke').mockResolvedValue([artifact('a', 5, 'Initial')]);
    const { unmount } = render(<ArtifactsPage />);
    await screen.findByText('Initial');
    act(() => {
      listener?.({ ...artifact('a', 5, 'Updated'), updated_at: 10 });
      listener?.({ ...artifact('b', 6, 'Foreign'), conversation_id: 'foreign' });
      listener?.(artifact('a', 5, 'Stale'));
    });
    expect(screen.getByText('Updated')).toBeTruthy();
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.queryByText('Foreign')).toBeNull();
    unmount();
    expect(off).toHaveBeenCalledOnce();
    subscription.mockRestore();
  });

    it('uses native preview history to save and read artifact versions without restoring backend state', async () => {
    const item = artifact('a', 5, 'Current skill');
    const target = { contentType: 'code', language: 'json', conversation_id: 'c1', title: 'conversation-artifact:a' };
    const snapshot = { id: '11111111-1111-4111-8111-111111111111', label: 'v1', created_at: 5, size: 20, contentType: 'code' as const };
    vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValue({ items: [{ id: 'c1', name: 'Chat' }] } as never);
    vi.spyOn(ipcBridge.conversation.listArtifacts, 'invoke').mockResolvedValue([item]);
    const list = vi.spyOn(ipcBridge.previewHistory.list, 'invoke').mockResolvedValueOnce([]).mockResolvedValue([snapshot]);
    const save = vi.spyOn(ipcBridge.previewHistory.save, 'invoke').mockResolvedValue(snapshot);
    const get = vi.spyOn(ipcBridge.previewHistory.getContent, 'invoke').mockResolvedValue({ snapshot, content: 'older version' });
    render(<ArtifactsPage />);
    fireEvent.click(await screen.findByText('guid.hubHome.artifacts.history'));
    await screen.findByText('guid.hubHome.artifacts.noVersions');
    fireEvent.click(screen.getByText('guid.hubHome.artifacts.saveVersion'));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ target, content: JSON.stringify(item, null, 2) }));
    fireEvent.click(await screen.findByRole('button', { name: /11111111$/ }));
    await waitFor(() => expect(screen.getByTestId('artifact-version-content')).toHaveTextContent('older version'));
    expect(list).toHaveBeenCalledWith({ target });
    expect(get).toHaveBeenCalledWith({ target, snapshot_id: snapshot.id });
    fireEvent.click(screen.getByText('guid.hubHome.artifacts.currentVersion'));
    expect(screen.getByTestId('artifact-version-content')).toHaveTextContent('Current skill');
    list.mockRestore(); save.mockRestore(); get.mockRestore();
  });

  it('lists real artifact records and opens their conversation', async () => {
    vi.spyOn(ipcBridge.database.getUserConversations, 'invoke').mockResolvedValue({
      items: [{ id: 'c1', name: 'Chat one' }],
    } as never);
    vi.spyOn(ipcBridge.conversation.listArtifacts, 'invoke').mockResolvedValue([artifact('1', 5, 'My skill')]);
    render(<ArtifactsPage />);
    const row = await screen.findByText('My skill');
    fireEvent.click(row);
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/conversation/c1'));
  });
});
