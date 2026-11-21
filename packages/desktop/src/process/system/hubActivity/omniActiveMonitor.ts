/**
 * Local read-only Active panel for Omni Monitor. Uses the same main-owned
 * registries as Home/Active; no second task runner and no tool payloads.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { HubActivityRegistry } from './hubActivityRegistry';
import type { LiveSessionRegistry } from '@process/system/liveSessions/liveSessionRegistry';

export type OmniActiveRow = {
  source: string;
  name: string;
  status: string;
  step?: string;
  updatedAt: number;
};
export type OmniActiveSnapshot = { version: 1; pid: number; updatedAt: number; rows: OmniActiveRow[] };

export const omniActiveMonitorPath = (rootPath: string): string =>
  path.join(rootPath, '.omni-sidecar', 'omni-active-activity.json');

const safe = (raw: string, max = 80): string =>
  raw
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max);

/** A bounded view; no prompt, workspace path, tool input/output, or auth data. */
export const projectOmniActive = (
  activity: ReturnType<HubActivityRegistry['snapshot']>,
  live: ReturnType<LiveSessionRegistry['snapshot']>,
  now = Date.now()
): OmniActiveSnapshot => {
  const rows: OmniActiveRow[] = [];
  for (const item of activity.items.slice(0, 80)) {
    const title = safe(item.title);
    const [category, ...rest] = title.split(' › ');
    const fromActive = (category === 'Chat' || category === 'Telegram') && rest.length > 0;
    rows.push({
      source: safe(fromActive ? category : item.kind, 24),
      name: safe(fromActive ? rest.join(' › ') : title),
      status: safe(item.status, 24),
      ...(item.steps.at(-1) ? { step: safe(item.steps.at(-1)!.label, 80) } : {}),
      updatedAt: item.updatedAt,
    });
  }
  for (const app of live.apps.slice(0, 40)) {
    for (const session of app.sessions.slice(0, 20)) {
      if (rows.length >= 120) break;
      rows.push({
        source: safe(app.appId, 24),
        name: safe(session.title),
        status: safe(session.status, 24),
        ...(session.detail ? { step: safe(session.detail, 80) } : {}),
        updatedAt: session.lastActiveAt ?? app.updatedAt,
      });
    }
  }
  return {
    version: 1,
    pid: process.pid,
    updatedAt: now,
    rows: rows.toSorted((a, b) => b.updatedAt - a.updatedAt).slice(0, 120),
  };
};

export const publishOmniActiveMonitor = (
  activity: HubActivityRegistry,
  live: LiveSessionRegistry,
  rootPath: string
): (() => Promise<void>) => {
  const file = omniActiveMonitorPath(rootPath);
  const temp = `${file}.${process.pid}.tmp`;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> = Promise.resolve();
  const flush = (): void => {
    timer = undefined;
    if (closed) return;
    const snapshot = projectOmniActive(activity.snapshot(), live.snapshot());
    pending = pending
      .catch(() => {})
      .then(async () => {
        if (closed) return;
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(temp, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
        await rename(temp, file);
      })
      .catch(() => {
        /* Optional diagnostics must never block Agent execution. */
      });
  };
  const schedule = (): void => {
    if (!closed && !timer) {
      timer = setTimeout(flush, 150);
      timer.unref?.();
    }
  };
  const stopActivity = activity.subscribe(schedule);
  const stopLive = live.subscribe(schedule);
  // Keep the local monitor's freshness honest while work is idle or waiting.
  const heartbeat = setInterval(schedule, 10_000);
  heartbeat.unref?.();
  flush();
  return async () => {
    stopActivity();
    stopLive();
    clearInterval(heartbeat);
    closed = true;
    if (timer) clearTimeout(timer);
    await pending.catch(() => {});
    await rm(file, { force: true }).catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
  };
};
