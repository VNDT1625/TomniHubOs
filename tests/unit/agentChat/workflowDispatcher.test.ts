/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A workflow run maps its authorized MCP servers lazily. One unreachable server must not poison the run: healthy
 * servers stay callable, and only the tools of the unreachable server are unavailable.
 */
import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createWorkflowToolDispatcher } from '@process/agentRuntime/agentMesh/workflow/dispatcher';
import {
  startCoreWorkspaceReadHost,
  stopCoreWorkspaceReadHosts,
} from '@process/resources/nativeFile/coreWorkspaceMcpHost';

const folders: string[] = [];

afterEach(async () => {
  await stopCoreWorkspaceReadHosts();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A loopback port with nothing listening on it: connecting to it is refused at once. */
const closedLoopbackPort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address() as net.AddressInfo;
      probe.close(() => resolve(address.port));
    });
  });

describe('workflow tool dispatcher', () => {
    it('rejects interactive cleanup and legacy destructive operations before connecting any host', async () => {
    const dispatcher = createWorkflowToolDispatcher({ servers: [], patterns: ['*'] });
    const signal = new AbortController().signal;
    try {
      await expect(dispatcher.describe('storage_cleanup')).rejects.toThrow('WORKFLOW_TOOL_NOT_GRANTED');
      await expect(dispatcher.invoke('storage_cleanup', { scope: 'managed-cache' }, signal)).rejects.toThrow('WORKFLOW_TOOL_NOT_GRANTED');
      await expect(dispatcher.invoke('omni_storage_cleanup', { scope: 'old-temp' }, signal)).rejects.toThrow('WORKFLOW_TOOL_NOT_GRANTED');
      await expect(dispatcher.invoke('system_manager', { operation: 'cleanup_managed' }, signal)).rejects.toThrow('WORKFLOW_TOOL_NOT_GRANTED');
      await expect(dispatcher.invoke('system_manager', { operation: 'control_process' }, signal)).rejects.toThrow('WORKFLOW_TOOL_NOT_GRANTED');
      await expect(dispatcher.invoke('system_manager', { operation: 'status' }, signal)).rejects.toThrow('WORKFLOW_TOOL_NOT_AVAILABLE');
    } finally { await dispatcher.close(); }
  });

  it('keeps healthy authorized servers callable when another authorized server is unreachable', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'workflow-dispatch-'));
    folders.push(folder);
    writeFileSync(path.join(folder, 'ok.txt'), 'Healthy server content.\n', 'utf8');
    const workspace = await startCoreWorkspaceReadHost(folder);
    const deadPort = await closedLoopbackPort();
    const dispatcher = createWorkflowToolDispatcher({
      servers: [
        { name: 'dead-server', url: `http://127.0.0.1:${deadPort}/sse` },
        { name: 'tomny-core-workspace', url: workspace.url, headers: workspace.headers },
      ],
      patterns: ['tomny_read'],
    });
    try {
      const reply = await dispatcher.invoke(
        'tomny_read',
        { filePath: path.join(folder, 'ok.txt') },
        new AbortController().signal
      );
      expect(JSON.stringify(reply)).toContain('Healthy server content.');
    } finally {
      await dispatcher.close();
    }
  }, 20_000);
});
