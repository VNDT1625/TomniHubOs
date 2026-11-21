#!/usr/bin/env bun
/**
 * Local, read-only terminal dashboard for Omni MCP Gateway sessions.
 * bun run omni:monitor [--once] [--root path]
  * Shows bounded, redacted MCP tool I/O previews in the local terminal only.
 */
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { resolve } from 'node:path';

type RunningTool = { id: number; name: string; startedAt: number };
type ToolPreview = { preview: string; truncated: boolean; omitted?: string[] };
export type HistoryCall = {
  id: number; name: string; startedAt: number; endedAt?: number;
  status: 'running' | 'done' | 'failed'; input: ToolPreview; output?: ToolPreview;
};
type Session = {
  sessionId: string;
  clientName?: string;
  chatName?: string;
  rootPath: string;
  issuedAt: number;
  lastSeenAt: number;
    running: RunningTool[];
  history?: HistoryCall[];
  completedCalls: number;
  failedCalls: number;
  lastTool?: string;
  lastToolAt?: number;
};
export type Snapshot = { version: number; pid: number; updatedAt: number; sessions: Session[] };

const safeLine = (value: string): string => value
  .replace(/[\x00-\x1f\x7f-\x9f]/gu, ' ').replace(/\s+/gu, ' ').trim();
const sessionRows = (snapshot?: Snapshot): Session[] =>
  [...(snapshot?.sessions ?? [])].sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, 16);

export const renderOmniSessionsPanel = (snapshot?: Snapshot, selectedSessionId?: string, now = Date.now()): string => {
  const out = ['  MCP SESSIONS  /  Select a row (click or j/k), Enter to open tool history',
    '  ' + '─'.repeat(120),
    '    #   CHAT / CLIENT                     SESSION ID                       RECENT   STATE     LAST'];
  if (!snapshot) return [...out, '  Gateway offline — start bun run omni:rescue.'].join('\n');
  const items = sessionRows(snapshot);
  items.forEach((session, index) => {
    const state = session.running.length ? 'RUNNING' : now - session.lastSeenAt > 300000 ? 'AWAY' : 'IDLE';
    out.push(`  S${String(index + 1).padStart(2, '0')} ${width(safeLine(session.chatName || session.clientName || 'Untitled'), 32)} ${width(session.sessionId, 32)} ${String(session.history?.length ?? session.completedCalls).padStart(5)}    ${width(state, 9)} ${age(Math.max(0, now - session.lastSeenAt))}${session.sessionId === selectedSessionId ? ' ◀' : ''}`);
  });
  if (!items.length) out.push('  No sessions yet. Create one using omni_bootstrap_session.');
  out.push('  Tool history is per live MCP session; restarts currently reset the snapshot.');
  return out.join('\n');
};

export const renderOmniToolHistoryPanel = (snapshot?: Snapshot, sessionId?: string, selectedCallId?: number, now = Date.now()): string => {
  const session = snapshot?.sessions.find((item) => item.sessionId === sessionId);
  const out = [`  TOOL HISTORY  /  ${safeLine(session?.chatName ?? session?.clientName ?? 'Unknown session')}`,
    `  SESSION ${sessionId ?? '(none)'}  |  b: back  ·  Enter: detail  ·  j/k: select`,
    '  ' + '─'.repeat(120),
    '  #   TOOL                                      STATUS       DURATION      STARTED'];
  if (!session) return [...out, '  Session no longer available. Press b to go back.'].join('\n');
  const history = (session.history ?? []).slice(0, 25);
  history.forEach((call, index) => {
    const elapsed = (call.endedAt ?? now) - call.startedAt;
    const status = call.status === 'running' && elapsed > 60000 ? 'SUSPECT' : call.status.toUpperCase();
    out.push(`  T${String(index + 1).padStart(2, '0')} ${width(safeLine(call.name), 41)} ${width(status, 12)} ${width(age(Math.max(0, elapsed)), 13)} ${new Date(call.startedAt).toLocaleTimeString()}${call.id === selectedCallId ? ' ◀' : ''}`);
  });
  if (!history.length) out.push('  No tool calls for this session.');
  const selected = history.find((call) => call.id === selectedCallId) ?? history[0];
  if (selected) {
    out.push('  ' + '─'.repeat(120));
    out.push(`  PREVIEW  ${selected.name}  #${selected.id}`);
    out.push(`  INPUT  ${safeLine(selected.input.preview).slice(0, 170)}`);
    out.push(`  OUTPUT ${selected.output ? safeLine(selected.output.preview).slice(0, 170) : '[waiting]'}`);
  }
  return out.join('\n');
};

