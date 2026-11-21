import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';
import { buildDocumentSections, findDocumentMatches } from './attachmentDocumentOutline';
import QuickViewRichMarkdown from './QuickViewRichMarkdown';
import { readQuickViewReaderState, saveQuickViewReaderState } from './attachmentReaderState';
import QuickViewCopyMenu from './QuickViewCopyMenu';

type TextResult = Extract<AttachmentQuickView, { kind: 'text' }>;
const MAX_VISIBLE_CHARS = 160_000;
const MIN_FONT_SCALE = 0.8;
const MAX_FONT_SCALE = 1.5;

type State = { content: string; nextOffset?: number; olderHidden: boolean };
const initialState = (initial: TextResult): State => ({
  content: initial.content, nextOffset: initial.nextOffset, olderHidden: false,
});

type ReaderProps = {
  initial: TextResult;
  markdown: boolean;
    onLoadMore?: (offset: number) => Promise<AttachmentQuickView>;
    onSearchAll?: (query: string) => Promise<AttachmentQuickView>;
  onCopyAll?: () => Promise<AttachmentQuickView>;
  storageKey?: string;
};

const highlightText = (value: string, query: string): React.ReactNode => {
  const term = query.trim();
  if (!term) return value;
  const source = value.toLocaleLowerCase();
  const target = term.toLocaleLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let found = source.indexOf(target, start);
  while (found !== -1) {
    if (found > start) parts.push(value.slice(start, found));
    parts.push(<mark className='attachment-quick-view__match' key={found}>{value.slice(found, found + term.length)}</mark>);
    start = found + target.length;
    found = source.indexOf(target, start);
  }
  if (!parts.length) return value;
  if (start < value.length) parts.push(value.slice(start));
  return parts;
};

const highlightNodes = (children: React.ReactNode, query: string): React.ReactNode =>
  React.Children.map(children, (child) => {
    if (typeof child === 'string') return highlightText(child, query);
    if (!React.isValidElement<{ children?: React.ReactNode }>(child) || !child.props.children) return child;
    return React.cloneElement(child, { children: highlightNodes(child.props.children, query) });
  });

const safeComponents = (query: string) => ({
  a: ({ children }: React.ComponentProps<'a'>) =>
    <span className='attachment-quick-view__link'>{highlightNodes(children, query)}</span>,
  img: ({ alt }: React.ComponentProps<'img'>) =>
    <span className='attachment-quick-view__image-label'>{alt}</span>,
  p: ({ children }: React.ComponentProps<'p'>) => <p>{highlightNodes(children, query)}</p>,
  li: ({ children }: React.ComponentProps<'li'>) => <li>{highlightNodes(children, query)}</li>,
  td: ({ children }: React.ComponentProps<'td'>) => <td>{highlightNodes(children, query)}</td>,
  th: ({ children }: React.ComponentProps<'th'>) => <th>{highlightNodes(children, query)}</th>,
  code: ({ children }: React.ComponentProps<'code'>) => <code>{highlightNodes(children, query)}</code>,
});

