import { describe, expect, it } from 'vitest';
import { createOmniGatewayState } from '@process/omni-gateway/omniGatewayState';
import { previewOmniToolInput, previewOmniToolOutput } from '@process/omni-gateway/omniToolPreview';
import {
  renderOmniSessionsPanel, renderOmniToolHistoryPanel, renderOmniToolDetailPanel,
  type Snapshot,
} from '../../../scripts/omni-monitor';

describe('Omni session history and redacted tool I/O', () => {
  it('keeps completed and failed calls by session, not only currently running tools', () => {
    let time = 10000;
    const state = createOmniGatewayState({ now: () => time, newId: () => 'session-a', sessionTtlMs: 60_000 });
    const session = state.issueSession({ rootPath: '/repo', allowDangerous: false, clientName: 'ChatGPT', chatName: 'Test chat' });
    const finishRead = state.beginTool(session.sessionId, 'ide_read_file',
      previewOmniToolInput({ sessionId: session.sessionId, filePath: '/repo/a.ts', from: 1, to: 20 }));
    time += 700;
    expect(state.monitorSnapshot()[0]?.history).toMatchObject([
      { name: 'ide_read_file', status: 'running', input: { preview: expect.stringContaining('/repo/a.ts') } },
    ]);
    finishRead?.(false, previewOmniToolOutput({ content: [{ type: 'text', text: '1: const answer = 42;' }] }));
    const finishSearch = state.beginTool(session.sessionId, 'ide_search',
      previewOmniToolInput({ query: 'answer', sessionId: session.sessionId }));
    time += 100;
    state.failTool(session.sessionId);
    finishSearch?.(true, previewOmniToolOutput({
      isError: true, content: [{ type: 'text', text: 'NOT_FOUND' }],
    }));
    const snapshot = state.monitorSnapshot()[0];
    expect(snapshot?.running).toEqual([]);
    expect(snapshot?.completedCalls).toBe(2);
    expect(snapshot?.failedCalls).toBe(1);
    expect(snapshot?.history.map((record) => [record.name, record.status])).toEqual([
      ['ide_search', 'failed'], ['ide_read_file', 'done'],
    ]);
    expect(snapshot?.history[1]?.output?.preview).toContain('const answer = 42');
    expect(snapshot?.history[1]?.endedAt).toBe(10700);
  });

  it('never stores supplied secrets or long raw input/output', () => {
    const input = previewOmniToolInput({
      sessionId: 'secret-session', filePath: 'a.ts',
      apiKey: 'SECRET_SHOULD_NOT_BE_STORED',
      password: 'very-secret', query: 'foo', nested: { secret: 'hidden' },
    });
    expect(input.preview).toContain('a.ts');
    expect(input.preview).toContain('foo');
    expect(JSON.stringify(input)).not.toContain('SECRET_SHOULD_NOT_BE_STORED');
    expect(JSON.stringify(input)).not.toContain('secret-session');
    expect(input.omitted).toContain('apiKey');

    const output = previewOmniToolOutput({ content: [
      { type: 'text', text: 'PAYMENTS_API_KEY="not-for-logs"\nline 2\n' + 'X'.repeat(5000) },
      { type: 'image', data: 'SECRET_IMAGE_DATA' },
    ] });
    expect(output.preview).not.toContain('not-for-logs');
    expect(output.preview).not.toContain('SECRET_IMAGE_DATA');
    expect(output.truncated).toBe(true);
    expect(output.preview).toContain('line 2');
  });

  it('renders clickable session rows, chronological history and selected call detail', () => {
    const state = createOmniGatewayState({ now: () => 1000, newId: () => 'session-1', sessionTtlMs: 60_000 });
    const session = state.issueSession({ rootPath: '/repo', allowDangerous: false, chatName: 'Agent operations' });
    const done = state.beginTool(session.sessionId, 'ide_read_file',
      previewOmniToolInput({ filePath: '/repo/README.md', from: 1, to: 3 }));
    done?.(false, previewOmniToolOutput({ content: [{ type: 'text', text: 'Hello world' }] }));
    const snapshot: Snapshot = { version: 1, pid: 88, updatedAt: 1000, sessions: state.monitorSnapshot() };
    const calls = snapshot.sessions[0]!.history!;
    expect(renderOmniSessionsPanel(snapshot, session.sessionId, 1000)).toContain('S01');
    expect(renderOmniToolHistoryPanel(snapshot, session.sessionId, calls[0]!.id, 1000)).toContain('T01');
    expect(renderOmniToolHistoryPanel(snapshot, session.sessionId, calls[0]!.id, 1000)).toContain('Hello world');
    const detail = renderOmniToolDetailPanel(snapshot, session.sessionId, calls[0]!.id);
    expect(detail).toContain('/repo/README.md');
    expect(detail).toContain('Hello world');
    expect(detail).toContain('INPUT');
    expect(detail).toContain('OUTPUT');
  });

  it('bounds per-session history and keeps the newest tool calls', () => {
    const state = createOmniGatewayState({ now: () => 1000, newId: () => 'session-x', sessionTtlMs: 60000 });
    const { sessionId } = state.issueSession({ rootPath: '/repo', allowDangerous: false });
    for (let index = 0; index < 120; index += 1) state.beginTool(sessionId, 'ide_search')?.();
    const session = state.monitorSnapshot()[0];
    expect(session?.history).toHaveLength(80);
    expect(session?.history[0]?.id).toBe(120);
    expect(session?.history[79]?.id).toBe(41);
    expect(session?.completedCalls).toBe(120);
  });
});
