import React, { useRef, useState } from 'react';
import { GripVertical, ArrowUp, ArrowDown } from 'lucide-react';
import { useSourceReorder } from './useSourceReorder';
import { useTranslation } from 'react-i18next';
import type { RealtimeDiscoverResult } from '@/common/types/platform/realtimeContent';
import { saveFollowedNewsSources, moveFollowedNewsSource, type FollowedNewsSource } from './services/newsSourceSettings';

type Props = {
  sources: readonly FollowedNewsSource[];
  onChange: (sources: FollowedNewsSource[]) => void;
};

export const RealtimeSourceManager: React.FC<Props> = ({ sources, onChange }) => {
    const { t, i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi') ?? false;
  const latest = useRef(sources);
  latest.current = sources;
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (next: FollowedNewsSource[]): void => {
    saveFollowedNewsSources(next);
    onChange(next);
  };
    const move = (fromId:string,toId:string) => update(moveFollowedNewsSource(latest.current,fromId,toId));
  const reorder = useSourceReorder(move);
  const add = async (): Promise<void> => {
    const value = url.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      const inspect = window.electronAPI?.realtimeContent?.discoverWebsite;
      const result: RealtimeDiscoverResult = inspect
        ? await inspect({ url: value })
        : { ok: false, code: 'UNAVAILABLE' };
      if (!result.ok) {
        setError('code' in result ? result.code : 'UNAVAILABLE');
        return;
      }
            const current = latest.current;
      const existing = current.find(
        (item) => item.source.id === result.source.id || item.source.url === result.source.url
      );
      if (existing) {
        update(current.map((item) => (item === existing ? { ...item, enabled: true } : item)));
      } else if (current.length < 16) {
        update([...current, { source: result.source, enabled: true, preset: false }]);
      } else {
        setError('LIMIT_REACHED');
        return;
      }
      setUrl('');
    } catch {
      setError('OFFLINE');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className='realtime-source-manager' data-testid='realtime-news-source-manager'>
      <div className='realtime-source-manager-heading'>
        <button
          type='button'
          className='realtime-action'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t('news.hub.custom.manageSources')} · {sources.filter((entry) => entry.enabled).length}{' '}
          {expanded ? '▴' : '▾'}
        </button>
        <span className='realtime-metadata'>{t('news.hub.custom.sourceHint')}</span>
      </div>
      {expanded && (
        <div className='realtime-source-manager-content'>
                    <p className='realtime-metadata realtime-sort-hint'>{vi?'Kéo tay nắm để đổi thứ tự nguồn; dùng nút lên/xuống nếu không kéo thả.':'Drag the handle to arrange sources, or use the up/down buttons.'}</p>
          <div className='realtime-source-options realtime-sortable-sources'>
            {sources.map((entry,index) => (
              <div className='realtime-source-option' key={entry.source.id} data-source-id={entry.source.id} {...reorder.dropZone(entry.source.id)}>
                <span className='realtime-drag-handle' {...reorder.handle(entry.source.id)} title={vi?'Kéo để sắp xếp':'Drag to reorder'} aria-hidden='true'><GripVertical size={18}/></span>
                <label className='realtime-source-check'>
                  <input
                    type='checkbox'
                    checked={entry.enabled}
                    onChange={(event) =>
                      update(
                        sources.map((item) =>
                          item.source.id === entry.source.id ? { ...item, enabled: event.target.checked } : item
                        )
                      )
                    }
                  />
                  <span>
                    <strong>{entry.source.title}</strong>
                    <small>
                      {entry.source.mode === 'feed'
                        ? 'RSS / Atom'
                        : entry.source.mode === 'wordpress'
                          ? 'WordPress API'
                          : 'HTML'}{' '}
                      · {new URL(entry.source.url).hostname}
                    </small>
                  </span>
                </label>
                                <div className='realtime-source-order-actions'>
                  <button type='button' disabled={index===0} aria-label={t('news.hub.custom.up')+' '+entry.source.title} onClick={()=>move(entry.source.id,sources[index-1]!.source.id)}><ArrowUp size={14}/></button>
                  <button type='button' disabled={index===sources.length-1} aria-label={t('news.hub.custom.down')+' '+entry.source.title} onClick={()=>move(entry.source.id,sources[index+1]!.source.id)}><ArrowDown size={14}/></button>
                </div>
                {!entry.preset && (
                  <button
                    type='button'
                    className='realtime-action'
                    aria-label={`${t('news.hub.custom.removeSource')} ${entry.source.title}`}
                    onClick={() => update(sources.filter((item) => item.source.id !== entry.source.id))}
                  >
                    {t('news.hub.custom.removeSource')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <form
            className='realtime-source-add-form'
            onSubmit={(event) => {
              event.preventDefault();
              void add();
            }}
          >
            <label htmlFor='realtime-website-url'>{t('news.hub.custom.addWebsite')}</label>
            <div className='realtime-source-add-row'>
              <input
                id='realtime-website-url'
                type='url'
                value={url}
                disabled={busy}
                required
                placeholder='https://techcrunch.com'
                onChange={(event) => setUrl(event.target.value)}
              />
              <button type='submit' className='realtime-primary-button' disabled={busy || !url.trim()}>
                {busy ? t('news.refreshing') : t('news.hub.custom.inspectAndAdd')}
              </button>
            </div>
            {error && (
              <p className='realtime-warning' role='alert'>
                {t('news.hub.custom.sourceAddFailed')} ({error})
              </p>
            )}
            <small className='realtime-metadata'>{t('news.hub.custom.sourceSafetyNote')}</small>
          </form>
        </div>
      )}
    </section>
  );
};
