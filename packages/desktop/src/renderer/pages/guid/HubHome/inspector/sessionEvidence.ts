import type { TMessage } from '@/common/chat/chatLib';

import { displayToolValue, extractToolTraceRows } from './toolTraceModel';

export type TaskRow = { id: string; label: string; state: 'pending' | 'running' | 'done' | 'error' };
export type ChangeRow = {
  id: string; path: string; kind: 'create' | 'edit' | 'delete' | 'write';
  source: 'acp' | 'mtui'; before?: string; after?: string; truncated?: boolean;
};
const MAX_ROWS = 100;
const MAX_DIFF = 8000;
const safeLabel = (text: string): string => displayToolValue(text).slice(0, 500);

/** The latest structured plan supersedes earlier plans, including an explicitly empty plan. */
export function selectTasks(messages: readonly TMessage[]): {
  rows: TaskRow[]; source: 'plan' | 'none';
} {
  const plan = messages.filter(message => !message.hidden && message.type === 'plan')
    .findLast(message => message.type === 'plan');
  if (plan?.type === 'plan') {
    const rows: TaskRow[] = [];
    for (const [index, entry] of (plan.content.entries ?? []).slice(0, MAX_ROWS).entries()) {
      if (typeof entry.content !== 'string' || !['pending', 'in_progress', 'completed'].includes(entry.status)) continue;
      rows.push({ id: String(index), label: safeLabel(entry.content),
        state: entry.status === 'completed' ? 'done' : entry.status === 'in_progress' ? 'running' : 'pending' });
    }
    return { rows, source: 'plan' };
  }
    return { rows: [], source: 'none' };
}

const sensitivePath = /(?:^|[\\/])(?:\.env(?:\.|$)|\.ssh(?:[\\/]|$)|credentials?(?:\.|[\\/]|$)|secrets?(?:\.|[\\/]|$)|id_(?:rsa|ed25519)(?:\.|$))|(?:\.pem|\.key|\.pfx|\.p12)$/i;
const safePath = (value: string): string => safeLabel(Array.from(value.slice(0, 2048)).filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join(''));
const previewText = (value: string): string => displayToolValue(value.slice(0, MAX_DIFF));

/** Evidence only: no Git-wide attribution, no parsing assistant prose as a change, no pending/failed edits. */
export function selectChanges(messages: readonly TMessage[]): ChangeRow[] {
  const latest = new Map<string, Extract<TMessage, { type: 'acp_tool_call' }>>();
  for (const message of messages) {
    if (message.hidden || message.type !== 'acp_tool_call') continue;
    const id = message.content.update?.tool_call_id;
    if (!id) continue;
    const previous = latest.get(id);
    const update = message.content.update;
    latest.set(id, { ...message, content: { ...message.content, update: {
      ...previous?.content.update, ...update, content: update.content ?? previous?.content.update.content,
    } } });
  }
  const changes: ChangeRow[] = [];
  for (const [id, message] of latest) {
    if (message.content.update.status !== 'completed') continue;
    for (const [index, diff] of (message.content.update.content ?? []).entries()) {
      if (diff.type !== 'diff' || typeof diff.path !== 'string' || typeof diff.new_text !== 'string') continue;
      const before = typeof diff.old_text === 'string' ? diff.old_text : undefined;
      const secret = sensitivePath.test(diff.path);
      changes.push({ id: id + ':' + index, path: safePath(diff.path),
        kind: diff.old_text === null ? 'create' : 'edit', source: 'acp',
        ...(secret ? {} : { before: before === undefined ? undefined : previewText(before), after: previewText(diff.new_text) }),
        truncated: secret || (before?.length ?? 0) > 3000 || diff.new_text.length > 3000 });
    }
  }
  // Main's guarded core mutation port emits this exact receipt only after MTUI succeeds.
  // It currently carries no backup/operation ID, so it is evidence of a write, not undo authority.
  for (const row of extractToolTraceRows(messages)) {
    if (row.status !== 'done' || !/(?:^|[_.-])tomny_(?:edit|write)$/.test(row.name)) continue;
    if (typeof row.output !== 'string') continue;
    const receipt = /^(Wrote|Edited) ([^\r\n]+) \(\d+ (?:bytes|match replaced)\) via MTUI\.$/.exec(row.output.trim());
    if (!receipt) continue;
    changes.push({ id: 'mtui:' + row.id, path: safePath(receipt[2]), kind: receipt[1] === 'Wrote' ? 'write' : 'edit', source: 'mtui' });
  }
  return changes.slice(-MAX_ROWS).reverse();
}
