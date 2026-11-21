import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';
import { renderPowerPointQuickView, renderWordQuickView, type PresentationQuickViewRenderer } from './attachmentOfficeRenderers';
import AttachmentDocumentToolbar from './AttachmentDocumentToolbar';
import QuickViewCopyMenu from './QuickViewCopyMenu';
import { loadDocumentViewState, saveDocumentViewState } from './attachmentDocumentViewState';

type DocumentResult = Extract<AttachmentQuickView, { kind: 'document' }>;
type VideoResult = Extract<AttachmentQuickView, { kind: 'video' }>;

const decodeBase64 = (base64: string): ArrayBuffer => {
  const data = atob(base64);
  const bytes = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index++) bytes[index] = data.charCodeAt(index);
  return bytes.buffer;
};

const useDocumentControls = (storageKey?: string) => {
  const [preferences, setPreferences] = useState(() => loadDocumentViewState(storageKey));
  useEffect(() => { saveDocumentViewState(storageKey, preferences); }, [storageKey, preferences]);
  return { ...preferences,
    setPage: (page: number) => setPreferences((state) => ({ ...state, page })),
    setZoom: (zoom: number) => setPreferences((state) => ({ ...state, zoom })),
    setQuery: (query: string) => setPreferences((state) => ({ ...state, query })),
  };
};

/** Revocable in-memory PDF/video snapshots or Main-owned loopback Range URL. */
const MediaPreview: React.FC<{
  result: DocumentResult | VideoResult;
  label: string;
  storageKey?: string;
  onMediaAspectRatio?: (ratio: number) => void;
}> = ({ result, label, storageKey, onMediaAspectRatio }) => {
  const { t } = useTranslation();
  const controls = useDocumentControls(storageKey);
  const [src, setSrc] = useState<string>();
  const [appliedSearch, setAppliedSearch] = useState('');
  const streamUrl = result.streamUrl;
  useEffect(() => {
    if (streamUrl || !result.base64) return;
    const mime = result.kind === 'video' ? result.mime : 'application/pdf';
    const url = URL.createObjectURL(new Blob([decodeBase64(result.base64)], { type: mime }));
    setSrc(url);
    return () => { URL.revokeObjectURL(url); setSrc(undefined); };
  }, [result.base64, result.kind, result.kind === 'video' ? result.mime : 'application/pdf', streamUrl]);

  const source = streamUrl ?? src;
  if (!source) return <div className='attachment-quick-view__state'>{t('common.attachmentQuickView.loading')}</div>;
  if (result.kind === 'video') {
    return <video className='attachment-quick-view__video' src={source} controls preload='metadata' playsInline
      autoPlay={false} aria-label={label}
      onLoadedMetadata={(event) => {
        const element = event.currentTarget;
        if (element.videoWidth > 0 && element.videoHeight > 0) {
          onMediaAspectRatio?.(element.videoWidth / element.videoHeight);
        }
      }}
      onClick={(event) => event.stopPropagation()} />;
  }

  const pdfParameters: string[] = [];
  if (controls.page !== 1) pdfParameters.push(`page=${controls.page}`);
  if (controls.zoom !== 100) pdfParameters.push(`zoom=${controls.zoom}`);
  if (appliedSearch.trim()) pdfParameters.push(`search=${encodeURIComponent(appliedSearch)}`);
  const pdfSource = pdfParameters.length ? `${source}#${pdfParameters.join('&')}` : source;
  return <div className='attachment-quick-view__document'>
    <AttachmentDocumentToolbar label={label} page={controls.page} zoom={controls.zoom}
      query={controls.query} onQueryChange={controls.setQuery}
      onPageChange={controls.setPage} onZoomChange={controls.setZoom}
      onFind={() => setAppliedSearch(controls.query.trim())} />
    <div className='attachment-quick-view__document-note'>
      {t('common.attachmentQuickView.pdfNativeControls')}
    </div>
    <embed className='attachment-quick-view__pdf' src={pdfSource} type='application/pdf' aria-label={label} />
  </div>;
};

