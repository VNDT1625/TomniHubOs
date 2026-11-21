import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createOmniGatewayState } from '@process/omni-gateway/omniGatewayState';
import { omniMonitorPath, publishOmniSessionMonitor } from '@process/omni-gateway/omniSessionMonitor';
import { createOmniMonitorScreen } from '../../../scripts/omni-monitor';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});
describe('Omni local session monitor', () => {
  it('replaces refresh frames on the alternate screen and restores the terminal', () => {
    const writes: string[] = [];
    const screen = createOmniMonitorScreen((chunk) => writes.push(chunk), true);
    screen.open();
    screen.draw('first snapshot');
    screen.draw('updated snapshot');
    screen.close();
    expect(writes).toEqual([
            '\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h',
      '\x1b[H\x1b[2Jfirst snapshot\n',
      '\x1b[H\x1b[2Jupdated snapshot\n',
            '\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l',
    ]);
  });

  it('keeps single snapshots printable without terminal control sequences', () => {
    const writes: string[] = [];
    const screen = createOmniMonitorScreen((chunk) => writes.push(chunk), false);
    screen.open();
    screen.draw('snapshot');
    screen.close();
    expect(writes).toEqual(['snapshot\n']);
  });

  it('tracks concurrent tools per session and keeps only safe metadata', () => {
    let clock = 1_000;
    const state = createOmniGatewayState({ now: () => clock, newId: () => 'session-1', sessionTtlMs: 10_000 });
    const session = state.issueSession({ rootPath: '/project', allowDangerous: false });
    const doneA = state.beginTool(session.sessionId, 'tomny_read');
    clock += 10;
    const doneB = state.beginTool(session.sessionId, 'tomny_search');
    const live = state.monitorSnapshot()[0];
    expect(live?.running.map((tool) => tool.name)).toEqual(['tomny_read', 'tomny_search']);
    expect(live?.completedCalls).toBe(0);
    doneA?.();
    state.failTool(session.sessionId);
    doneB?.();
    expect(state.monitorSnapshot()[0]).toMatchObject({
      completedCalls: 2,
      failedCalls: 1,
      lastTool: 'tomny_search',
      running: [],
    });
    expect(state.beginTool('bad-session', 'tomny_read')).toBeUndefined();
  });

  it('preserves distinct sessions with the same ChatGPT client and chat title', () => {
    let n = 0;
    const state = createOmniGatewayState({ now: Date.now, newId: () => `chatgpt-${++n}`, sessionTtlMs: 30000 });
    const a = state.issueSession({
      rootPath: '/project',
      allowDangerous: false,
      clientName: 'ChatGPT',
      chatName: 'Agent Dashboard',
    });
    const b = state.issueSession({
      rootPath: '/project',
      allowDangerous: false,
      clientName: 'ChatGPT',
      chatName: 'Agent Dashboard',
    });
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(state.monitorSnapshot()).toEqual([
      expect.objectContaining({ sessionId: a.sessionId, clientName: 'ChatGPT', chatName: 'Agent Dashboard' }),
      expect.objectContaining({ sessionId: b.sessionId, clientName: 'ChatGPT', chatName: 'Agent Dashboard' }),
    ]);
  });

  it('publishes a private, bounded local snapshot for the terminal dashboard', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'omni-monitor-'));
    dirs.push(dir);
    const state = createOmniGatewayState({
      now: () => Date.now(),
      newId: () => 'session-visible',
      sessionTtlMs: 30_000,
    });
    const stop = publishOmniSessionMonitor(state, dir);
    state.issueSession({ rootPath: dir, allowDangerous: false });
    const done = state.beginTool('session-visible', 'tomny_search');
    await new Promise((resolve) => setTimeout(resolve, 200));
    const running = JSON.parse(await readFile(omniMonitorPath(dir), 'utf8'));
    expect(running.sessions[0].running[0].name).toBe('tomny_search');
    expect(running.sessions[0].sessionId).toBe('session-visible');
    expect(JSON.stringify(running)).not.toContain('Authorization');
    done?.();
    await new Promise((resolve) => setTimeout(resolve, 180));
    const ended = JSON.parse(await readFile(omniMonitorPath(dir), 'utf8'));
    expect(ended.sessions[0].running).toEqual([]);
    expect(ended.sessions[0].lastTool).toBe('tomny_search');
    await stop();
    await expect(readFile(omniMonitorPath(dir), 'utf8')).rejects.toThrow();
  });
});