export const renderOmniToolDetailPanel = (snapshot?: Snapshot, sessionId?: string, callId?: number): string => {
  const session = snapshot?.sessions.find((item) => item.sessionId === sessionId);
  const call = session?.history?.find((item) => item.id === callId);
  if (!call) return '  Tool call unavailable. Press b to return.';
  const show = (title: string, preview?: ToolPreview): string[] => {
    const lines = preview?.preview.split('\n') ?? ['[pending]'];
    return [
      `  ${title} ${'─'.repeat(45)}`,
      ...lines.flatMap((line) => line.match(/.{1,115}/gu)?.map((segment) => '    ' + segment) ?? ['    ']),
      ...(preview?.omitted?.length ? ['    Omitted sensitive/unsupported fields: ' + preview.omitted.join(', ')] : []),
      ...(preview?.truncated ? ['    [truncated — bounded local preview]'] : []),
    ];
  };
  return [
    `  TOOL CALL DETAIL  /  ${safeLine(call.name)}  #${call.id}`,
    `  SESSION ${sessionId}   STATUS ${call.status.toUpperCase()}   b: back to history`,
    `  STARTED ${new Date(call.startedAt).toLocaleString()}   ENDED ${call.endedAt ? new Date(call.endedAt).toLocaleString() : 'waiting'}`,
    ...show('INPUT', call.input),
    ...show('OUTPUT', call.output),
    '  Local redacted, bounded preview — not full raw tool payloads.',
  ].join('\n');
};
export type TrafficEntry = {
  id: string; requestId: string; source: string; operation: string;
  status: 'running' | 'waiting' | 'done' | 'failed';
  startedAt: number; updatedAt: number;
  input: Record<string, string | number | boolean | null>;
  output: Record<string, string | number | boolean | null>;
};
export type TrafficSnapshot = { version: 1; pid: number; updatedAt: number; rows: TrafficEntry[] };

export const renderOmniTrafficPanel = (
  snapshot: TrafficSnapshot | undefined, now = Date.now(), selectedId?: string
): string => {
  const lines = ['', '  INBOUND / OUTBOUND TRAFFIC  —  TELEGRAM ↔ DESKTOP ↔ AGENT', '  ' + '─'.repeat(115)];
  if (!snapshot) {
    lines.push('  No traffic snapshot yet. Start Desktop with bun run omni:shadow.');
    return lines.join('\n');
  }
    lines.push(`  Events ${snapshot.rows.length}    PID ${snapshot.pid}    Click a row to inspect input/output (j/k also work)`);
  if (now - snapshot.updatedAt > 60_000) lines.push('  [STALE SNAPSHOT] Desktop has not published traffic recently. Check that Desktop is alive.');
  lines.push('  ' + '─'.repeat(115));
  lines.push('  #  REQUEST        SOURCE                OPERATION                           STATUS      AGE');
  const visible = snapshot.rows.slice(0, 12);
  visible.forEach((item, index) => {
    const elapsed = now - (item.status === 'running' || item.status === 'waiting' ? item.startedAt : item.updatedAt);
    const status = item.status === 'running' && elapsed >= 60_000 ? 'SUSPECT' : item.status.toUpperCase();
    lines.push(`  ${String(index + 1).padStart(2, '0')} ${width(item.requestId, 14)} ${width(item.source, 21)} ${width(item.operation, 35)} ${width(status, 11)} ${age(Math.max(0, elapsed))}${item.id === selectedId ? ' ◀' : ''}`);
  });
  if (!visible.length) lines.push('  Waiting for a Telegram request.');
  const selected = visible.find((row) => row.id === selectedId) ?? visible[0];
  if (selected) {
    const safeJson = (value: unknown): string => JSON.stringify(value).slice(0, 900);
    lines.push('  ' + '─'.repeat(115));
    lines.push(`  DETAIL  ${selected.operation}    request: ${selected.requestId}    id: ${selected.id}`);
    lines.push(`  INPUT  ${safeJson(selected.input)}`);
    lines.push(`  OUTPUT ${safeJson(selected.output)}`);
    lines.push(`  STATUS ${selected.status.toUpperCase()}  started ${new Date(selected.startedAt).toLocaleString()}`);
  }
  lines.push('  Only allowlisted diagnostic metadata; credentials, text content and audio are never recorded.');
  return lines.join('\n');
};

