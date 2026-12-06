/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  HubFileErrorCode,
  HubFileResult,
  LibraryEntrySummary,
} from '@/common/integrations/library/libraryContracts';
import { fileViewerPath } from '@/renderer/pages/integrations/fileViewer/fileViewerRoute';
import { Button, Input } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

type LoadState = 'loading' | 'ready' | 'error';
const normalizeSearch = (value: string): string => value.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/** Library (S11): documents the person keeps by location. Files are never copied; a moved file offers "choose again". */
const LibraryPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<LibraryEntrySummary[]>([]);
  const [load, setLoad] = useState<LoadState>('loading');
    const [query, setQuery] = useState('');
  const [editingTags, setEditingTags] = useState<string>();
    const [tagDraft, setTagDraft] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [replacementTag, setReplacementTag] = useState('');
  const allTags = useMemo(() => [...new Map(entries.flatMap((entry) => (entry.tags ?? []).map((tag) => [tag.toLocaleLowerCase(), tag] as const))).values()].sort((a, b) => a.localeCompare(b)), [entries]);
    const [actionError, setActionError] = useState<HubFileErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const mutation = useRef(false);
    const generation = useRef(0);
  const scanGeneration = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [contentScan, setContentScan] = useState<{ hits: ReadonlySet<string>; checked: number; skipped: number; limited: boolean }>();
    const [indexedSearch, setIndexedSearch] = useState<{ hits: ReadonlySet<string>; stale: number; truncated: number }>();
  const [indexNotice, setIndexNotice] = useState(false);
  const clearScan = (): void => { scanGeneration.current += 1; setContentScan(undefined); setIndexedSearch(undefined); setScanning(false); };

  const refresh = useCallback(async () => {
        const version = ++generation.current;
    const api = window.electronAPI?.library;
    if (!api) {
      setLoad('error');
      return;
    }
    try {
      const result = await api.list();
            if (generation.current !== version) return;
      if (result.ok) {
        setEntries(result.data);
        setLoad('ready');
      } else {
        setLoad('error');
      }
        } catch {
      if (generation.current === version) setLoad('error');
    }
  }, []);

  useEffect(() => {
        void refresh();
        return () => { generation.current += 1; scanGeneration.current += 1; };
  }, [refresh]);

  /** Runs one mutation, then reloads so "missing" is re-evaluated by Main. A cancelled picker is not an error. */
  const run = useCallback(
    async (action: () => Promise<HubFileResult<unknown>> | undefined) => {
            if (mutation.current) return;
            mutation.current = true;
            clearScan();
      setIndexNotice(false);
      setBusy(true);
      setActionError(null);
      try {
        const result = await action();
                if (!result) setActionError('IO_ERROR');
        else if (result.ok === false && result.code !== 'CANCELLED') setActionError(result.code);
      } catch {
        setActionError('IO_ERROR');
      }
            try { await refresh(); } finally { mutation.current = false; setBusy(false); }
    },
    [refresh]
  );

    /** Explicit local-only content scan using the existing scoped, read-only file viewer. */
  const searchContent = async (): Promise<void> => {
    const words = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
    if (!words.length || scanning || busy) return;
    const version = ++scanGeneration.current;
    setScanning(true);
        setContentScan(undefined);
    setIndexedSearch(undefined);
    const candidates = entries.filter((entry) => !entry.missing);
    const hits = new Set<string>();
    let checked = 0;
    let skipped = entries.length - candidates.length;
    let limited = candidates.length > 100;
    try {
      for (const entry of candidates.slice(0, 100)) {
        if (scanGeneration.current !== version) return;
        try {
          const result = await window.electronAPI?.fileViewer?.read({ ref: { kind: 'library', id: entry.id } });
          if (scanGeneration.current !== version) return;
          if (!result?.ok) { skipped += 1; continue; }
          const content = result.data.content;
          let text: string;
          if (content.kind === 'text' || content.kind === 'markdown' || content.kind === 'code') text = content.text;
          else if (content.kind === 'office') text = content.sections.map((section) => `${section.title}\n${section.text}`).join('\n');
          else { skipped += 1; continue; }
          checked += 1;
          if (content.truncated || text.length > 250_000) limited = true;
                    const haystack = normalizeSearch(text.slice(0, 250_000));
          if (words.every((word) => haystack.includes(word))) hits.add(entry.id);
        } catch { skipped += 1; }
      }
      if (scanGeneration.current === version) setContentScan({ hits, checked, skipped, limited });
    } finally {
      if (scanGeneration.current === version) setScanning(false);
    }
  };

    const searchSavedIndex = async (refreshChanged = false): Promise<void> => {
    if (!query.trim() || scanning || busy) return;
    const version = ++scanGeneration.current;
    setContentScan(undefined);
    setIndexedSearch(undefined);
    setActionError(null);
    setScanning(true);
    try {
      const result = await window.electronAPI?.library?.searchContentIndex?.({ query: query.trim(), refreshChanged });
      if (scanGeneration.current !== version) return;
      if (result?.ok) setIndexedSearch({ hits: new Set(result.data.ids), stale: result.data.stale, truncated: result.data.truncated });
      else setActionError('IO_ERROR');
    } catch { if (scanGeneration.current === version) setActionError('IO_ERROR'); }
    finally { if (scanGeneration.current === version) setScanning(false); }
  };

  const visible = useMemo(() => {
        const words = normalizeSearch(query)
      .split(/\s+/)
      .filter((word) => word.length > 0);
    return entries.filter((entry) => {
            const haystack = normalizeSearch(`${entry.name}\n${entry.path}\n${entry.extension}\n${entry.tags?.join(' ') ?? ''}`);
                  const tagMatches = !tagFilter || entry.tags?.some((tag) => tag.toLocaleLowerCase() === tagFilter.toLocaleLowerCase());
      return Boolean(tagMatches && (words.every((word) => haystack.includes(word)) || contentScan?.hits.has(entry.id) || indexedSearch?.hits.has(entry.id)));
    });
    }, [entries, query, contentScan, indexedSearch, tagFilter]);

  return (
    <div className='hub-page hub-lib' data-testid='hub-library-page'>
      <header className='hub-page-heading'>
        <div>
          <h1>{t('guid.hubHome.library.title')}</h1>
          <p>{t('guid.hubHome.library.subtitle')}</p>
        </div>
        <Button type='primary' disabled={busy} onClick={() => void run(() => window.electronAPI?.library?.add())}>
          {t('guid.hubHome.library.add')}
        </Button>
      </header>
      <Input
        allowClear
        className='hub-page-search'
        placeholder={t('guid.hubHome.library.searchPlaceholder')}
        value={query}
                onChange={(value) => { clearScan(); setQuery(value); }}
      />
      <div className='hub-lib-actions'>
        <Button disabled={!query.trim() || load !== 'ready' || busy || scanning} onClick={() => void searchContent()}>{t('guid.hubHome.library.searchContent')}</Button>
                {window.electronAPI?.library?.searchContentIndex && <Button disabled={!query.trim() || query.length > 512 || busy || scanning || !entries.some((entry) => entry.indexed)} onClick={() => void searchSavedIndex()}>{t('guid.hubHome.library.indexSearch')}</Button>}
                {window.electronAPI?.library?.searchContentIndex && <Button disabled={!query.trim() || query.length > 512 || busy || scanning || !entries.some((entry) => entry.indexed)} onClick={() => {
          if (window.confirm(t('guid.hubHome.library.indexRefreshConsent'))) void searchSavedIndex(true);
        }}>{t('guid.hubHome.library.indexRefreshSearch')}</Button>}
        {window.electronAPI?.library?.clearContentIndex && entries.some((entry) => entry.indexed) && <Button disabled={busy} onClick={() => {
          if (window.confirm(t('guid.hubHome.library.indexClearConfirm'))) void run(() => window.electronAPI?.library?.clearContentIndex?.({}));
        }}>{t('guid.hubHome.library.indexClearAll')}</Button>}
        {scanning && <Button onClick={clearScan}>{t('guid.hubHome.library.cancelSearch')}</Button>}
      </div>
            {allTags.length > 0 && <div className='hub-lib-actions'>
        <select aria-label={t('guid.hubHome.library.allTags')} value={tagFilter} onChange={(event) => { setTagFilter(event.target.value); setReplacementTag(''); }} disabled={busy}>
          <option value=''>{t('guid.hubHome.library.allTags')}</option>
          {allTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
        </select>
        {tagFilter && window.electronAPI?.library?.replaceTag && <>
          <Input value={replacementTag} onChange={setReplacementTag} maxLength={48} disabled={busy} placeholder={t('guid.hubHome.library.renameTag')} />
          <Button disabled={busy || !replacementTag.trim()} onClick={() => {
            const to = replacementTag.trim();
            if (!window.confirm(t('guid.hubHome.library.replaceTagConfirm', { from: tagFilter, to }))) return;
            void run(async () => {
              const result = await window.electronAPI?.library?.replaceTag?.({ from: tagFilter, to });
              if (result?.ok) { setTagFilter(''); setReplacementTag(''); }
              return result ?? { ok: false, code: 'IO_ERROR' };
            });
          }}>{t('guid.hubHome.library.renameTag')}</Button>
          <Button status='danger' disabled={busy} onClick={() => {
            if (!window.confirm(t('guid.hubHome.library.deleteTagConfirm', { tag: tagFilter }))) return;
            void run(async () => {
              const result = await window.electronAPI?.library?.replaceTag?.({ from: tagFilter, to: null });
              if (result?.ok) { setTagFilter(''); setReplacementTag(''); }
              return result ?? { ok: false, code: 'IO_ERROR' };
            });
          }}>{t('guid.hubHome.library.deleteTag')}</Button>
        </>}
      </div>}
      {scanning && <p role='status'>{t('guid.hubHome.library.scanningContent')}</p>}
      {contentScan && <p role='status'>{t('guid.hubHome.library.contentSummary', { checked: contentScan.checked, skipped: contentScan.skipped })} {contentScan.limited && t('guid.hubHome.library.contentLimited')}</p>}
            {indexedSearch && <p role='status'>{t('guid.hubHome.library.indexSummary', { count: indexedSearch.hits.size, stale: indexedSearch.stale, truncated: indexedSearch.truncated })}</p>}
      {indexNotice && <p role='status'>{t('guid.hubHome.library.indexTruncated')}</p>}
      {actionError && (
        <p className='hub-fv-notice hub-fv-notice--bad' role='alert'>
          {t(
            actionError === 'INVALID_REQUEST'
              ? 'guid.hubHome.library.errors.duplicate'
              : 'guid.hubHome.library.errors.generic'
          )}
        </p>
      )}
      {load === 'loading' && (
        <p className='hub-fv-notice' role='status'>
          {t('guid.hubHome.library.loading')}
        </p>
      )}
      {load === 'error' && (
        <p className='hub-fv-notice hub-fv-notice--bad' role='alert'>
          {t('guid.hubHome.library.errors.generic')}
        </p>
      )}
      {load === 'ready' && entries.length === 0 && (
        <div className='hub-lib-empty' data-testid='library-empty'>
          <strong>{t('guid.hubHome.library.empty')}</strong>
          <span>{t('guid.hubHome.library.emptyHint')}</span>
        </div>
      )}
      {load === 'ready' && !scanning && entries.length > 0 && visible.length === 0 && (
        <p className='hub-fv-notice' role='status'>
          {t('guid.hubHome.library.noMatches')}
        </p>
      )}
      {visible.length > 0 && (
        <ul className='hub-lib-list' aria-label={t('guid.hubHome.library.listLabel')}>
          {visible.map((entry) => (
            <li key={entry.id} className={`hub-lib-row ${entry.missing ? 'hub-lib-row--missing' : ''}`}>
              <div className='hub-lib-info'>
                <strong>{entry.name}</strong>
                                <span className='hub-lib-path'>{entry.path}</span>
                                {!!entry.tags?.length && <span>{entry.tags.join(' · ')}</span>}
                {entry.indexed && <span>{t('guid.hubHome.library.indexReady')}</span>}
                {editingTags === entry.id && <div className='hub-lib-actions'>
                  <Input value={tagDraft} maxLength={1000} onChange={setTagDraft} aria-label={t('guid.hubHome.library.tags')} placeholder={t('guid.hubHome.library.tagsHint')} disabled={busy} />
                  <Button size='small' disabled={busy || tagDraft.split(',').filter((tag) => tag.trim()).length > 20 || tagDraft.split(',').some((tag) => tag.trim().length > 48)} onClick={() => void run(async () => {
                    const result = await window.electronAPI?.library?.setTags?.({ entryId: entry.id, tags: tagDraft.split(',').map((tag) => tag.trim()).filter(Boolean) });
                    if (result?.ok) setEditingTags(undefined);
                    return result ?? { ok: false, code: 'IO_ERROR' };
                  })}>{t('guid.hubHome.library.saveTags')}</Button>
                  <Button size='small' disabled={busy} onClick={() => setEditingTags(undefined)}>{t('guid.hubHome.library.cancelSearch')}</Button>
                </div>}
                {entry.missing && (
                  <span className='hub-lib-missing' role='status'>
                    <strong>{t('guid.hubHome.library.missing')}</strong>
                    <span>{t('guid.hubHome.library.missingHint')}</span>
                  </span>
                )}
              </div>
                            <div className='hub-lib-actions'>
                {window.electronAPI?.library?.setTags && editingTags !== entry.id && <Button size='small' disabled={busy} onClick={() => { setEditingTags(entry.id); setTagDraft(entry.tags?.join(', ') ?? ''); }}>{t('guid.hubHome.library.tags')}</Button>}
                                {!entry.missing && window.electronAPI?.library?.buildContentIndex && ['.txt', '.md', '.markdown', '.csv', '.tsv', '.docx', '.xlsx', '.pptx'].includes(entry.extension) && <Button size='small' disabled={busy} onClick={() => void run(async () => {
                  const result = await window.electronAPI?.library?.buildContentIndex?.({ entryId: entry.id });
                  if (result?.ok && result.data.truncated) setIndexNotice(true);
                  return result ?? { ok: false, code: 'IO_ERROR' };
                })}>{t('guid.hubHome.library.indexBuild')}</Button>}
                {entry.indexed && window.electronAPI?.library?.clearContentIndex && <Button size='small' disabled={busy} onClick={() => void run(() => window.electronAPI?.library?.clearContentIndex?.({ entryId: entry.id }))}>{t('guid.hubHome.library.indexClear')}</Button>}
                {entry.missing ? (
                  <Button
                    type='secondary'
                                        size='small'
                    disabled={busy}
                    onClick={() => void run(() => window.electronAPI?.library?.repick({ entryId: entry.id }))}
                  >
                    {t('guid.hubHome.library.repick')}
                  </Button>
                ) : (
                  <Button
                    type='secondary'
                    size='small'
                    onClick={() => navigate(fileViewerPath({ kind: 'library', id: entry.id }))}
                  >
                    {t('guid.hubHome.library.open')}
                  </Button>
                )}
                <Button
                  type='secondary'
                                    size='small'
                  disabled={busy}
                  onClick={() => void run(() => window.electronAPI?.library?.remove({ entryId: entry.id }))}
                >
                  {t('guid.hubHome.library.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default LibraryPage;
