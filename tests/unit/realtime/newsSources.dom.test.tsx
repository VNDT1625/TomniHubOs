import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  DEFAULT_REALTIME_NEWS_SOURCES,
  type RealtimeNewsSource,
} from '../../../packages/desktop/src/common/types/platform/realtimeContent';
import { RealtimeSourceManager } from '../../../packages/desktop/src/renderer/pages/realtime/RealtimeSourceManager';
import {
  enabledNewsSources,
  readFollowedNewsSources,
  type FollowedNewsSource,
} from '../../../packages/desktop/src/renderer/pages/realtime/services/newsSourceSettings';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const mounted = () => {
  const Host: React.FC = () => {
    const [sources, setSources] = useState<FollowedNewsSource[]>(readFollowedNewsSources);
    return (
      <>
        <RealtimeSourceManager sources={sources} onChange={setSources} />
        <output data-testid='enabled'>
          {enabledNewsSources(sources)
            .map((item) => item.title)
            .join(',')}
        </output>
      </>
    );
  };
  return render(<Host />);
};
beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('electronAPI', {
    realtimeContent: {
      discoverWebsite: vi.fn(async ({ url }: { url: string }) => ({
        ok: true,
        source: {
          id: 'website:techcrunch.com:',
          url: url + '/feed/',
          title: 'techcrunch.com',
          mode: 'feed',
        } satisfies RealtimeNewsSource,
      })),
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Followed website source management', () => {
  it('enables five publisher defaults on first launch and persists off/on choices', () => {
    expect(DEFAULT_REALTIME_NEWS_SOURCES).toHaveLength(5);
    expect(
      DEFAULT_REALTIME_NEWS_SOURCES.some(
        (item) => item.id === 'perplexity-comet' && item.url.includes('news.google.com')
      )
    ).toBe(true);
    mounted();
    expect(screen.getByTestId('enabled').textContent).toContain('BBC World');
    fireEvent.click(screen.getByRole('button', { name: /news.hub.custom.manageSources/ }));
    const bbc = screen.getByRole('checkbox', { name: /BBC World/ });
    fireEvent.click(bbc);
    expect(screen.getByTestId('enabled').textContent).not.toContain('BBC World');
    expect(readFollowedNewsSources().find((item) => item.source.id === 'bbc-world')?.enabled).toBe(false);
    fireEvent.click(bbc);
    expect(readFollowedNewsSources().find((item) => item.source.id === 'bbc-world')?.enabled).toBe(true);
  });
  it('discovers the submitted website through Main and adds it as an enabled, removable source', async () => {
    mounted();
    fireEvent.click(screen.getByRole('button', { name: /news.hub.custom.manageSources/ }));
    fireEvent.change(screen.getByLabelText('news.hub.custom.addWebsite'), {
      target: { value: 'https://techcrunch.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'news.hub.custom.inspectAndAdd' }));
    await waitFor(() => expect(screen.getByTestId('enabled').textContent).toContain('techcrunch.com'));
    expect(window.electronAPI?.realtimeContent?.discoverWebsite).toHaveBeenCalledWith({
      url: 'https://techcrunch.com',
    });
    fireEvent.click(screen.getByRole('button', { name: /news.hub.custom.removeSource techcrunch.com/ }));
    expect(screen.getByTestId('enabled').textContent).not.toContain('techcrunch.com');
  });
    it('moves an added source by drag/drop and restores the exact order on remount',async()=>{
    const first=mounted();
    fireEvent.click(screen.getByRole('button',{name:/news.hub.custom.manageSources/}));
    fireEvent.change(screen.getByLabelText('news.hub.custom.addWebsite'),{target:{value:'https://techcrunch.com'}});
    fireEvent.click(screen.getByRole('button',{name:'news.hub.custom.inspectAndAdd'}));
    await waitFor(()=>expect(readFollowedNewsSources().some(item=>!item.preset)).toBe(true));
    const custom=document.querySelector('[data-source-id="website:techcrunch.com:"]')!;
    const target=document.querySelector('[data-source-id="hacker-news"]')!;
    const dataTransfer={effectAllowed:'',dropEffect:'',setData:vi.fn()};
    fireEvent.dragStart(custom.querySelector('.realtime-drag-handle')!,{dataTransfer});
    fireEvent.dragOver(target,{dataTransfer});
    expect(target.getAttribute('data-drop-target')).toBe('true');
    fireEvent.drop(target,{dataTransfer});
    expect(readFollowedNewsSources()[0]!.source.id).toBe('website:techcrunch.com:');
    expect(readFollowedNewsSources()).toHaveLength(6);
    first.unmount();mounted();
    expect(screen.getByTestId('enabled').textContent?.startsWith('techcrunch.com,')).toBe(true);
  });
  it('shows admission failures instead of silently saving unvalidated URLs', async () => {
    vi.mocked(window.electronAPI!.realtimeContent!.discoverWebsite).mockResolvedValue({ ok: false, code: 'DENIED' });
    mounted();
    fireEvent.click(screen.getByRole('button', { name: /news.hub.custom.manageSources/ }));
    fireEvent.change(screen.getByLabelText('news.hub.custom.addWebsite'), { target: { value: 'https://example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'news.hub.custom.inspectAndAdd' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('DENIED');
    expect(readFollowedNewsSources()).toHaveLength(5);
  });
});