const AttachmentPagedText: React.FC<ReaderProps> = ({ initial, markdown, onLoadMore, onSearchAll, onCopyAll, storageKey }) => {
  const { t } = useTranslation();
    const saved = useMemo(() => readQuickViewReaderState(storageKey), [storageKey]);
  const [state, setState] = useState<State>(() => initialState(initial));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
    const [query, setQuery] = useState(saved?.query ?? '');
  const [searchHits, setSearchHits] = useState<Extract<AttachmentQuickView, { kind: 'search-results' }>>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);
    const [fontScale, setFontScale] = useState(saved?.fontScale ?? 1);
    const [outlineOpen, setOutlineOpen] = useState(saved?.outlineOpen ?? true);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
    const sequence = useRef(0);
    const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;
  const scrollPosition = useRef(saved?.scrollTop ?? 0);
  const currentOffset = useRef(saved?.offset ?? 0);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sequence.current++;
    setState(initialState(initial));
    setError(false);
    setLoading(false);
        setQuery(saved?.query ?? '');
    setMatchIndex(0);
    setSearchHits(undefined);
    setSearching(false);
    setFontScale(saved?.fontScale ?? 1);
    setOutlineOpen(saved?.outlineOpen ?? true);
    const initialSections = markdown ? buildDocumentSections(initial.content) : [];
    setCollapsed(new Set(initialSections.filter((section) =>
      saved?.collapsedTitles.includes(section.title)).map((section) => section.id)));
    scrollPosition.current = saved?.scrollTop ?? 0;
    currentOffset.current = saved?.offset ?? 0;
    const restorePosition = () => {
      if (contentRef.current) contentRef.current.scrollTop = scrollPosition.current;
    };
    const frame = window.requestAnimationFrame?.(restorePosition);
    if (frame === undefined) restorePosition();
    // Jump directly to the last read chunk without loading all preceding chunks.
    if (saved?.offset && loadMoreRef.current) {
      const requestId = sequence.current;
      void loadMoreRef.current(saved.offset).then((chunk) => {
        if (requestId !== sequence.current || chunk.kind !== 'text') return;
        setState({ content: chunk.content, nextOffset: chunk.nextOffset, olderHidden: saved.offset > 0 });
        window.requestAnimationFrame?.(restorePosition);
      }).catch(() => {/* File changed; first chunk remains available. */});
    }
    return () => {
      sequence.current++;
      if (frame !== undefined) window.cancelAnimationFrame?.(frame);
    };
    }, [initial, saved, markdown]);

  const sections = useMemo(() => markdown ? buildDocumentSections(state.content) : [], [markdown, state.content]);
  const headings = useMemo(() => sections.filter((section) => section.level > 0), [sections]);
  const matches = useMemo(() => findDocumentMatches(state.content, query), [state.content, query]);
    const components = useMemo(() => safeComponents(query), [query]);
  useEffect(() => {
    saveQuickViewReaderState(storageKey, {
      fontScale, query: query.slice(0, 120), outlineOpen,
      collapsedTitles: sections.filter((item) => collapsed.has(item.id)).map((item) => item.title).slice(0, 200),
      scrollTop: scrollPosition.current, offset: currentOffset.current,
    });
  }, [storageKey, fontScale, query, outlineOpen, collapsed, sections]);

    const jumpToSection = (id: string, expandContent = false) => {
    const ancestors = new Set<string>();
    if (expandContent) ancestors.add(id);
    let cursor = sections.find((section) => section.id === id);
    while (cursor?.parentId) {
      ancestors.add(cursor.parentId);
      cursor = sections.find((section) => section.id === cursor?.parentId);
    }
    if (ancestors.size) setCollapsed((old) => {
      const next = new Set(old);
      for (const ancestor of ancestors) next.delete(ancestor);
      return next;
    });
    // Scrolling after React renders any newly expanded ancestors.
        (window.requestAnimationFrame ?? window.setTimeout)(() => {
      contentRef.current?.querySelector<HTMLElement>(`#${id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    });
  };

  const changeMatch = (index: number) => {
    if (!matches.length) return;
    const target = (index + matches.length) % matches.length;
    setMatchIndex(target);
    if (markdown) {
      const position = matches[target];
      const section = sections.toReversed().find((item) => item.start <= position);
      if (section) jumpToSection(section.id, true);
    } else {
      const content = contentRef.current?.querySelector('pre');
      if (content) content.scrollTop = Math.max(0, (matches[target] / Math.max(1, state.content.length)) * content.scrollHeight - 150);
    }
  };

  const loadMore = async () => {
    if (loading || state.nextOffset === undefined || !onLoadMore) return;
    const offset = state.nextOffset;
    const request = ++sequence.current;
    setLoading(true);
    setError(false);
    try {
      const next = await onLoadMore(offset);
      if (request !== sequence.current) return;
      if (next.kind !== 'text' || (next.nextOffset !== undefined && next.nextOffset <= offset)) {
        throw new Error('Invalid text continuation');
      }
            setState((previous) => {
        const joined = previous.content + next.content;
                const visible = joined.length > MAX_VISIBLE_CHARS ? joined.slice(-MAX_VISIBLE_CHARS) : joined;
        const endOffset = next.nextOffset ?? offset + new TextEncoder().encode(next.content).length;
        currentOffset.current = Math.max(0, endOffset - new TextEncoder().encode(visible).length);
        return {
          content: visible,
          nextOffset: next.nextOffset,
          olderHidden: previous.olderHidden || joined.length > MAX_VISIBLE_CHARS,
        };
            });
      
    } catch {
      if (request === sequence.current) setError(true);
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  };

    const searchEntireDocument = async () => {
    if (!onSearchAll || !query.trim() || searching) return;
    const requestId = ++sequence.current;
    setSearching(true);
    setSearchError(false);
    try {
      const response = await onSearchAll(query.trim());
      if (requestId !== sequence.current) return;
      if (response.kind !== 'search-results') throw new Error('Invalid search result');
      setSearchHits(response);
    } catch {
      if (requestId === sequence.current) setSearchError(true);
    } finally {
      if (requestId === sequence.current) setSearching(false);
    }
  };

  const jumpToSearchHit = async (offset: number) => {
    if (!onLoadMore) return;
    const requestId = ++sequence.current;
    setSearching(true);
    setSearchError(false);
    try {
      const next = await onLoadMore(offset);
      if (requestId !== sequence.current || next.kind !== 'text') return;
      currentOffset.current = offset;
      scrollPosition.current = 0;
      setState({ content: next.content, nextOffset: next.nextOffset, olderHidden: offset > 0 });
      setSearchHits(undefined);
      setMatchIndex(0);
      if (contentRef.current) contentRef.current.scrollTop = 0;
    } catch {
      if (requestId === sequence.current) setSearchError(true);
    } finally {
      if (requestId === sequence.current) setSearching(false);
    }
  };

  const changeFont = (delta: number) =>
    setFontScale((old) => Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, Math.round((old + delta) * 10) / 10)));

  const hiddenByAncestor = (parentId?: string): boolean => {
    let cursor = parentId;
    while (cursor) {
      if (collapsed.has(cursor)) return true;
      cursor = sections.find((section) => section.id === cursor)?.parentId;
    }
    return false;
  };

  return <div className='attachment-quick-view__paged-text'
    style={{ '--quick-view-font-scale': fontScale } as React.CSSProperties}>
    <div className='attachment-quick-view__reader-toolbar'>
      {markdown && headings.length > 0 && <button className='attachment-quick-view__tool' type='button'
        aria-label={t('common.attachmentQuickView.tableOfContents')}
        aria-pressed={outlineOpen} onClick={() => setOutlineOpen((value) => !value)}>☷</button>}
      <input className='attachment-quick-view__search' type='search'
        aria-label={t('common.attachmentQuickView.searchDocument')}
        placeholder={t('common.attachmentQuickView.searchDocument')}
                        value={query} maxLength={120} onChange={(event) => { setQuery(event.target.value); setMatchIndex(0); setSearchHits(undefined); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); changeMatch(matchIndex + (event.shiftKey ? -1 : 1)); }
        }} />
              {query.trim() && <span className='attachment-quick-view__search-count' aria-live='polite'
          title={t('common.attachmentQuickView.loadedOnly')}>
        {matches.length ? `${matchIndex + 1}/${matches.length}` : t('common.attachmentQuickView.noMatches')}
      </span>}
      {query.trim() && matches.length > 0 && <>
        <button className='attachment-quick-view__tool' type='button' onClick={() => changeMatch(matchIndex - 1)}
          aria-label={t('common.attachmentQuickView.previousMatch')}>↑</button>
        <button className='attachment-quick-view__tool' type='button' onClick={() => changeMatch(matchIndex + 1)}
          aria-label={t('common.attachmentQuickView.nextMatch')}>↓</button>
      </>}
            {onSearchAll && <button type='button' className='attachment-quick-view__tool'
        disabled={!query.trim() || searching} onClick={() => { void searchEntireDocument(); }}
        aria-label={t('common.attachmentQuickView.searchEntireDocument')}>
        {searching ? '…' : t('common.attachmentQuickView.searchAllShort')}
      </button>}
            <span className='attachment-quick-view__toolbar-spacer' />
      <QuickViewCopyMenu getRoot={() => contentRef.current} getVisibleText={() => state.content} onCopyAll={onCopyAll} />
      <button className='attachment-quick-view__tool' type='button' disabled={fontScale <= MIN_FONT_SCALE}
        aria-label={t('common.attachmentQuickView.decreaseFont')} onClick={() => changeFont(-0.1)}>A−</button>
      <button className='attachment-quick-view__tool' type='button' aria-label={t('common.attachmentQuickView.resetFont')}
        onClick={() => setFontScale(1)}>{Math.round(fontScale * 100)}%</button>
      <button className='attachment-quick-view__tool' type='button' disabled={fontScale >= MAX_FONT_SCALE}
        aria-label={t('common.attachmentQuickView.increaseFont')} onClick={() => changeFont(0.1)}>A+</button>
    </div>
        {searchHits && <div className='attachment-quick-view__search-results'>
      <div className='attachment-quick-view__notice'>
        {t('common.attachmentQuickView.searchResults', { count: searchHits.matches.length })}
        {!searchHits.complete && ' · ' + t('common.attachmentQuickView.searchLimited')}
      </div>
      {searchHits.matches.map((hit, i) => <button type='button' key={`${hit.offset}-${i}`}
        className='attachment-quick-view__search-hit'
        onClick={() => { void jumpToSearchHit(hit.offset); }}>
        <span>{i + 1}.</span> {hit.excerpt}
      </button>)}
    </div>}
    {searchError && <div className='attachment-quick-view__state' role='alert'>
      {t('common.attachmentQuickView.unavailable')}
    </div>}
    <div className='attachment-quick-view__reader-layout'>
      {markdown && outlineOpen && headings.length > 0 && <nav
        className='attachment-quick-view__outline' aria-label={t('common.attachmentQuickView.tableOfContents')}>
        <div className='attachment-quick-view__outline-title'>{t('common.attachmentQuickView.tableOfContents')}</div>
        {headings.map((section) => <button key={section.id} type='button'
          className='attachment-quick-view__outline-item'
          style={{ paddingInlineStart: 8 + (section.level - 1) * 11 }}
          onClick={() => jumpToSection(section.id)} title={section.title}>{section.title}</button>)}
      </nav>}
            <div ref={contentRef} className='attachment-quick-view__reader-scroll'
        onScroll={(event) => {
          scrollPosition.current = event.currentTarget.scrollTop;
          saveQuickViewReaderState(storageKey, {
            fontScale, query: query.slice(0, 120), outlineOpen,
            collapsedTitles: sections.filter((item) => collapsed.has(item.id)).map((item) => item.title).slice(0, 200),
            scrollTop: scrollPosition.current, offset: currentOffset.current,
          });
        }}>
        {state.olderHidden && <div className='attachment-quick-view__notice'>
          {t('common.attachmentQuickView.olderHidden')}
        </div>}
        {markdown ? <div className='attachment-quick-view__content attachment-quick-view__markdown tomni-md-body'
          data-testid='attachment-quick-view-markdown'>
          {sections.filter((section) => !hiddenByAncestor(section.parentId)).map((section) => {
            const isCollapsed = collapsed.has(section.id);
            const headingComponents = {
              ...components,
              ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => {
                const tag = `h${i + 1}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
                return [tag, ({ children }: { children?: React.ReactNode }) => React.createElement(tag,
                                    { className: 'attachment-quick-view__heading' },
                  <button type='button' className='attachment-quick-view__collapse'
                    aria-label={t('common.attachmentQuickView.toggleSection', { title: section.title })}
                    aria-expanded={!isCollapsed} onClick={() => setCollapsed((old) => {
                      const next = new Set(old);
                      if (next.has(section.id)) next.delete(section.id);
                      else next.add(section.id);
                      return next;
                                        })}><span aria-hidden='true'>{isCollapsed ? '▸' : '▾'}</span></button>,
                  highlightNodes(children, query))];
              })),
            };
                        return <section key={section.id} id={section.id} className='attachment-quick-view__section'
              data-section-id={section.id}>
              {section.heading && <ReactMarkdown remarkPlugins={[remarkGfm]} components={headingComponents}>{section.heading}</ReactMarkdown>}
              {!isCollapsed && <QuickViewRichMarkdown source={section.body} components={components} />}
            </section>;
          })}
        </div> : <pre className='attachment-quick-view__content attachment-quick-view__reader-plain'>
          {query ? highlightText(state.content, query) : state.content}
        </pre>}
        {state.nextOffset !== undefined && !!onLoadMore && <div className='attachment-quick-view__pagination'>
          <button type='button' className='attachment-quick-view__load-more'
            onClick={() => { void loadMore(); }} disabled={loading}>
            {loading ? t('common.attachmentQuickView.loading') : t('common.attachmentQuickView.loadMore')}
          </button>
        </div>}
        {error && <div role='alert' className='attachment-quick-view__state'>
          {t('common.attachmentQuickView.unavailable')}
        </div>}
      </div>
    </div>
  </div>;
};

export default AttachmentPagedText;