export type ActiveMonitorSnapshot = {
  version: 1;
  pid: number;
  updatedAt: number;
  rows: Array<{ source: string; name: string; status: string; step?: string; updatedAt: number }>;
};
const safeTerminal = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? value
        .replace(/\p{Cc}/gu, ' ')
        .replace(/\s+/gu, ' ')
        .slice(0, max)
    : '';
/** Second table uses the desktop's existing Active registries (read-only). */
export const renderOmniActivePanel = (active: ActiveMonitorSnapshot | undefined, now = Date.now()): string => {
  const lines = ['', '  HOME / ACTIVE  —  DESKTOP BACKGROUND TASKS', '  ' + '─'.repeat(115)];
  if (!active) {
    lines.push('  Active unavailable — start Tomny desktop or bun run omni:shadow.');
    return lines.join('\n');
  }
  const freshness = Math.max(0, now - active.updatedAt);
  lines.push(
    `  Desktop PID ${active.pid}   Items ${active.rows.length}   Updated ${age(freshness)} ago${freshness > 15000 ? ' [STALE]' : ''}`
  );
  lines.push('  ' + '─'.repeat(115));
  lines.push(
    `  ${width('SOURCE', 18)} ${width('CHAT / SESSION', 36)} ${width('STATUS', 13)} ${width('CURRENT STEP', 36)} AGE`
  );
  for (const item of active.rows.slice(0, 24)) {
    lines.push(
      `  ${width(safeTerminal(item.source, 18), 18)} ${width(safeTerminal(item.name, 36), 36)} ${width(safeTerminal(item.status, 13), 13)} ${width(safeTerminal(item.step, 36), 36)} ${age(Math.max(0, now - item.updatedAt))}`
    );
  }
  if (!active.rows.length) lines.push('  No active desktop sessions reported.');
  lines.push('  Read-only metadata from the same Activity / Live Sessions registries as Home.');
  return lines.join('\n');
};

const args = process.argv.slice(2);
const rootFlag = args.indexOf('--root');
const repoRoot =
  rootFlag >= 0 && args[rootFlag + 1]
    ? resolve(args[rootFlag + 1]!)
    : resolve(process.env.OMNI_REPO_PATH || process.cwd());
const file = path.join(repoRoot, '.omni-sidecar', 'omni-gateway-activity.json');
const activeFile = path.join(repoRoot, '.omni-sidecar', 'omni-active-activity.json');
const trafficFile = path.join(repoRoot, '.omni-sidecar', 'omni-traffic.json');
let selectedTrafficId: string | undefined;
let lastTraffic: TrafficSnapshot | undefined;
let displayedLines: string[] = [];
let monitorView: 'sessions' | 'history' | 'detail' | 'traffic' | 'all' = 'sessions';
let selectedSessionId: string | undefined;
let selectedCallId: number | undefined;
let lastSnapshot: Snapshot | undefined;
const once = args.includes('--once');
const watchInterval = Math.max(
  250,
  Math.min(5000, Number(args.find((s) => s.startsWith('--interval='))?.split('=')[1] ?? '1000') || 1000)
);
const tty = Boolean(process.stdout.isTTY);
const ansi = tty && !process.env.NO_COLOR;
const color = (s: string, code: number) => (ansi ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s: string) => color(s, 90);
const green = (s: string) => color(s, 32);
const yellow = (s: string) => color(s, 33);
const cyan = (s: string) => color(s, 36);
/**
 * Interactive refreshes use the terminal's alternate screen buffer so older
 * frames never accumulate in scrollback. --once stays normal printable output.
 */
