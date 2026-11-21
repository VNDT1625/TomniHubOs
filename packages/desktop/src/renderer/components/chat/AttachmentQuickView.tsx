import type { AttachmentQuickView as AttachmentQuickViewResult } from '@/common/chat/attachmentQuickView';
import React from 'react';
import AttachmentRichPreview from './AttachmentRichPreview';
import AttachmentPagedText from './AttachmentPagedText';
import AttachmentOfficePage from './AttachmentOfficePage';
import { attachmentQuickViewPlacement } from './attachmentQuickViewPlacement';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';



const MARKDOWN_FILE_RE = /\.(?:md|markdown|mdown|mkd|mdx)$/i;

type AttachmentQuickViewProps = {
  label: string;
  result: AttachmentQuickViewResult | undefined;
    loading: boolean;
    onLoadMore?: (offset: number) => Promise<AttachmentQuickViewResult>;
    onSearchAll?: (query: string) => Promise<AttachmentQuickViewResult>;
  onCopyAll?: () => Promise<AttachmentQuickViewResult>;
  storageKey?: string;
  anchor?: HTMLElement | null;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
  onFocus?: React.FocusEventHandler<HTMLDivElement>;
  onBlur?: React.FocusEventHandler<HTMLDivElement>;
};

const AttachmentQuickView: React.FC<AttachmentQuickViewProps> = ({
  label,
  result,
    loading,
    onLoadMore,
    onSearchAll,
  onCopyAll,
  storageKey,
  anchor,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
}) => {
      const { t } = useTranslation();
    const [mediaAspectRatio, setMediaAspectRatio] = React.useState(16 / 9);
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);
  const [, refreshBounds] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    setMediaAspectRatio(16 / 9);
    }, [result?.kind, result?.kind === 'video' ? (result.streamUrl ?? result.base64) : undefined]);
  React.useEffect(() => {
    const recalculate = () => refreshBounds();
    window.addEventListener('resize', recalculate);
    const observer = anchor && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(recalculate)
      : undefined;
    if (anchor) observer?.observe(anchor);
    return () => {
      window.removeEventListener('resize', recalculate);
      observer?.disconnect();
    };
  }, [anchor]);
  const reasonLabel = result?.kind === 'metadata' ? t(`common.attachmentQuickView.${result.reason}`) : '';
  const isMarkdown = MARKDOWN_FILE_RE.test(label);
  const extension = label.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase();
  const bounds = anchor?.getBoundingClientRect();
  const placement = bounds
    ? attachmentQuickViewPlacement({
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        anchor: bounds,
        kind: result?.kind,
        format: result?.kind === 'document' ? result.format : undefined,
        markdown: isMarkdown,
        aspectRatio: result?.kind === 'image' && result.height
          ? result.width / result.height
          : result?.kind === 'video' ? mediaAspectRatio : undefined,
      })
    : undefined;
    const anchoredStyle: React.CSSProperties | undefined = expanded
    ? { inset: 12, width: 'calc(100vw - 24px)', height: 'calc(100vh - 24px)',
        maxHeight: 'none', right: 'auto', bottom: 'auto' }
    : placement
      ? { left: placement.left, right: 'auto', bottom: placement.bottom,
          width: placement.width, height: placement.height }
      : undefined;
  const content = (
        <div
      className={`attachment-quick-view${expanded ? ' attachment-quick-view--expanded' : ''}${result?.kind === 'video' ? ' attachment-quick-view--video' : ''}${result?.kind === 'document' || result?.kind === 'office-page' ? ' attachment-quick-view--document' : ''}`}
      style={anchoredStyle}
            role={expanded ? 'dialog' : 'status'}
      aria-modal={expanded ? true : undefined}
      aria-label={t('common.attachmentQuickView.label', { label })}
      onMouseEnter={onMouseEnter}
      onMouseLeave={expanded ? undefined : onMouseLeave}
      onFocus={onFocus}
      onBlur={expanded ? undefined : onBlur}
    >
                              <div className='attachment-quick-view__header'>
        <span className='attachment-quick-view__file-icon' aria-hidden='true'>▤</span>
        <span className='attachment-quick-view__filename' title={label}>{label}</span>
                {extension && <span className='attachment-quick-view__type' aria-hidden='true'>{extension}</span>}
        {(result?.kind === 'text' || result?.kind === 'document' || result?.kind === 'office-page') &&
          <button type='button' className='attachment-quick-view__expand'
            onClick={() => setExpanded((current) => !current)}
            aria-label={t(expanded ? 'common.attachmentQuickView.exitExpanded' : 'common.attachmentQuickView.expand')}>
                        {expanded ? '↙' : '⤢'}
          </button>}
      </div>
      <div className='attachment-quick-view__body'>
        {loading ? (
          <div className='attachment-quick-view__state'>{t('common.attachmentQuickView.loading')}</div>
                        ) : result?.kind === 'text' ? (
          <AttachmentPagedText initial={result} markdown={isMarkdown} onLoadMore={onLoadMore} onSearchAll={onSearchAll} onCopyAll={onCopyAll} storageKey={storageKey} />
                                        ) : result?.kind === 'office-page' ? (
          <AttachmentOfficePage initial={result} onSelectPage={onLoadMore} storageKey={storageKey} />
        ) : result?.kind === 'document' || result?.kind === 'video' ? (
          <AttachmentRichPreview result={result} label={label} storageKey={storageKey} onMediaAspectRatio={setMediaAspectRatio} />
        ) : result?.kind === 'image' ? (
          <img
            className='attachment-quick-view__image'
            src={result.dataUrl}
            alt={label}
            width={result.width || undefined}
            height={result.height || undefined}
          />
        ) : result ? (
          <div className='attachment-quick-view__state'>{reasonLabel}</div>
        ) : null}
      </div>
    </div>
  );

  return typeof document === 'undefined' ? content : createPortal(content, document.body);
};

export default AttachmentQuickView;
