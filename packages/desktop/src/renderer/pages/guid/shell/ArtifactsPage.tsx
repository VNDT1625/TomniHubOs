/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { IConversationArtifact } from '@/common/adapter/ipcBridge';
import type { PreviewHistoryTarget, PreviewSnapshotInfo } from '@/common/types/office/preview';
import { Button, Input, Spin } from '@arco-design/web-react';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { artifactTitle, collectArtifactEntries, mergeArtifactEntries, MAX_ARTIFACT_CONVERSATIONS, type ArtifactEntry } from './artifactsModel';
import styles from './ArtifactsPage.module.css';

/** Uses the existing native snapshot store, rather than a second history database. */
const ArtifactHistory: React.FC<{ entry: ArtifactEntry }> = ({ entry }) => {
  const { t } = useTranslation();
  const target: PreviewHistoryTarget = { contentType: 'code', language: 'json', conversation_id: entry.conversationId, title: 'conversation-artifact:' + entry.artifact.id };
  const [versions, setVersions] = useState<PreviewSnapshotInfo[]>([]);
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const operation = useRef(0);
  const pending = useRef(false);
  const run = async (task: (current: () => boolean) => Promise<void>): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    const version = ++operation.current;
    const current = () => operation.current === version;
    setBusy(true);
    setError(false);
    try { await task(current); }
    catch { if (current()) setError(true); }
    finally { if (current()) { pending.current = false; setBusy(false); } }
  };
  const refresh = async (current: () => boolean): Promise<void> => {
    const items = await ipcBridge.previewHistory.list.invoke({ target });
    if (current()) setVersions(items);
  };
  useEffect(() => {
    void run(refresh);
    return () => { operation.current += 1; pending.current = false; };
  }, []);
  return <section className={styles.history} aria-label={t('guid.hubHome.artifacts.history')}>
    <div className='hub-lib-actions'>
      <Button size='small' disabled={busy} onClick={() => void run(async (current) => {
        await ipcBridge.previewHistory.save.invoke({ target, content: JSON.stringify(entry.artifact, null, 2) });
        await refresh(current);
      })}>{t('guid.hubHome.artifacts.saveVersion')}</Button>
      <Button size='small' disabled={busy} onClick={() => void run(refresh)}>{t('guid.hubHome.artifacts.refresh')}</Button>
      <Button size='small' disabled={busy} onClick={() => setPreview(undefined)}>{t('guid.hubHome.artifacts.currentVersion')}</Button>
    </div>
    {error && <p role='alert'>{t('guid.hubHome.artifacts.historyError')}</p>}
    {busy && <Spin loading />}
    {!busy && !error && !versions.length && <p>{t('guid.hubHome.artifacts.noVersions')}</p>}
    {versions.length > 0 && <ul className={styles.list}>{versions.map((snapshot) => (
      <li key={snapshot.id}><Button size='small' disabled={busy} onClick={() => void run(async (current) => {
        const result = await ipcBridge.previewHistory.getContent.invoke({ target, snapshot_id: snapshot.id });
        if (!result) throw new Error('SNAPSHOT_NOT_FOUND');
        if (current()) setPreview(result.content);
      })}>{new Date(snapshot.created_at).toLocaleString()} · {snapshot.size} B · {snapshot.id.slice(0, 8)}</Button></li>
    ))}</ul>}
    <pre className={styles.preview} data-testid='artifact-version-content'>{preview ?? JSON.stringify(entry.artifact, null, 2)}</pre>
  </section>;
};

/**
 * `/artifacts`: the records agents produced in conversations (scheduled-run triggers, skill suggestions),
 * newest first. Rendered in the shell centre; it never redirects to the Store.
 */
const ArtifactsPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
    const [entries, setEntries] = useState<ArtifactEntry[]>();
  const [expandedHistory, setExpandedHistory] = useState<string>();
    const [failed, setFailed] = useState(false);
  const [partialFailures, setPartialFailures] = useState(0);
  const [kind, setKind] = useState<'all' | 'cron_trigger' | 'skill_suggest'>('all');
  const [status, setStatus] = useState<'all' | 'active' | 'pending' | 'dismissed' | 'saved'>('all');

    const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
    const generation = useRef(0);
  const knownConversations = useRef(new Map<string, string>());
  const recentEvents = useRef<ArtifactEntry[]>([]);
  const loadPage = async (after?: string): Promise<void> => {
        const version = ++generation.current;
    if (!after) { knownConversations.current.clear(); recentEvents.current = []; setExpandedHistory(undefined); }
    setBusy(true);
    setFailed(false);
    try {
      const result = await ipcBridge.database.getUserConversations.invoke({ limit: MAX_ARTIFACT_CONVERSATIONS, ...(after ? { cursor: after } : {}) });
            if (generation.current !== version) return;
      const conversations = result?.items ?? [];
      for (const conversation of conversations) knownConversations.current.set(conversation.id, conversation.name ?? conversation.id);
            let errors = 0;
      const items = await collectArtifactEntries(conversations, (conversation_id) => ipcBridge.conversation.listArtifacts.invoke({ conversation_id }), () => { errors += 1; });
      if (generation.current !== version) return;
            setPartialFailures((previous) => (after ? previous : 0) + errors);
      const next = conversations.at(-1)?.id;
      setCursor(next);
      setHasMore(Boolean(result?.has_more && next && next !== after));
            setEntries((previous) => mergeArtifactEntries(after ? previous ?? [] : [], mergeArtifactEntries(items, recentEvents.current)));
    } catch {
      if (generation.current === version) { setFailed(true); setEntries((previous) => previous ?? []); }
    } finally {
      if (generation.current === version) setBusy(false);
    }
  };
    useEffect(() => {
        let off: (() => void) | undefined;
    try { off = ipcBridge.conversation.artifactStream.on((artifact: IConversationArtifact) => {
      // Only admit events for conversations already returned by the scoped account list.
      const name = knownConversations.current.get(artifact.conversation_id);
      if (name === undefined) return;
      const entry = { artifact, conversationId: artifact.conversation_id, conversationName: name };
      recentEvents.current = mergeArtifactEntries(recentEvents.current, [entry]).slice(0, 500);
      setEntries((previous) => mergeArtifactEntries(previous ?? [], [entry]));
        }); } catch { /* The manual refresh path remains available when the stream is offline. */ }
    void loadPage();
    return () => { generation.current += 1; off?.(); };
  }, []);
  const normalized = query.trim().toLocaleLowerCase();
    const visible = entries?.filter((entry) => (kind === 'all' || kind === entry.artifact.kind) && (status === 'all' || status === entry.artifact.status) && `${artifactTitle(entry.artifact)} ${entry.conversationName}`.toLocaleLowerCase().includes(normalized));

  return (
    <div className='hub-page' data-testid='hub-artifacts-page'>
      <header className='hub-page-heading'>
        <div>
          <h1>{t('guid.hubHome.artifacts.title')}</h1>
          <p>{t('guid.hubHome.artifacts.subtitle')}</p>
        </div>
      </header>
            <Input allowClear className='hub-page-search' value={query} onChange={setQuery} placeholder={t('guid.hubHome.artifacts.search', { defaultValue: 'Search artifacts' })} />
            <div className='hub-lib-actions'>
        <select aria-label={t('guid.hubHome.artifacts.filterKind')} value={kind} onChange={(event) => { const value = event.target.value; if (value === 'all' || value === 'cron_trigger' || value === 'skill_suggest') setKind(value); }}>
          <option value='all'>{t('guid.hubHome.artifacts.all')}</option>
          {(['cron_trigger', 'skill_suggest'] as const).map((value) => <option key={value} value={value}>{t(`guid.hubHome.artifacts.kind.${value}`)}</option>)}
        </select>
        <select aria-label={t('guid.hubHome.artifacts.filterStatus')} value={status} onChange={(event) => { const value = event.target.value; if (value === 'all' || value === 'active' || value === 'pending' || value === 'dismissed' || value === 'saved') setStatus(value); }}>
          <option value='all'>{t('guid.hubHome.artifacts.all')}</option>
          {(['active', 'pending', 'dismissed', 'saved'] as const).map((value) => <option key={value} value={value}>{t(`guid.hubHome.artifacts.status.${value}`)}</option>)}
        </select>
        <Button size='small' disabled={busy} onClick={() => void loadPage()}>{t('guid.hubHome.artifacts.refresh')}</Button>
      </div>
      {failed && <p role='alert'>{t('guid.hubHome.artifacts.loadError')}</p>}
      {partialFailures > 0 && <p role='alert'>{t('guid.hubHome.artifacts.partialFailure', { count: partialFailures })}</p>}
      {entries === undefined ? (
        <Spin loading style={{ display: 'block', margin: '48px auto' }} />
      ) : entries.length === 0 ? (
        <div className={styles.empty} data-testid='hub-artifacts-empty'>
          <strong>{t(failed || partialFailures > 0 ? 'guid.hubHome.artifacts.loadError' : 'guid.hubHome.artifacts.emptyTitle')}</strong>
          {!failed && partialFailures === 0 && <span>{t('guid.hubHome.artifacts.emptyHint')}</span>}
        </div>
      ) : (
        <ul className={styles.list} data-testid='hub-artifacts-list'>
                    {visible?.map(({ artifact, conversationId, conversationName }) => (
            <li key={`${conversationId}:${artifact.id}`}>
              <button
                type='button'
                className={styles.row}
                onClick={() => navigate(`/conversation/${conversationId}`)}
              >
                <span className={styles.kind}>{t(`guid.hubHome.artifacts.kind.${artifact.kind}`)}</span>
                <strong className={styles.name}>{artifactTitle(artifact)}</strong>
                <span className={styles.meta}>
                  {conversationName} · {t(`guid.hubHome.artifacts.status.${artifact.status}`)} ·{' '}
                  {new Date(artifact.created_at).toLocaleString()}
                </span>
                            </button>
              <Button size='small' onClick={() => {
                const key = JSON.stringify([conversationId, artifact.id]);
                setExpandedHistory((previous) => previous === key ? undefined : key);
              }}>{t('guid.hubHome.artifacts.history')}</Button>
              {expandedHistory === JSON.stringify([conversationId, artifact.id]) && <ArtifactHistory key={expandedHistory} entry={{ artifact, conversationId, conversationName }} />}
            </li>
          ))}
        </ul>
            )}
      {entries && entries.length > 0 && visible?.length === 0 && <p role='status'>{t('guid.hubHome.library.noMatches')}</p>}
      {(hasMore || failed) && <Button loading={busy} disabled={busy} onClick={() => void loadPage(cursor)}>{failed ? t('guid.hubHome.artifacts.retry', { defaultValue: 'Retry' }) : t('guid.hubHome.artifacts.loadMore', { defaultValue: 'Load older conversations' })}</Button>}
    </div>
  );
};

export default ArtifactsPage;
