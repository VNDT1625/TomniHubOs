/**
  * Publish a local-only session/tool-history snapshot for `bun run omni:monitor`.
 * Bounded, redacted I/O previews only; never raw payloads or model context.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { OmniGatewayState } from './omniGatewayState';

export const omniMonitorPath = (rootPath: string): string =>
  path.join(rootPath, '.omni-sidecar', 'omni-gateway-activity.json');

export const publishOmniSessionMonitor = (state: OmniGatewayState, rootPath: string): (() => Promise<void>) => {
  const file = omniMonitorPath(rootPath);
  const temp = `${file}.${process.pid}.tmp`;
  let requested = true;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> = Promise.resolve();
  const flush = (): void => {
    timer = undefined;
    if (closed || !requested) return;
    requested = false;
    const snapshot = {
      version: 1,
      pid: process.pid,
      updatedAt: Date.now(),
      sessions: state.monitorSnapshot(),
    };
    pending = pending
      .catch(() => {})
      .then(async () => {
        if (closed) return;
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(temp, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
        await rename(temp, file);
      })
      .catch(() => {
        // Telemetry is optional and cannot break MCP tool calls.
      });
  };
  const unsubscribe = state.onMonitorChange(() => {
    requested = true;
    if (!timer) timer = setTimeout(flush, 80);
  });
  flush();
  return async () => {
    unsubscribe();
    if (timer) clearTimeout(timer);
    closed = true;
    await pending.catch(() => {});
    await rm(file, { force: true }).catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
  };
};
