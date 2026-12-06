import { execFile } from 'node:child_process';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/** Stop only the child owned by this transport and its descendants. On Windows
 * the SDK's process.kill alone can leave an npx/uvx descendant holding stdout. */
export const stopOwnedWindowsTree = (pid: number): Promise<void> =>
  new Promise((resolve, reject) => {
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) {
      reject(new Error('Invalid owned MCP process PID'));
      return;
    }
    execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, error => {
      if (error) reject(error);
      else resolve();
    });
  });

export const closeOwnedStdio = async (
  pid: number | null,
  closeSdk: () => Promise<void>,
  platform = process.platform,
  stopTree: (pid: number) => Promise<void> = stopOwnedWindowsTree
): Promise<void> => {
  // Capture the live PID before SDK close clears it. Never enumerate or terminate
  // arbitrary processes by name. A failed tree stop still runs SDK cleanup.
  try {
    if (platform === 'win32' && pid !== null && Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid) {
      await stopTree(pid);
    }
  } finally {
    await closeSdk();
  }
};

export class OwnedStdioTransport extends StdioClientTransport {
  private closing?: Promise<void>;

  override close(): Promise<void> {
    return this.closing ??= closeOwnedStdio(this.pid, () => super.close());
  }
}
