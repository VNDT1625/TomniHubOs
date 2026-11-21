/** Durable, bounded local security receipts for Computer Use. Never stores input text or captures. */
import { createHash } from 'node:crypto';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';

export type DesktopAudit = (
  action: string,
  phase: 'requested' | 'completed' | 'failed' | 'granted' | 'denied',
  windowId?: string
) => Promise<void>;
const MAX_AUDIT_BYTES = 4 * 1024 * 1024;

/** Fail closed if an action cannot be recorded before input is injected. */
export const createDesktopAudit = (userData: string, sessionId: string): DesktopAudit => {
  const file = join(userData, 'security', 'desktop-control.ndjson');
  const session = createHash('sha256').update(sessionId).digest('hex').slice(0, 20);
  let tail: Promise<void> = Promise.resolve();
  return (action, phase, windowId) => {
    const entry = {
      at: new Date().toISOString(),
      session,
      action,
      phase,
      ...(windowId ? { windowId } : {}),
    };
    const receipt = tail.then(async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const current = await stat(file).catch((error: unknown): undefined => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      });
      if ((current?.size ?? 0) >= MAX_AUDIT_BYTES) throw new Error('DESKTOP_AUDIT_CAPACITY_EXCEEDED');
      await appendFile(file, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
    });
    tail = receipt.catch((): void => undefined);
    return receipt;
  };
};