/** Bounded Word/PPTX engines. DOM find uses text nodes without injecting HTML. */
const OfficePreview: React.FC<{ result: DocumentResult; storageKey?: string }> = ({ result, storageKey }) => {
  const { t } = useTranslation();
  const controls = useDocumentControls(storageKey);
  const viewport = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const pptRef = useRef<PresentationQuickViewRenderer | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState(false);
    const [ready, setReady] = useState(false);
  const initialScroll = useRef(loadDocumentViewState(storageKey).scrollTop ?? 0);
  const [searchStatus, setSearchStatus] = useState<number | undefined>(undefined);
  const findCursor = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const element = container.current;
    if (!element) return;
    setError(false);
    setCount(0);
    setReady(false);
    const render = async () => {
      try {
        if (!result.base64) throw new Error('Office preview missing document data');
        const buffer = decodeBase64(result.base64);
        if (result.format === 'docx') {
          if (!cancelled) await renderWordQuickView(buffer, element);
        } else if (!cancelled) {
          const instance = await renderPowerPointQuickView(buffer, element);
          if (cancelled) { instance.destroy(); return; }
          pptRef.current = instance;
          setCount(instance.slideCount);
          const page = Math.max(1, Math.min(controls.page, instance.slideCount));
          if (page !== 1) instance.renderSingleSlide(page - 1);
          if (page !== controls.page) controls.setPage(page);
        }
                if (!cancelled) {
          setReady(true);
          if (viewport.current) viewport.current.scrollTop = initialScroll.current;
        }
      } catch {
        if (!cancelled) setError(true);
      }
    };
    void render();
    return () => {
      cancelled = true;
      try { pptRef.current?.destroy(); } catch { /* third-party cleanup */ }
      pptRef.current = null;
      element.replaceChildren();
    };
    // The Office renderer must not re-render the entire document when page or
    // zoom changes, so the initial saved page is read only once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.base64, result.format]);

  const goToPage = (page: number) => {
    if (!pptRef.current || page < 1 || page > count) return;
    pptRef.current.renderSingleSlide(page - 1);
    controls.setPage(page);
    findCursor.current = 0;
    setSearchStatus(undefined);
  };

  const findInRenderedPage = () => {
    const element = container.current;
    const query = controls.query.trim().toLocaleLowerCase();
    if (!element || !query || !ready) return;
    const matches: HTMLElement[] = [];
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.textContent?.toLocaleLowerCase().includes(query) && node.parentElement) {
        matches.push(node.parentElement);
        if (matches.length >= 100) break;
      }
    }
    setSearchStatus(matches.length);
    if (matches.length) {
      const match = matches[findCursor.current % matches.length];
      match.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      findCursor.current++;
    }
  };

  return <div className='attachment-quick-view__office'>
        <div className='attachment-quick-view__office-toolbar'>
      <AttachmentDocumentToolbar label={result.format} page={controls.page}
      totalPages={result.format === 'pptx' ? count || undefined : undefined}
      onPageChange={result.format === 'pptx' ? goToPage : undefined}
      zoom={controls.zoom} onZoomChange={controls.setZoom} query={controls.query}
      onQueryChange={(value) => { controls.setQuery(value); setSearchStatus(undefined); findCursor.current = 0; }}
            onFind={findInRenderedPage} matchCount={searchStatus} />
      <QuickViewCopyMenu getRoot={() => container.current}
        getVisibleText={() => container.current?.innerText || container.current?.textContent || ''} />
    </div>
    {error && <div className='attachment-quick-view__state' role='alert'>{t('common.attachmentQuickView.unsupported')}</div>}
            <div className='attachment-quick-view__office-canvas' ref={viewport}
      onScroll={(event) => {
        saveDocumentViewState(storageKey, { page: controls.page, zoom: controls.zoom,
          query: controls.query, scrollTop: event.currentTarget.scrollTop });
      }}
      data-testid='attachment-quick-view-office'>
      <div ref={container} style={{ zoom: controls.zoom / 100 }} />
    </div>
  </div>;
};

const AttachmentRichPreview: React.FC<{
  result: DocumentResult | VideoResult;
  label: string;
  storageKey?: string;
  onMediaAspectRatio?: (ratio: number) => void;
}> = ({ result, label, storageKey, onMediaAspectRatio }) => {
  if (result.kind === 'video' || result.format === 'pdf') {
    return <MediaPreview result={result} label={label} storageKey={storageKey}
      onMediaAspectRatio={onMediaAspectRatio} />;
  }
  return <OfficePreview result={result} storageKey={storageKey} />;
};

export default AttachmentRichPreview;
