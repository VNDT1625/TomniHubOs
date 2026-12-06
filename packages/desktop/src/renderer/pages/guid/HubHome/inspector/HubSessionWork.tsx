import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { TMessage } from '@/common/chat/chatLib';
import type { HubActivityItem } from '@/common/types/agent/hubActivity';
import { CheckCircle2, Circle, CircleAlert, Loader2, RefreshCw } from 'lucide-react';
import { selectChanges, selectTasks } from './sessionEvidence';

type Props = { conversationId?: string; item?: HubActivityItem; mode: 'tasks' | 'changes' };
const PAGE_SIZE = 60;
const MAX_PAGES = 4;
const EMPTY: TMessage[] = [];

/** Bounded projection from the selected native conversation. Poll only while mounted and running. */
export function HubSessionWork({ conversationId, item, mode }: Props) {
  const { t } = useTranslation();
  const key = (name: string) => t('guid.hubHome.work.' + name);
  const [snapshot, setSnapshot] = useState<{ id: string; messages: TMessage[]; limited: boolean }>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(Boolean(conversationId));
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!conversationId) return;
    let alive = true;
    let busy = false;
    const refresh = async (): Promise<void> => {
      if (busy || !alive) return;
      busy = true;
      try {
        const pages: TMessage[] = [];
        let more = false;
        for (let page = 1; page <= MAX_PAGES; page++) {
          const result = await ipcBridge.database.getConversationMessages.invoke({
            conversation_id: conversationId, page, page_size: PAGE_SIZE, order: 'desc', content_mode: 'full',
          });
          if (!alive) return;
          pages.push(...(result.items ?? []));
          more = Boolean(result.has_more);
          if (!more) break;
        }
        const messages = [...new Map(pages.map(message => [message.id, message])).values()]
          .toSorted((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
        if (alive) { setSnapshot({ id: conversationId, messages, limited: more }); setError(false); }
      } catch { if (alive) setError(true); }
      finally { busy = false; if (alive) setLoading(false); }
    };
    setLoading(true);
    setError(false);
    void refresh();
    const timer = item?.status === 'running' || item?.status === 'needs_input'
      ? window.setInterval((): void => { void refresh(); }, 5000) : undefined;
    return () => { alive = false; if (timer !== undefined) window.clearInterval(timer); };
  }, [conversationId, item?.status, revision]);
  const current = snapshot?.id === conversationId ? snapshot : undefined;
  const messages = current?.messages ?? EMPTY;
  const tasks = useMemo(() => selectTasks(messages), [messages]);
  const changes = useMemo(() => selectChanges(messages), [messages]);
  const done = tasks.rows.filter(row => row.state === 'done').length;
  const icons = { done: CheckCircle2, running: Loader2, pending: Circle, error: CircleAlert };
  return (
    <div className='hub-session-work' data-testid={'hub-session-' + mode}>
      <div className='hub-session-work-head'>
        <strong>{key(mode)}</strong>
        {conversationId && <button type='button' className='hub-tab-btn' aria-label={key('refresh')} disabled={loading}
          onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} /></button>}
      </div>
      {error && <p role='alert' className='hub-inspector-muted'>{key('loadError')}</p>}
      {loading && !current && <p role='status' className='hub-inspector-muted'>{key('loading')}</p>}
      {current?.limited && <p className='hub-inspector-muted'>{key('limited')}</p>}
      {mode === 'tasks' ? <>
        <p className='hub-inspector-muted'>{key('planSource')}</p>
        {tasks.rows.length > 0 && <>
          <div className='hub-session-work-progress'><progress value={done} max={tasks.rows.length} aria-label={key('progress')} />
            <span>{done}/{tasks.rows.length}</span></div>
          {tasks.rows.map(row => {
            const Icon = icons[row.state];
            return <div key={row.id} className='hub-session-work-row'>
              <Icon size={15} className={'hub-inspector-step-icon--' + row.state} />
              <span>{row.label}</span><small>{key(row.state)}</small>
            </div>;
          })}
        </>}
        {!tasks.rows.length && !loading && <p className='hub-inspector-muted'>{key('noTasks')}</p>}
      </> : <>
        <p className='hub-inspector-muted'>{key('changesSource')}</p>
        {changes.map(row => <details key={row.id} className='hub-session-change'>
          <summary><span>{row.path}</span><small>{key(row.kind)}</small></summary>
          <p className='hub-inspector-muted'>{key(row.source === 'acp' ? 'agentReported' : 'mtuiReceipt')}</p>
          {row.before !== undefined && <><small>{key('before')}</small><pre className='hub-session-change-before'>{row.before}</pre></>}
          {row.after !== undefined && <><small>{key('after')}</small><pre className='hub-session-change-after'>{row.after}</pre></>}
          {row.truncated && <p className='hub-inspector-muted'>{key('previewLimited')}</p>}
          {row.before === undefined && row.after === undefined && <p className='hub-inspector-muted'>{key('noDiff')}</p>}
        </details>)}
        {!changes.length && !loading && <p className='hub-inspector-muted'>{key('noChanges')}</p>}
      </>}
    </div>
  );
}
