import React from 'react';
import { useTranslation } from 'react-i18next';

type Props = {
  label: string;
  page: number;
    totalPages?: number;
  navigationDisabled?: boolean;
  zoom: number;
  query: string;
  matchCount?: number;
  onPageChange?: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onQueryChange: (query: string) => void;
  onFind?: () => void;
};
/** Consistent navigation affordances; format-specific viewers own actual rendering. */
const AttachmentDocumentToolbar: React.FC<Props> = ({
    label, page, totalPages, navigationDisabled, zoom, query, matchCount, onPageChange, onZoomChange, onQueryChange, onFind,
}) => {
  const { t } = useTranslation();
  return <div className='attachment-quick-view__document-toolbar' role='toolbar' aria-label={label + ' controls'}>
    {onPageChange && <>
      <button type='button' disabled={navigationDisabled || page <= 1}
        aria-label={t('preview.ppt.previousSlide')} onClick={() => onPageChange(page - 1)}>‹</button>
      <input type='number' min={1} max={totalPages} value={page}
        aria-label={t('common.attachmentQuickView.page')} disabled={navigationDisabled}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isSafeInteger(next) && next >= 1) onPageChange(Math.min(next, totalPages ?? 100000));
        }} />
      <span className='attachment-quick-view__page-count'>{totalPages ? `/ ${totalPages}` : ''}</span>
      <button type='button' disabled={navigationDisabled || (!!totalPages && page >= totalPages)}
        aria-label={t('preview.ppt.nextSlide')} onClick={() => onPageChange(page + 1)}>›</button>
    </>}
    <button type='button' aria-label={t('common.attachmentQuickView.decreaseFont')}
      disabled={zoom <= 50} onClick={() => onZoomChange(Math.max(50, zoom - 25))}>−</button>
    <span className='attachment-quick-view__document-zoom'>{zoom}%</span>
    <button type='button' aria-label={t('common.attachmentQuickView.increaseFont')}
      disabled={zoom >= 200} onClick={() => onZoomChange(Math.min(200, zoom + 25))}>+</button>
    <input type='search' maxLength={120} value={query}
      placeholder={t('common.attachmentQuickView.searchDocument')}
      aria-label={t('common.attachmentQuickView.searchDocument')}
      onChange={(event) => onQueryChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') onFind?.(); }} />
    {matchCount !== undefined && query.trim() && <span aria-live='polite'>{matchCount}</span>}
    {onFind && <button type='button' disabled={!query.trim()}
      onClick={onFind} aria-label={t('common.attachmentQuickView.findInViewer')}>⌕</button>}
  </div>;
};
export default AttachmentDocumentToolbar;
