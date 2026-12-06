import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { request } from 'node:http';
import { Script, runInNewContext } from 'node:vm';
import { startOmniMonitorWeb, type OmniWebHandle } from '../../../scripts/omni-monitor-web';

const createNode = (view = '') => {
  const handlers: Record<string, (event: unknown) => void> = {};
  return {
    children: [] as unknown[],
    textContent: '',
    title: '',
    className: '',
    dataset: { view },
    classList: { toggle: () => undefined },
    append(...nodes: unknown[]) {
      this.children.push(...nodes);
    },
    replaceChildren() {
      this.children = [];
    },
    addEventListener(event: string, handler: (event: unknown) => void) {
      handlers[event] = handler;
    },
    trigger(event: string, payload: unknown) {
      handlers[event]?.(payload);
    },
  };
};

const tempDirs: string[] = [];
const openServers: OmniWebHandle[] = [];
afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => server.close()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Omni local browser monitor', () => {
  it('uses the live Desktop gateway snapshot and does not fall back to stale files', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-monitor-desktop-'));
    tempDirs.push(root);
    await mkdir(path.join(root, '.omni-sidecar'));
    await writeFile(path.join(root, '.omni-sidecar', 'omni-gateway-activity.json'),
      JSON.stringify({ version: 1, sessions: [{ sessionId: 'stale' }] }));
    await writeFile(path.join(root, '.omni-sidecar', 'omni-traffic.json'),
      JSON.stringify({ version: 1, rows: [{ id: 'traffic' }] }));
    let gateway: unknown = { version: 1, sessions: [{ sessionId: 'live' }] };
    const app = await startOmniMonitorWeb({
      rootPath: root, openBrowser: false, log: () => undefined,
      getGatewaySnapshot: () => gateway,
    });
    openServers.push(app);
    const read = async () => (await fetch(app.url + '/api/state')).json();
    expect(await read()).toMatchObject({
      gateway: { sessions: [{ sessionId: 'live' }] }, traffic: { rows: [{ id: 'traffic' }] },
    });
    gateway = null;
    expect(await read()).toMatchObject({ gateway: null });
  });
  it('serves clickable UI and current session snapshots without exposing other paths', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-monitor-web-'));
    tempDirs.push(root);
    await mkdir(path.join(root, '.omni-sidecar'));
    await writeFile(
      path.join(root, '.omni-sidecar', 'omni-gateway-activity.json'),
      JSON.stringify({
        version: 1,
        pid: 777,
        updatedAt: Date.now(),
        sessions: [
          {
            sessionId: 'id-a',
            chatName: 'Sample Agent',
            lastSeenAt: Date.now(),
            running: [],
            history: [
              {
                id: 1,
                name: 'ide_read_file',
                status: 'done',
                startedAt: Date.now(),
                input: { preview: '{"filePath":"README.md"}', truncated: false },
                output: { preview: 'Hello', truncated: false },
              },
            ],
            completedCalls: 1,
            failedCalls: 0,
          },
        ],
      }),
      'utf8'
    );
    const messages: string[] = [];
    const app = await startOmniMonitorWeb({
      rootPath: root,
      openBrowser: false,
      log: (message) => messages.push(message),
    });
    openServers.push(app);
    expect(app.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/monitor\/[a-f0-9]{48}$/u);
    expect(messages.join('\n')).toContain('Mở dashboard');

    const html = await fetch(app.url);
    expect(html.status).toBe(200);
    expect(html.headers.get('cache-control')).toContain('no-store');
    expect(html.headers.get('content-security-policy')).toContain('frame-ancestors');
    const ui = await html.text();
    expect(ui).toContain('Phiên & Tool');
    expect(ui).toContain('Lịch sử tool');
    expect(ui).toContain('setInterval(load,1500)');
    expect(ui).toContain('textContent');
    const script = ui.match(/<script>([\s\S]*?)<\/script>/u)?.[1];
    expect(script).toBeTruthy();
    const compiled = new Script(script!, { filename: 'omni-client.js' });
    expect(compiled).toBeInstanceOf(Script);

    const api = await fetch(app.url + '/api/state');
    expect(api.status).toBe(200);
    const data = (await api.json()) as { gateway: { sessions: Array<{ history: Array<{ name: string }> }> } };
    expect(data.gateway.sessions[0]?.history[0]?.name).toBe('ide_read_file');

    const forbidden = await fetch(new URL('/monitor/incorrect/api/state', app.url));
    expect(forbidden.status).toBe(404);
    // Bun fetch controls the Host header; use node:http for an actual hostile Host probe.
    const wrongHostStatus = await new Promise<number>((resolve, reject) => {
      const target = new URL(app.url);
      const req = request(
        {
          hostname: target.hostname,
          port: Number(target.port),
          path: target.pathname,
          headers: { Host: 'attacker.local' },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(wrongHostStatus).toBe(403);
    const wrongOrigin = await fetch(app.url + '/api/state', { headers: { Origin: 'https://malicious.example' } });
    expect(wrongOrigin.status).toBe(403);
  });

  it('executes dashboard startup and renders real Gateway data instead of remaining at connecting', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-monitor-script-'));
    tempDirs.push(root);
    const app = await startOmniMonitorWeb({ rootPath: root, openBrowser: false, log: () => undefined });
    openServers.push(app);
    const html = await (await fetch(app.url)).text();
    const code = html.match(/<script>([\s\S]*?)<\/script>/u)?.[1];
    expect(code).toBeTruthy();

    const keys = [
      'health',
      'left',
      'middle',
      'detail',
      'leftTitle',
      'leftCount',
      'middleTitle',
      'middleCount',
      'rightTitle',
      'rightStatus',
      'countSessions',
      'countRunning',
      'countErrors',
      'countSuspect',
      'search',
      'compatNotice',
    ];
    const elements = Object.fromEntries(keys.map((key) => [key, createNode()])) as Record<
      string,
      ReturnType<typeof createNode>
    >;
    const tabs = ['sessions', 'traffic', 'desktop'].map(createNode);
    const response = {
      gateway: {
        version: 1,
        pid: 777,
        updatedAt: Date.now(),
        sessions: [
          {
            sessionId: 'test-1',
            chatName: 'Chat đang chạy',
            clientName: 'ChatGPT',
            lastSeenAt: Date.now(),
            completedCalls: 1,
            failedCalls: 0,
            running: [],
            history: [
              {
                id: 9,
                name: 'ide_read_file',
                startedAt: Date.now() - 100,
                endedAt: Date.now(),
                status: 'done',
                input: { preview: '{"filePath":"README.md"}' },
                output: { preview: 'Đã đọc file' },
              },
            ],
          },
        ],
      },
      traffic: null,
      active: null,
    };
    const browserGlobals = {
      document: {
        getElementById: (id: string) => elements[id],
        querySelectorAll: () => tabs,
        createElement: () => createNode(),
      },
      location: { pathname: '/monitor/mock' },
      navigator: { clipboard: { writeText: async () => undefined } },
      fetch: async () => ({ ok: true, json: async () => response }),
      setInterval: () => undefined,
      AbortSignal,
      Date,
      Number,
      Math,
      String,
      JSON,
      Map,
      Set,
    };
    runInNewContext(code!, browserGlobals);
    await vi.waitFor(() => expect(elements.health.textContent).toBe('Gateway đang cập nhật'));
    expect(elements.countSessions.textContent).toBe(1);
    expect(elements.left.children.length).toBe(1);
    expect(elements.middle.children.length).toBe(1);
    expect(elements.rightTitle.textContent).toBe('ide_read_file');
    expect(elements.detail.children.length).toBeGreaterThan(2);
    expect((elements.compatNotice as typeof elements.compatNotice & { hidden: boolean }).hidden).toBe(true);

    // Old Rescue continues to publish session counters and lastTool but no history[].
    // The dashboard must not report a misleading "0 lượt tool".
    const oldSession = response.gateway.sessions[0] as (typeof response.gateway.sessions)[0] & {
      history?: unknown;
      lastTool?: string;
      lastToolAt?: number;
      running: unknown[];
    };
    delete oldSession.history;
    oldSession.completedCalls = 42;
    oldSession.lastTool = 'ide_command';
    oldSession.lastToolAt = Date.now();
    oldSession.running = [{ id: 3, name: 'ide_read_file', startedAt: Date.now() }];
    runInNewContext('render()', browserGlobals);
    expect(elements.health.textContent).toContain('Gateway cũ');
    expect((elements.compatNotice as typeof elements.compatNotice & { hidden: boolean }).hidden).toBe(false);
    expect(elements.compatNotice.textContent).toContain('42 lượt');
    expect(elements.left.children.length).toBe(1);
    expect(elements.middle.children.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(elements.left.children)).toContain('42 lượt đã gọi');
    expect(JSON.stringify(elements.middle.children)).toContain('ide_command');
    expect(JSON.stringify(elements.middle.children)).toContain('ide_read_file');
  });

  it('shows empty states when Rescue/Desktop is not running', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-monitor-empty-'));
    tempDirs.push(root);
    const app = await startOmniMonitorWeb({ rootPath: root, openBrowser: false, log: () => undefined });
    openServers.push(app);
    const data = (await (await fetch(app.url + '/api/state')).json()) as {
      gateway: unknown;
      active: unknown;
      traffic: unknown;
    };
    expect(data).toEqual({ gateway: null, active: null, traffic: null });
  });
});
