import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RealtimeDiscoverResult } from '@/common/types/platform/realtimeContent';
import { saveFollowedNewsSources, type FollowedNewsSource } from './services/newsSourceSettings';

type Props = {
  sources: readonly FollowedNewsSource[];
  onChange: (sources: FollowedNewsSource[]) => void;
};

export const RealtimeSourceManager: React.FC<Props> = ({ sources, onChange }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (next: FollowedNewsSource[]): void => {
    saveFollowedNewsSources(next);
    onChange(next);
  };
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
      const existing = sources.find(
        (item) => item.source.id === result.source.id || item.source.url === result.source.url
      );
      if (existing) {
        update(sources.map((item) => (item === existing ? { ...item, enabled: true } : item)));
      } else if (sources.length < 16) {
        update([...sources, { source: result.source, enabled: true, preset: false }]);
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
          <div className='realtime-source-options'>
            {sources.map((entry) => (
              <div className='realtime-source-option' key={entry.source.id}>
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
