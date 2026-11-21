/**
 * Local-only, bounded, metadata-only flow diagnostics for Omni Monitor.
 * No user text, voice bytes, Telegram tokens, file IDs or tool arguments are stored.
 */
import { mkdir, rename, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

export type OmniTrafficStatus = 'running' | 'done' | 'failed' | 'waiting';
export type OmniTrafficEntry = {
  id: string;
  requestId: string;
  source: string;
  operation: string;
  status: OmniTrafficStatus;
  startedAt: number;
  updatedAt: number;
  input: Record<string, string | number | boolean | null>;
  output: Record<string, string | number | boolean | null>;
};
export type OmniTrafficSnapshot = { version: 1; pid: number; updatedAt: number; rows: OmniTrafficEntry[] };

/** Only simple, short, explicitly provided diagnostic metadata is accepted. */
const sanitize = (record: Record<string, string | number | boolean | null>) => {
  const safe: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(record).slice(0, 14)) {
    if (!/^(?:stage|method|status|kind|mime|durationMs|elapsedMs|bytes|updates|queueDepth|userAuthorized|hasVoice|hasText|hasAttachment|messageCount|responseCount|timeoutMs|errorType|success|result|reason|fileCount)$/u.test(key)) continue;
    safe[key] = typeof value === 'string' ? value.replace(/[\p{Cc}]/gu, ' ').slice(0, 90) : value;
  }
  return safe;
};

export class OmniTrafficRecorder {
  private readonly rows: OmniTrafficEntry[] = [];
  private readonly file: string;
  private pending: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: string) {
    this.file = path.join(root, '.omni-sidecar', 'omni-traffic.json');
  }

  begin(requestId: string, source: string, operation: string,
    input: Record<string, string | number | boolean | null> = {}): string {
    const id = randomUUID().slice(0, 12);
    this.rows.unshift({
      id, requestId, source: source.slice(0, 32),
      operation: operation.slice(0, 48), status: 'running',
      startedAt: Date.now(), updatedAt: Date.now(), input: sanitize(input), output: {},
    });
    this.rows.length = Math.min(this.rows.length, 100);
    this.schedule();
    return id;
  }

  finish(id: string, status: OmniTrafficStatus,
    output: Record<string, string | number | boolean | null> = {}): void {
    const entry = this.rows.find((item) => item.id === id);
    if (!entry) return;
    entry.status = status;
    entry.updatedAt = Date.now();
    entry.output = sanitize({ ...output, durationMs: entry.updatedAt - entry.startedAt });
    this.schedule();
  }

  stage(requestId: string, operation: string, status: OmniTrafficStatus,
    input: Record<string, string | number | boolean | null> = {},
    output: Record<string, string | number | boolean | null> = {}): void {
    const id = this.begin(requestId, 'Telegram', operation, input);
    this.finish(id, status, output);
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const snapshot: OmniTrafficSnapshot = {
        version: 1, pid: process.pid, updatedAt: Date.now(), rows: this.rows.map((entry) => ({ ...entry })),
      };
      this.pending = this.pending.catch((): void => undefined).then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        const temp = `${this.file}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
        await rename(temp, this.file);
      }).catch((): void => undefined);
    }, 100);
    this.timer.unref?.();
  }
}

/** Only enable file tracing under explicit Omni project launch (never in tests). */
export const createOmniTrafficRecorder = (): OmniTrafficRecorder | undefined =>
  process.env.OMNI_REPO_PATH ? new OmniTrafficRecorder(process.env.OMNI_REPO_PATH) : undefined;
