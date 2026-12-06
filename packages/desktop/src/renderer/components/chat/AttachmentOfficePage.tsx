import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';
import AttachmentDocumentToolbar from './AttachmentDocumentToolbar';
import QuickViewCopyMenu from './QuickViewCopyMenu';
import { loadDocumentViewState, saveDocumentViewState } from './attachmentDocumentViewState';

type Page = Extract<AttachmentQuickView, { kind: 'office-page' }>;

/** Large Office uses a bounded text-only page/slide, never executes document macros. */
const AttachmentOfficePage: React.FC<{
  initial: Page;
  onSelectPage?: (page: number) => Promise<AttachmentQuickView>;
  storageKey?: string;
}> = ({ initial, onSelectPage, storageKey }) => {
  const { t } = useTranslation();
  const remembered = useMemo(() => loadDocumentViewState(storageKey), [storageKey]);
  const [current, setCurrent] = useState(initial);
  const [zoom, setZoom] = useState(remembered.zoom);
  const [query, setQuery] = useState(remembered.query);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const reader = useRef<HTMLPreElement>(null);
  const onSelectRef = useRef(onSelectPage);
  onSelectRef.current = onSelectPage;

  useEffect(() => {
    request.current++;
    setCurrent(initial);
    setBusy(false);
    setError(false);
    const lastPage = remembered.page - 1;
    if (lastPage > 0 && lastPage < initial.pageCount && onSelectRef.current) {
      const sequence = request.current;
      void onSelectRef.current(lastPage).then((result) => {
        if (sequence === request.current && result.kind === 'office-page' &&
          result.format === initial.format && result.page === lastPage) setCurrent(result);
      }).catch(() => { /* Current first page remains visible. */ });
    }
    return () => { request.current++; };
  }, [initial, remembered]);

  useEffect(() => {
    saveDocumentViewState(storageKey, { page: current.page + 1, zoom, query });
  }, [storageKey, current.page, zoom, query]);

  const load = async (page: number) => {
    if (!onSelectPage || busy || page < 0 || page >= current.pageCount) return;
    const sequence = ++request.current;
    setBusy(true);
    setError(false);
    try {
      const next = await onSelectPage(page);
      if (sequence !== request.current) return;
      if (next.kind !== 'office-page' || next.page !== page ||
        next.format !== current.format || next.pageCount !== current.pageCount) {
        throw new Error('Invalid Office page');
      }
      setCurrent(next);
      if (reader.current) reader.current.scrollTop = 0;
    } catch {
      if (sequence === request.current) setError(true);
    } finally {
      if (sequence === request.current) setBusy(false);
    }
  };
  const occurrences = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return 0;
    const haystack = current.content.toLocaleLowerCase();
    let count = 0;
    for (let pos = haystack.indexOf(needle); pos !== -1 && count < 100; pos = haystack.indexOf(needle, pos + needle.length)) count++;
    return count;
  }, [current.content, query]);

  const highlighted = useMemo((): React.ReactNode => {
    if (!query.trim()) return current.content;
    const needle = query.trim().toLocaleLowerCase();
    const source = current.content.toLocaleLowerCase();
    const parts: React.ReactNode[] = [];
    let previous = 0;
    for (let at = source.indexOf(needle); at >= 0; at = source.indexOf(needle, previous)) {
      if (at > previous) parts.push(current.content.slice(previous, at));
      parts.push(<mark key={at} className='attachment-quick-view__match'>{current.content.slice(at, at + needle.length)}</mark>);
      previous = at + needle.length;
      if (previous >= source.length) break;
    }
    if (previous < source.length) parts.push(current.content.slice(previous));
    return parts;
  }, [current.content, query]);

  return <div className='attachment-quick-view__office-page'>
    <AttachmentDocumentToolbar label={current.format} page={current.page + 1}
            totalPages={current.pageCount} navigationDisabled={!onSelectPage} onPageChange={(page) => { void load(page - 1); }}
      zoom={zoom} onZoomChange={setZoom} query={query} onQueryChange={setQuery}
      matchCount={occurrences} onFind={() => reader.current?.querySelector('mark')?.scrollIntoView?.({ block: 'center' })} />
        <div className='attachment-quick-view__notice attachment-quick-view__office-notice'>
      {t('common.attachmentQuickView.officeTextOnly')}
      {current.truncated && <span>{t('guid.hubHome.fileViewer.truncated')}</span>}
      <QuickViewCopyMenu getRoot={() => reader.current} getVisibleText={() => current.content} />
    </div>
    <pre ref={reader} className='attachment-quick-view__content'
      style={{ fontSize: `calc(13.5px * ${zoom / 100})` }}>{highlighted}</pre>
    {error && <div className='attachment-quick-view__state' role='alert'>{t('common.attachmentQuickView.unavailable')}</div>}
  </div>;
};
export default AttachmentOfficePage;