export const createOmniMonitorScreen = (write: (chunk: string) => void, interactive: boolean) => {
  let active = false;
  return {
    open: (): void => {
      if (!interactive || active) return;
            write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h');
      active = true;
    },
    draw: (content: string): void => {
      write(`${active ? '\x1b[H\x1b[2J' : ''}${content}\n`);
    },
    close: (): void => {
      if (!active) return;
            write('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
      active = false;
    },
  };
};

const screen = createOmniMonitorScreen((chunk) => process.stdout.write(chunk), tty && !once);
const width = (s: string, max: number): string => (s.length > max ? s.slice(0, max - 1) + '…' : s.padEnd(max));
const age = (ms: number): string =>
  ms < 1000
    ? `${ms}ms`
    : ms < 60000
      ? `${Math.floor(ms / 1000)}s`
      : ms < 3600000
        ? `${Math.floor(ms / 60000)}m`
        : `${Math.floor(ms / 3600000)}h`;

export const renderOmniMonitor = (
  snapshot: Snapshot | undefined,
  now = Date.now(),
    active?: ActiveMonitorSnapshot,
  traffic?: TrafficSnapshot,
  selectedId?: string
): string => {
  const rows: string[] = [];
  rows.push('  TOMNY  /  OMNI MCP SESSION MONITOR');
  rows.push('  ' + '═'.repeat(145));
  if (!snapshot) {
    rows.push('  Gateway monitor unavailable — start/restart bun run omni:rescue');
    rows.push('  Expected local snapshot: ' + file);
        rows.push(renderOmniActivePanel(active, now));
    rows.push(renderOmniTrafficPanel(traffic, now, selectedId));
    return rows.join('\n');
  }
  const running = snapshot.sessions.reduce((sum, session) => sum + session.running.length, 0);
  const freshness = now - snapshot.updatedAt;
  rows.push(
    `  Gateway PID ${snapshot.pid}   Sessions ${snapshot.sessions.length}   Active tools ${running}   Updated ${age(Math.max(0, freshness))} ago${freshness > 15000 ? ' [STALE]' : ''}`
  );
  rows.push('  ' + '─'.repeat(145));
  rows.push(
    `  ${width('CHAT NAME', 25)} ${width('CLIENT', 12)} ${width('SESSION ID', 33)} ${width('STATE', 8)} ${width('RUNNING / LAST TOOL', 35)} ${width('AGE', 6)} DONE ERR`
  );
  rows.push('  ' + '─'.repeat(145));
  for (const session of [...snapshot.sessions].sort(
    (a, b) => b.running.length - a.running.length || b.lastSeenAt - a.lastSeenAt
  )) {
    const active = session.running.length > 0;
    const state = active ? 'RUNNING' : now - session.lastSeenAt > 300000 ? 'AWAY' : 'IDLE';
    const tool = active ? session.running.map((t) => t.name).join(', ') : (session.lastTool ?? '(none)');
    const elapsed = active
      ? now - Math.min(...session.running.map((item) => item.startedAt))
      : now - session.lastSeenAt;
    rows.push(
      `  ${width(session.chatName || 'Untitled Chat', 25)} ${width(session.clientName || 'Unknown', 12)} ${width(session.sessionId, 33)} ${width(state, 8)} ${width(tool, 35)} ${width(age(Math.max(0, elapsed)), 6)} ${String(session.completedCalls).padStart(4)} ${String(session.failedCalls).padStart(3)}`
    );
  }
  if (!snapshot.sessions.length) rows.push('  No sessions have bootstrapped yet.');
  rows.push('  ' + '─'.repeat(145));
  rows.push('  RUNNING = executing tool(s)   IDLE = waiting for Agent   AWAY = inactive over 5 min');
        rows.push('  MCP history is locally redacted; Telegram traffic exposes allowlisted metadata.');
    rows.push('  Ctrl+C to exit. Use --once for a single non-interactive snapshot.');
  rows.push(renderOmniSessionsPanel(snapshot, undefined, now));
    if (sessionRows(snapshot)[0]) rows.push(renderOmniToolHistoryPanel(snapshot, sessionRows(snapshot)[0]!.sessionId, undefined, now));
    rows.push(renderOmniActivePanel(active, now));
  rows.push(renderOmniTrafficPanel(traffic, now, selectedId));
  return rows.join('\n');
};

const refresh = async (): Promise<void> => {
  let snapshot: Snapshot | undefined;
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as Snapshot;
    if (data.version === 1 && Array.isArray(data.sessions)) snapshot = data;
  } catch {
    // A Gateway that has not started will not have a live snapshot yet.
  }
  let active: ActiveMonitorSnapshot | undefined;
  try {
    const data = JSON.parse(await readFile(activeFile, 'utf8')) as ActiveMonitorSnapshot;
    if (data.version === 1 && Array.isArray(data.rows)) active = data;
  } catch {
    // The desktop app may not have started yet; keep MCP monitor available.
  }
    let traffic: TrafficSnapshot | undefined;
  try {
    const data = JSON.parse(await readFile(trafficFile, 'utf8')) as TrafficSnapshot;
    if (data.version === 1 && Array.isArray(data.rows)) traffic = data;
  } catch {
    // Desktop may not be recording traffic yet.
  }
    lastTraffic = traffic;
  lastSnapshot = snapshot;
  const now = Date.now();
  if (snapshot && !snapshot.sessions.some((item) => item.sessionId === selectedSessionId)) {
    selectedSessionId = sessionRows(snapshot)[0]?.sessionId;
    selectedCallId = undefined;
    if (monitorView === 'detail' || monitorView === 'history') monitorView = 'sessions';
  }
  const selectedSession = snapshot?.sessions.find((item) => item.sessionId === selectedSessionId);
  if (selectedSession && !selectedSession.history?.some((call) => call.id === selectedCallId)) {
    selectedCallId = selectedSession.history?.[0]?.id;
  }
  const content = !tty || once || monitorView === 'all'
    ? renderOmniMonitor(snapshot, now, active, traffic, selectedTrafficId)
    : monitorView === 'traffic'
      ? ['  TOMNY / OMNI TRAFFIC VIEW  —  s: sessions · m: all · q: quit',
        renderOmniTrafficPanel(traffic, now, selectedTrafficId)].join('\n')
      : monitorView === 'history'
        ? [renderOmniToolHistoryPanel(snapshot, selectedSessionId, selectedCallId, now),
          '\n  s: sessions  ·  t: traffic  ·  m: all'].join('\n')
        : monitorView === 'detail'
          ? [renderOmniToolDetailPanel(snapshot, selectedSessionId, selectedCallId),
            '\n  b: tool history  ·  s: sessions  ·  t: traffic'].join('\n')
          : [renderOmniSessionsPanel(snapshot, selectedSessionId, now),
            '\n  Enter/click a session to inspect its tool history · t: traffic · m: all · q: quit'].join('\n');
  displayedLines = content.split('\n');
  const colored = content
    .split('\n')
    .map((row, i) => {
      if (i === 0) return cyan(row);
      if (row.includes('RUNNING') && row.includes('  RUNNING')) return green(row);
      if (row.includes('[STALE]') || row.includes('unavailable')) return yellow(row);
      return i < 4 ? dim(row) : row;
    })
    .join('\n');
  screen.draw(colored);
};

