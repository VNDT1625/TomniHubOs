import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { HubActivityRegistry } from '@process/system/hubActivity/hubActivityRegistry';
import { LiveSessionRegistry } from '@process/system/liveSessions/liveSessionRegistry';
import {
  omniActiveMonitorPath,
  projectOmniActive,
  publishOmniActiveMonitor,
} from '@process/system/hubActivity/omniActiveMonitor';
import { renderOmniMonitor, renderOmniActivePanel } from '../../../scripts/omni-monitor';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Omni Shadow Active monitor', () => {
  it('shows Active tasks alongside the existing MCP monitor without changing the original panel', () => {
    const hub = new HubActivityRegistry({ now: () => 1000 });
    const live = new LiveSessionRegistry({ now: () => 1000 });
    hub.upsert('agent', 'chat-one', {
      title: 'Telegram › @ada › Mở Chrome',
      status: 'running',
      steps: [{ id: 'step-1', label: 'Đang chạy công cụ', state: 'running' }],
    });
    live.report('terminal', [{ id: 'term-1', title: 'Shell A', status: 'working', detail: 'Running' }]);
    const snapshot = projectOmniActive(hub.snapshot(), live.snapshot(), 1000);
    expect(snapshot.rows.map((row) => row.name)).toContain('@ada › Mở Chrome');
    expect(snapshot.rows.map((row) => row.name)).toContain('Shell A');
    expect(snapshot.rows[0]).toMatchObject({ source: 'Telegram', status: 'running' });
    expect(renderOmniActivePanel(snapshot, 1500)).toContain('HOME / ACTIVE');
    expect(renderOmniActivePanel(snapshot, 1500)).toContain('Đang chạy công cụ');
    expect(renderOmniMonitor(undefined, 1500, snapshot)).toContain('Gateway monitor unavailable');
    expect(renderOmniMonitor(undefined, 1500, snapshot)).toContain('Telegram');
    hub.dispose();
    live.dispose();
  });

  it('writes private bounded metadata to disk and removes the snapshot on shutdown', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-active-'));
    dirs.push(root);
    const hub = new HubActivityRegistry({ throttleMs: 10 });
    const live = new LiveSessionRegistry({ throttleMs: 10 });
    const stop = publishOmniActiveMonitor(hub, live, root);
    hub.upsert('agent', 'test', {
      title: 'Open Chrome',
      task: 'SECRET_REQUEST_NOT_FOR_MONITOR',
      workspace: '/secret/project',
      status: 'running',
      steps: [{ id: 'x', label: 'Processing', state: 'running' }],
    });
    await new Promise((resolve) => setTimeout(resolve, 330));
    const data = await readFile(omniActiveMonitorPath(root), 'utf8');
    expect(JSON.parse(data).rows[0]).toMatchObject({ name: 'Open Chrome', status: 'running' });
    expect(data).not.toContain('SECRET_REQUEST_NOT_FOR_MONITOR');
    expect(data).not.toContain('/secret/project');
    await stop();
    await expect(readFile(omniActiveMonitorPath(root), 'utf8')).rejects.toThrow();
    hub.dispose();
    live.dispose();
  });

  it('removes terminal escape sequences from untrusted display names', () => {
    const hub = new HubActivityRegistry();
    const live = new LiveSessionRegistry();
    hub.upsert('agent', 'malicious', { title: 'Hello\x1b[31mworld', status: 'running' });
    const active = projectOmniActive(hub.snapshot(), live.snapshot());
    const text = renderOmniActivePanel(active);
    expect(text).not.toContain('\x1b');
    hub.dispose();
    live.dispose();
  });
});