const launched = process.argv[1]?.replace(/\\/g, '/')?.endsWith('/omni-monitor.ts');
if (launched && !once && !args.includes('--terminal')) {
  // Default: clickable local browser UI. The previous TUI remains via --terminal.
  void import('./omni-monitor-web').then(({ startOmniMonitorWeb }) =>
    startOmniMonitorWeb({ rootPath: repoRoot })
  ).catch((error: unknown) => {
    console.error('[Omni Monitor] Cannot start local dashboard:', error);
    process.exitCode = 1;
  });
} else if (launched) {
  // Redirected/non-TTY output cannot redraw in place; emit one snapshot only.
  const interactive = tty && !once;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = (): void => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
        screen.close();
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') process.stdin.setRawMode(false);
  };

    if (interactive) {
    screen.open();
    // Mouse selection uses standard SGR reporting, with keyboard fallback.
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', (data: Buffer) => {
        const input = data.toString('utf8');
                if (input === '\u0003' || input === 'q') { cleanup(); process.exit(0); }
                if (input === 'm') monitorView = 'all';
        if (input === 't') monitorView = 'traffic';
        if (input === 's') monitorView = 'sessions';
        if (input === 'b' || input === '\x1b') {
          monitorView = monitorView === 'detail' ? 'history' : 'sessions';
        }
        const mouse = /\x1b\[<0;\d+;(\d+)M/u.exec(input);
        const clicked = mouse ? displayedLines[Number(mouse[1]) - 1] || '' : '';
        const sessionRow = /^  S(\d{2})\s/u.exec(clicked);
        const toolRow = /^  T(\d{2})\s/u.exec(clicked);
        const trafficRow = /^  (\d{2}) /u.exec(clicked);
        if (sessionRow) {
          selectedSessionId = sessionRows(lastSnapshot)[Number(sessionRow[1]) - 1]?.sessionId;
          selectedCallId = lastSnapshot?.sessions.find((item) => item.sessionId === selectedSessionId)?.history?.[0]?.id;
          monitorView = 'history';
        } else if (toolRow) {
          selectedCallId = lastSnapshot?.sessions.find((item) => item.sessionId === selectedSessionId)
            ?.history?.[Number(toolRow[1]) - 1]?.id;
          monitorView = 'detail';
        } else if (trafficRow && monitorView === 'traffic') {
          selectedTrafficId = lastTraffic?.rows[Number(trafficRow[1]) - 1]?.id;
        } else if (input === '\r' || input === '\n') {
          if (monitorView === 'sessions' && selectedSessionId) monitorView = 'history';
          else if (monitorView === 'history' && selectedCallId !== undefined) monitorView = 'detail';
        } else if (input === 'j' || input === 'k') {
          const step = input === 'j' ? 1 : -1;
          if (monitorView === 'traffic') {
            const rows = lastTraffic?.rows.slice(0, 12) ?? [];
            const index = Math.max(0, rows.findIndex((entry) => entry.id === selectedTrafficId));
            selectedTrafficId = rows[Math.min(rows.length - 1, Math.max(0, index + step))]?.id;
          } else if (monitorView === 'sessions') {
            const rows = sessionRows(lastSnapshot);
            const index = Math.max(0, rows.findIndex((entry) => entry.sessionId === selectedSessionId));
            selectedSessionId = rows[Math.min(rows.length - 1, Math.max(0, index + step))]?.sessionId;
            selectedCallId = lastSnapshot?.sessions.find((item) => item.sessionId === selectedSessionId)?.history?.[0]?.id;
          } else if (monitorView === 'history') {
            const rows = lastSnapshot?.sessions.find((item) => item.sessionId === selectedSessionId)?.history?.slice(0, 25) ?? [];
            const index = Math.max(0, rows.findIndex((entry) => entry.id === selectedCallId));
            selectedCallId = rows[Math.min(rows.length - 1, Math.max(0, index + step))]?.id;
          }
        }
        void refresh();
      });
    }
    const stop = (): void => {
      cleanup();
      process.exit(0);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.once('exit', cleanup);
  }

  const tick = async (): Promise<void> => {
    await refresh();
    if (!stopped && interactive) timer = setTimeout(() => void tick(), watchInterval);
  };
  void tick().catch((error: unknown) => {
    cleanup();
    console.error('Omni monitor refresh failed:', error);
    process.exitCode = 1;
  });
}
