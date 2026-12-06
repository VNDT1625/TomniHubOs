/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 *
 * End-to-end test of the IDE-profile MCP server built by the Omni External MCP
 * Gateway: drives `buildOmniIdeServer` through an in-memory MCP client pair
 * (same approach as `cronServer.test.ts`) with a faked IdeMcpService, and
 * asserts:
 *   1. `omni_bootstrap_session` is the only path to a usable session.
 *   2. Tools called BEFORE bootstrap are refused with the canonical message.
 *   3. After bootstrap, the underlying ide service receives the call.
 *   4. Dangerous tools are refused when the opt-in is off, allowed when on.
 *   5. An unknown sessionId is rejected (the host did not bootstrap here).
 */

import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildOmniIdeServer } from '@/process/omni-gateway/omniGatewayProfile';
import { createOmniGatewayState } from '@/process/omni-gateway/omniGatewayState';
import type { IdeMcpService, QuickTestScenarioAgentService } from '@package-apps/ide/process/mcp/ideServer';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';

import {
  OMNI_IDE_BASE_ALLOWLIST_NAMES,
  OMNI_IDE_DANGEROUS_NAMES,
  OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES,
} from '@/process/omni-gateway/omniIdeAllowlist';

const TTL_MS = 60_000;

/** Spy-friendly `IdeMcpService` returning structurally-valid empty responses. */
const fakeIdeService = (): IdeMcpService => ({
  listDir: vi.fn(async () => []),
  readFile: vi.fn(async () => ({
    text: '',
    lineStart: 1,
    lineEnd: 1,
    totalLines: 0,
    returnedLines: 0,
    truncated: false,
    binary: false,
    sizeBytes: 0,
  })),
  scanRepo: vi.fn(async () => ({ fileCount: 0, edgeCount: 0, topGroups: [], truncated: false })),
  search: vi.fn(async () => []),
  findDefinition: vi.fn(async () => []),
  findReferences: vi.fn(async () => []),
  understand: vi.fn(async () => ({ summary: '', stale: false })),
  compassRead: vi.fn(async () => ({ summary: '' })),
  context: vi.fn(async () => ({ summary: '' })),
  map: vi.fn(async () => ({ summary: '' })),
  analyze: vi.fn(async () => ({ summary: '' })),
  analyzeImage: vi.fn(async () => ({
    json: { schemaVersion: 1, image: { width: 10, height: 20 } },
    semanticText: 'Image: 10x20',
    mockUi: '[image]\n[/image]',
  })),
  compact: vi.fn(async () => ({ summary: '' })),
  runCommand: vi.fn(async () => ({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })),
});

const fakeQuickTestScenarios = (): QuickTestScenarioAgentService => ({
  list: vi.fn(async () => ({ scenarios: [], total: 0 })),
  describe: vi.fn(async () => ({
    id: 'scenario-1',
    name: 'Scenario',
    platform: 'web',
    stepCount: 0,
    createdAt: 1,
    rootPath: '/tmp/repo',
    steps: [],
  })),
  run: vi.fn(async () => ({ runId: 'run-1', scenarioId: 'scenario-1', status: 'queued', queuedAt: 1 })),
  status: vi.fn(async () => ({ runId: 'run-1', scenarioId: 'scenario-1', status: 'running', queuedAt: 1 })),
  cancel: vi.fn(async () => ({ runId: 'run-1', scenarioId: 'scenario-1', status: 'cancelled', queuedAt: 1 })),
  compare: vi.fn(async () => ({ baselineRunId: 'run-0', currentRunId: 'run-1' })),
});

const connect = async (opts: {
  allowDangerous: boolean;
  ide?: IdeMcpService;
  mode?: 'local' | 'external';
  quickTestScenarios?: QuickTestScenarioAgentService;
    toolPermissions?: Record<string, boolean>;
  storageBridge?: import('@/process/omni-gateway/omniStorageTools').OmniStorageBridge;
  /** Exercise the production Node Sidecar path without the test-only fake lease. */
  nodeSidecarCoordinator?: boolean;
  rootPath?: string;
  sharedState?: ReturnType<typeof createOmniGatewayState>;
  layaPredictor?: LayaPredictor;
}) => {
  const state =
    opts.sharedState ??
    createOmniGatewayState({
      now: () => Date.now(),
      newId: () => `omni-test-${Math.random().toString(36).slice(2)}`,
      sessionTtlMs: TTL_MS,
    });
  const ide = opts.ide ?? fakeIdeService();
  const server = buildOmniIdeServer({
    state,
    rootPath: opts.rootPath ?? '/tmp/repo',
    allowDangerous: opts.allowDangerous,
    sessionTtlMs: TTL_MS,
    ideDeps: { ide, quickTestScenarios: opts.quickTestScenarios },
    mode: opts.mode,
        toolPermissions: opts.toolPermissions,
    storageBridge: opts.storageBridge,
    workflowLayaPredictor: opts.layaPredictor,
    ...(opts.nodeSidecarCoordinator
      ? {}
      : {
          workflowCoordinator: {
            requestLease: async () => ({
              id: 'workflow-lease',
              kind: 'workflowTool' as const,
              estCostMB: 16,
              grantedAt: Date.now(),
            }),
            releaseLease: () => undefined,
          },
        }),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server, ide, state };
};

type CallResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };

const textOf = (result: CallResult): string => result.content.find((c) => c.type === 'text')?.text ?? '';

describe('shared cleanup capability on actual gateway registration', () => {
  it('exposes the canonical name and legacy alias under one revocable permission', async () => {
    const permissions: Record<string, boolean> = { omni_storage_cleanup: true };
    const requestCleanup = vi.fn(async (scope, isActive: () => boolean) => {
      expect(isActive()).toBe(true);
      return { state: 'cancelled', scope };
    });
    const { client, server } = await connect({ allowDangerous: false, mode: 'external',
      toolPermissions: permissions, storageBridge: { requestCleanup } });
    try {
      const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'test', chatName: 'cleanup' } })) as CallResult;
      const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
      const call = (name: string, id = sessionId) => client.callTool({ name, arguments: { sessionId: id, scope: 'managed-cache' } }) as Promise<CallResult>;
      expect((await call('storage_cleanup', 'invalid')).isError).toBe(true);
      expect(JSON.parse(textOf(await call('storage_cleanup')))).toEqual({ state: 'cancelled', scope: 'managed-cache' });
      expect(JSON.parse(textOf(await call('omni_storage_cleanup')))).toEqual({ state: 'cancelled', scope: 'managed-cache' });
            permissions['capability:desktop'] = false;
      expect((await call('storage_cleanup')).isError).toBe(true);
      expect((await call('omni_storage_cleanup')).isError).toBe(true);
      delete permissions['capability:desktop'];
      permissions.storage_cleanup = false;
      expect((await call('storage_cleanup')).isError).toBe(true);
      expect((await call('omni_storage_cleanup')).isError).toBe(true);
      expect(requestCleanup).toHaveBeenCalledTimes(2);
    } finally { await client.close(); await server.close(); }
  });
});

describe('Workflow v2 smoke tool on the externally connected MCP Gateway', () => {
      it('supports showAll alias and bounded safe retry policy via the external gateway', async () => {
    const { client } = await connect({ allowDangerous: false, mode: 'external' });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'ChatGPT', chatName: 'Workflow alias test' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        showAll: true,
        errorPolicy: { retry: 1 },
        steps: [{ id: 'read', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } }],
      },
    })) as CallResult;
    const payload = JSON.parse(textOf(result)) as { deliveryMode: string; status: string };
    expect(payload.deliveryMode).toBe('full');
    expect(payload.status).toBe('completed');
  });

  it('requires client and chat metadata when bootstrapping', async () => {
    const { client, state } = await connect({ allowDangerous: false, mode: 'external' });
    const missing = await client.callTool({ name: 'omni_bootstrap_session', arguments: {} }).catch((error) => error);
    expect(state.monitorSnapshot()).toHaveLength(0);
    expect(JSON.stringify(missing)).toMatch(/clientName|chatName/);
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'ChatGPT', chatName: 'Agent Dashboard' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    expect(state.monitorSnapshot()).toEqual([expect.objectContaining({ sessionId, clientName: 'ChatGPT', chatName: 'Agent Dashboard' })]);
  });

  it('tracks a real MCP tool during execution and clears it after completion', async () => {
    const ide = fakeIdeService();
    let releaseRead!: () => void;
    vi.mocked(ide.readFile).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      return {
        text: 'done',
        lineStart: 1,
        lineEnd: 1,
        totalLines: 1,
        returnedLines: 1,
        truncated: false,
        binary: false,
        sizeBytes: 4,
      };
    });
    const { client, state } = await connect({ allowDangerous: false, mode: 'external', ide });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const pending = client.callTool({
      name: 'tomny_read',
      arguments: {
        sessionId,
        filePath: '/tmp/repo/README.md',
        from: 1,
        to: 3,
      },
    });
    await vi.waitFor(() => {
      expect(state.monitorSnapshot().find((entry) => entry.sessionId === sessionId)?.running).toEqual([
        expect.objectContaining({ name: 'tomny_read' }),
      ]);
    });
    expect(state.monitorSnapshot()[0]?.completedCalls).toBe(0);
        releaseRead();
    await pending;
    const activity = state.monitorSnapshot().find((entry) => entry.sessionId === sessionId);
    expect(activity?.history).toEqual([expect.objectContaining({
      name: 'tomny_read', status: 'done',
      input: expect.objectContaining({ preview: expect.stringContaining('/tmp/repo/README.md') }),
      output: expect.objectContaining({ preview: expect.stringContaining('done') }),
    })]);
    expect(state.monitorSnapshot().find((entry) => entry.sessionId === sessionId)).toMatchObject({
      running: [],
      completedCalls: 1,
      failedCalls: 0,
      lastTool: 'tomny_read',
    });
  });

  it('is advertised in the safe external allowlist but denied without bootstrap', async () => {
    expect(OMNI_IDE_BASE_ALLOWLIST_NAMES.has('tomny_workflow_smoke_test')).toBe(true);
    expect(OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES.has('tomny_workflow_smoke_test')).toBe(true);
    expect(OMNI_IDE_DANGEROUS_NAMES.has('tomny_workflow_smoke_test')).toBe(false);
    const { client, ide } = await connect({ allowDangerous: false, mode: 'external' });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('tomny_workflow_smoke_test');
    const denied = (await client.callTool({ name: 'tomny_workflow_smoke_test', arguments: {} })) as CallResult;
    expect(denied.isError).toBe(true);
    expect(textOf(denied)).toContain('omni_bootstrap_session');
    expect(ide.readFile).not.toHaveBeenCalled();
  });

  it('runs MTUI-backed read-only Workflow after bootstrap and refuses an explicit disabled tool', async () => {
    const ide = fakeIdeService();
    vi.mocked(ide.readFile).mockImplementation(async (filePath) => {
      if (filePath.endsWith('__tomny_workflow_smoke_missing__')) throw new Error('ENOENT: missing intentionally');
      return {
        text: 'read success',
        lineStart: 1,
        lineEnd: 1,
        totalLines: 1,
        returnedLines: 1,
        truncated: false,
        binary: false,
        sizeBytes: 12,
      };
    });
    vi.mocked(ide.search).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return [{ path: '/tmp/repo/src/workflow.ts', line: 1, text: 'workflow_mailbox_poll' }];
    });
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'tomny_workflow_smoke_test',
      arguments: { sessionId },
    })) as CallResult;
    expect(result.isError).not.toBe(true);
    const report = JSON.parse(textOf(result)) as {
      ok: boolean;
      readonly: boolean;
      checks: Array<{ name: string; passed: boolean }>;
    };
    expect(report.ok, JSON.stringify(report.checks)).toBe(true);
    expect(report.readonly).toBe(true);
    expect(report.checks.find((x) => x.name === 'custom_js_and_dsl')?.passed).toBe(true);
    expect(ide.readFile).toHaveBeenCalledTimes(4);
    expect(ide.search).toHaveBeenCalledOnce();

    const blocked = await connect({
      allowDangerous: true,
      mode: 'external',
      toolPermissions: { tomny_workflow_smoke_test: false },
      ide: fakeIdeService(),
    });
    const bootstrapBlocked = (await blocked.client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const blockedSession = (JSON.parse(textOf(bootstrapBlocked)) as { sessionId: string }).sessionId;
    const denied = (await blocked.client.callTool({
      name: 'tomny_workflow_smoke_test',
      arguments: { sessionId: blockedSession },
    })) as CallResult;
    expect(denied.isError).toBe(true);
    expect(textOf(denied)).toContain('disabled');
  });
});

describe('External MCP real Workflow v2', () => {
  it('runs Laya choice nodes through the public MCP workflow without impersonating an IDE child tool', async () => {
    const ide = fakeIdeService();
    const layaPredictor: LayaPredictor = vi.fn(async () => ({
      answers: { workflowChoice: { choice: 'inspect', confidence: 0.98 } },
    }));
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide, layaPredictor });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('workflow_setup');
    const setup = (await client.callTool({
      name: 'workflow_setup',
      arguments: { sessionId, waitMs: 0 },
    })) as CallResult;
    expect(setup.isError).not.toBe(true);
    expect(JSON.parse(textOf(setup))).toMatchObject({ workflowReady: true, laya: { ready: true, state: 'ready' } });
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        delivery: { mode: 'full' },
        steps: [
          {
            id: 'decide',
            type: 'decision',
            decision: {
              question: 'What to do with this safe code sample?',
              context: 'The file needs further inspection',
              choices: { inspect: 'Read and inspect more', finish: 'Stop now' },
              minConfidence: 0.9,
            },
          },
          {
            id: 'do_read',
            tool: 'tomny_read',
            input: { filePath: '/tmp/repo/package.json' },
            dependsOn: ['decide'],
            whenExpr: {
              op: 'compare',
              comparison: 'eq',
              left: { kind: 'step', stepId: 'decide', path: ['choice'] },
              right: { kind: 'literal', value: 'inspect' },
            },
          },
        ],
      },
    })) as CallResult;
    expect(result.isError, textOf(result)).not.toBe(true);
    const data = JSON.parse(textOf(result)) as { steps: Array<{ status: string; output?: { choice: string } }> };
    expect(data.steps.map((step) => step.status)).toEqual(['succeeded', 'succeeded']);
    expect(data.steps[0]?.output?.choice).toBe('inspect');
    expect(layaPredictor).toHaveBeenCalledOnce();
    expect(ide.readFile).toHaveBeenCalledTimes(1);
    expect(ide.runCommand).not.toHaveBeenCalled();
  });

  it('rejects a forged Laya decision with a mismatched child tool name', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const denied = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          {
            id: 'bad',
            type: 'decision',
            tool: 'tomny_command',
            decision: { question: 'Run command?', context: 'Unsafe context', choices: { yes: 'Run', no: 'Skip' } },
            input: { command: 'echo unsafe' },
          },
        ],
      },
    })) as CallResult;
    expect(denied.isError).toBe(true);
    expect(textOf(denied)).toContain('WORKFLOW_LAYA_STEP_INVALID');
    expect(ide.runCommand).not.toHaveBeenCalled();
  });

  it('delivers an opted-in milestone and lets a new MCP transport inspect the still-running background branch', async () => {
    const ide = fakeIdeService();
    let releaseSearch!: () => void;
    vi.mocked(ide.readFile).mockResolvedValue({
      text: 'loaded',
      lineStart: 1,
      lineEnd: 1,
      totalLines: 1,
      returnedLines: 1,
      truncated: false,
      binary: false,
      sizeBytes: 6,
    });
    vi.mocked(ide.search).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        releaseSearch = resolve;
      });
      return [{ file: '/tmp/repo/a.ts', line: 1, text: 'done' }];
    });
    const first = await connect({ allowDangerous: false, mode: 'external', ide });
    const boot = (await first.client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const early = (await first.client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        returnOnNotify: true,
        steps: [
          {
            id: 'read',
            tool: 'tomny_read',
            input: { filePath: '/tmp/repo/package.json' },
            notify: { message: 'Initial inspection finished.' },
          },
          { id: 'search', tool: 'tomny_search', input: { rootPath: '/tmp/repo', query: 'workflow' } },
        ],
      },
    })) as CallResult;
    const receipt = JSON.parse(textOf(early)) as {
      status: string;
      workflowId: string;
      notification: { message: string; stepId: string };
    };
    expect(receipt.status).toBe('running');
    expect(receipt.notification).toMatchObject({ message: 'Initial inspection finished.', stepId: 'read' });
    await first.client.close();
    await first.server.close();
    const second = await connect({ allowDangerous: false, mode: 'external', ide, sharedState: first.state });
    const statusResponse = (await second.client.callTool({
      name: 'workflow_status',
      arguments: {
        sessionId,
        workflowId: receipt.workflowId,
      },
    })) as CallResult;
    const current = JSON.parse(textOf(statusResponse)) as {
      counts: { total: number; succeeded: number; running: number };
      current: Array<{ id: string }>;
      lastNotice: { message: string };
    };
    expect(current.counts).toMatchObject({ total: 2, succeeded: 1, running: 1 });
    expect(current.current.map((step) => step.id)).toEqual(['search']);
    expect(current.lastNotice.message).toBe('Initial inspection finished.');
    releaseSearch();
    await vi.waitFor(async () => {
      const update = (await second.client.callTool({
        name: 'workflow_status',
        arguments: {
          sessionId,
          workflowId: receipt.workflowId,
        },
      })) as CallResult;
      expect(JSON.parse(textOf(update))).toMatchObject({ status: 'completed', counts: { completed: 2 } });
    });
    await second.client.close();
    await second.server.close();
  });

  it('keeps Mailbox and resultRefs across different MCP transport/server instances bound to the same Gateway session', async () => {
    const ide = fakeIdeService();
    vi.mocked(ide.readFile).mockImplementation(async (filePath) => {
      if (filePath.endsWith('missing.md')) throw new Error('ENOENT: controlled failure');
      return {
        text: 'source ok',
        lineStart: 1,
        lineEnd: 1,
        totalLines: 1,
        returnedLines: 1,
        truncated: false,
        binary: false,
        sizeBytes: 9,
      };
    });
    const first = await connect({ allowDangerous: false, mode: 'external', ide });
    const bootstrap = (await first.client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const checkpointReply = (await first.client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        checkpointOnError: true,
        steps: [
          { id: 'A', tool: 'tomny_read', input: { filePath: '/tmp/repo/missing.md' } },
          { id: 'B', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } },
        ],
      },
    })) as CallResult;
    const checkpoint = JSON.parse(textOf(checkpointReply)) as { status: string; workflowId: string };
    expect(checkpoint.status).toBe('needs_agent');
    await first.client.close();
    await first.server.close();

    // ChatGPT can reconnect through a newly built transport and MCP server.
    // Its bootstrap sessionId survives even though the original transport ended.
    const second = await connect({ allowDangerous: false, mode: 'external', ide, sharedState: first.state });
    const existing = (await second.client.callTool({
      name: 'workflow_mailbox_poll',
      arguments: {
        sessionId,
        workflowId: checkpoint.workflowId,
      },
    })) as CallResult;
    expect(existing.isError, textOf(existing)).not.toBe(true);
    const mailbox = JSON.parse(textOf(existing)) as {
      events: Array<{ stepId: string; status: string; resultRef?: string }>;
    };
    expect(mailbox.events).toContainEqual(expect.objectContaining({ stepId: 'A', status: 'failed' }));
    await vi.waitFor(async () => {
      const updated = (await second.client.callTool({
        name: 'workflow_mailbox_poll',
        arguments: {
          sessionId,
          workflowId: checkpoint.workflowId,
        },
      })) as CallResult;
      expect(JSON.parse(textOf(updated)).events).toContainEqual(
        expect.objectContaining({ stepId: 'B', status: 'succeeded' })
      );
    });
    const result = (await second.client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        resumeWorkflowId: checkpoint.workflowId,
        steps: [{ id: 'repair_A', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } }],
      },
    })) as CallResult;
    expect(result.isError, textOf(result)).not.toBe(true);
    const payload = JSON.parse(textOf(result)) as { steps: Array<{ status: string; resultRef: string }> };
    expect(payload.steps[0]?.status).toBe('succeeded');
    const ref = payload.steps[0]?.resultRef;
    expect(ref).toBeTruthy();
    const chunk = (await second.client.callTool({
      name: 'workflow_result_get',
      arguments: {
        sessionId,
        resultRef: ref,
        limit: 200,
      },
    })) as CallResult;
    expect(chunk.isError, textOf(chunk)).not.toBe(true);
    expect(textOf(chunk)).toContain('source ok');
    await second.client.close();
    await second.server.close();
  });

  it('initializes the real Node Sidecar ResourceCoordinator without Electron app.getPath', async () => {
    const workspace = mkdtempSync(path.join(tmpdir(), 'omni-workflow-sidecar-'));
    try {
      const ide = fakeIdeService();
      const { client } = await connect({
        allowDangerous: false,
        mode: 'external',
        ide,
        nodeSidecarCoordinator: true,
        rootPath: workspace,
      });
      const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
      const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
      const result = (await client.callTool({
        name: 'workflow_run',
        arguments: {
          sessionId,
          steps: [
            {
              id: 'A',
              tool: 'tomny_search',
              input: {
                rootPath: workspace,
                query: 'workflow_run',
                maxResults: 2,
              },
            },
          ],
        },
      })) as CallResult;
      expect(result.isError, textOf(result)).not.toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({ status: 'completed', steps: [{ status: 'succeeded' }] });
      expect(ide.search).toHaveBeenCalledOnce();
      expect(existsSync(path.join(workspace, '.omni-sidecar', 'resource', 'resource-state.json'))).toBe(true);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 20_000);

  it('exposes the real workflow API and executes arbitrary authorized IDE steps with dependencies', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const tools = (await client.listTools()).tools.map((entry) => entry.name);
    expect(tools).toEqual(
      expect.arrayContaining(['workflow_run', 'workflow_adapter_get', 'workflow_result_get', 'workflow_mailbox_poll'])
    );
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          { id: 'A', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } },
          { id: 'B', tool: 'tomny_search', input: { rootPath: '/tmp/repo', query: 'workflow' } },
          {
            id: 'C',
            tool: 'tomny_search',
            input: { rootPath: '/tmp/repo', query: 'done' },
            dependsOn: ['A', 'B'],
            whenExpr: {
              op: 'all',
              terms: [
                {
                  op: 'compare',
                  comparison: 'eq',
                  left: { kind: 'step', stepId: 'A', field: 'status' },
                  right: { kind: 'literal', value: 'succeeded' },
                },
                {
                  op: 'compare',
                  comparison: 'eq',
                  left: { kind: 'step', stepId: 'B', field: 'status' },
                  right: { kind: 'literal', value: 'succeeded' },
                },
              ],
            },
          },
        ],
      },
    })) as CallResult;
    expect(result.isError).not.toBe(true);
    const body = JSON.parse(textOf(result)) as {
      status: string;
      steps: Array<{ id: string; status: string; resultRef: string }>;
    };
    expect(body.status).toBe('completed');
    expect(body.steps.map((step) => [step.id, step.status])).toEqual([
      ['A', 'succeeded'],
      ['B', 'succeeded'],
      ['C', 'succeeded'],
    ]);
    expect(ide.readFile).toHaveBeenCalledTimes(1);
    expect(ide.search).toHaveBeenCalledTimes(2);
    const adapter = (await client.callTool({
      name: 'workflow_adapter_get',
      arguments: {
        sessionId,
        tool: 'tomny_read',
      },
    })) as CallResult;
    expect(adapter.isError).not.toBe(true);
    expect(textOf(adapter)).toContain('inputSchema');
    const ref = body.steps[0]?.resultRef;
    expect(ref).toBeTruthy();
    const chunk = (await client.callTool({
      name: 'workflow_result_get',
      arguments: {
        sessionId,
        resultRef: ref,
        limit: 100,
      },
    })) as CallResult;
    expect(chunk.isError).not.toBe(true);
        expect(JSON.parse(textOf(chunk))).toMatchObject({ offset: 0, contentFormat: 'json' });
    const batch = (await client.callTool({
      name: 'workflow_result_get',
      arguments: { sessionId, resultRefs: body.steps.map((step) => step.resultRef), limit: 300 },
    })) as CallResult;
    expect(batch.isError).not.toBe(true);
    const batchData = JSON.parse(textOf(batch)) as { results: Array<{ resultRef: string; text: string }> };
    expect(batchData.results.map((item) => item.resultRef)).toEqual(body.steps.map((step) => step.resultRef));
        expect(batchData.results.reduce((size, item) => size + item.text.length, 0)).toBeLessThanOrEqual(300);
    const adaptive = (await client.callTool({
      name: 'workflow_result_get',
      arguments: { sessionId, requests: body.steps.map((step) => ({ resultRef: step.resultRef })), limit: 300 },
    })) as CallResult;
    expect(adaptive.isError).not.toBe(true);
    expect(JSON.parse(textOf(adaptive))).toMatchObject({ results: expect.arrayContaining([expect.objectContaining({ resultRef: ref })]), pendingCount: expect.any(Number) });
    const anotherBoot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const anotherSessionId = (JSON.parse(textOf(anotherBoot)) as { sessionId: string }).sessionId;
    const foreign = (await client.callTool({
      name: 'workflow_result_get',
      arguments: {
        sessionId: anotherSessionId,
        resultRef: ref,
      },
    })) as CallResult;
    expect(foreign.isError).toBe(true);
    expect(textOf(foreign)).toContain('WORKFLOW_RESULT_REFERENCE_UNAVAILABLE');
  });

  it('enforces every child tool permission and blocks script code on public connections', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({ allowDangerous: true, mode: 'external', ide });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const forbidden = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [{ id: 'bad', tool: 'tomny_command', input: { rootPath: '/tmp/repo', command: 'echo unsafe' } }],
      },
    })) as CallResult;
    expect(JSON.parse(textOf(forbidden)).steps[0].status).toBe('failed');
    expect(ide.runCommand).not.toHaveBeenCalled();
    const outside = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [{ id: 'outside', tool: 'tomny_read', input: { filePath: '/tmp/other-workspace/private.txt' } }],
      },
    })) as CallResult;
    expect(JSON.parse(textOf(outside)).steps[0].status).toBe('failed');
    expect(ide.readFile).not.toHaveBeenCalled();
    const script = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          {
            id: 'read',
            tool: 'tomny_read',
            input: { filePath: '/tmp/repo/package.json' },
            whenScript: { language: 'javascript', source: '() => ({allow: true})' },
          },
        ],
      },
    })) as CallResult;
    expect(script.isError).toBe(true);
    expect(textOf(script)).toContain('WORKFLOW_JAVASCRIPT_NOT_PUBLICLY_GRANTED');
    expect(ide.readFile).not.toHaveBeenCalled();
  });

  it('states WHY a workflow child is denied instead of a bare permission code', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const run = async (input: Record<string, unknown>) =>
      JSON.parse(
        textOf(
          (await client.callTool({
            name: 'workflow_run',
            arguments: { sessionId, steps: [{ id: 'S', tool: 'tomny_search', input }] },
          })) as CallResult
        )
      ) as { steps: Array<{ status: string; error?: string }> };
    // Same check as the direct tool: the search root must be the bound workspace.
    const wrongRoot = await run({ rootPath: '/tmp/repo/src', query: 'x' });
    expect(wrongRoot.steps[0]).toMatchObject({ status: 'failed' });
    expect(wrongRoot.steps[0]?.error).toContain('WORKFLOW_CHILD_PERMISSION_DENIED');
    expect(wrongRoot.steps[0]?.error).toContain('does not match the workspace');
    expect(ide.search).not.toHaveBeenCalled();
    // The bound workspace itself is allowed for a read-only search, exactly like a direct call.
    const goodRoot = await run({ rootPath: '/tmp/repo', query: 'x', glob: '*.ts' });
    expect(goodRoot.steps[0]?.status).toBe('succeeded');
    expect(ide.search).toHaveBeenCalledOnce();
    const direct = (await client.callTool({
      name: 'tomny_search',
      arguments: { sessionId, rootPath: '/tmp/repo/src', query: 'x' },
    })) as CallResult;
    expect(direct.isError).toBe(true);
    expect(textOf(direct)).toContain('does not match the workspace');
  });

  it('reports an explicit per-tool disable and an out-of-workspace child path with their reasons', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({
      allowDangerous: false,
      mode: 'external',
      ide,
      toolPermissions: { tomny_search: false },
    });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          { id: 'S', tool: 'tomny_search', input: { rootPath: '/tmp/repo', query: 'x' } },
          { id: 'R', tool: 'tomny_read', input: { filePath: '/tmp/elsewhere/a.txt' } },
        ],
      },
    })) as CallResult;
    const steps = (JSON.parse(textOf(result)) as { steps: Array<{ id: string; error?: string }> }).steps;
    expect(steps.find((step) => step.id === 'S')?.error).toContain('disabled');
    expect(steps.find((step) => step.id === 'R')?.error).toContain('WORKFLOW_CHILD_PATH_OUTSIDE_WORKSPACE');
    expect(ide.search).not.toHaveBeenCalled();
    expect(ide.readFile).not.toHaveBeenCalled();
  });

  it('advertises foreach in the workflow_run schema and runs glob fan-out and singleFile reads on dir-relative glob output', async () => {
    const ide = fakeIdeService();
    const listing = [
      { name: 'a.md', fullPath: path.join('/tmp/repo/docs', 'a.md'), relativePath: 'a.md', isDir: false },
      { name: 'b.md', fullPath: path.join('/tmp/repo/docs', 'sub', 'b.md'), relativePath: 'sub/b.md', isDir: false },
    ];
    vi.mocked(ide.listDir).mockImplementation(async (_dir, opts) =>
      opts?.glob === 'only.md' ? [listing[0]!] : listing
    );
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const tool = (await client.listTools()).tools.find((entry) => entry.name === 'workflow_run');
    const schema = JSON.stringify(tool?.inputSchema);
    expect(schema).toContain('foreach');
    expect(schema).toContain('singleFile');
    expect(tool?.description).toContain('foreach');
    expect(tool?.description).toContain('input:{dir:ABS_DIR');
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const fanout = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          { id: 'find', tool: 'tomny_glob', input: { dir: '/tmp/repo/docs', pattern: '**/*.md', maxResults: 33 } },
          { id: 'all', tool: 'tomny_read', input: { maxBytes: 24000 }, dependsOn: ['find'], foreach: { stepId: 'find', source: 'files', maxItems: 32 } },
        ],
      },
    })) as CallResult;
    expect(JSON.parse(textOf(fanout)).status).toBe('completed');
    expect(vi.mocked(ide.readFile).mock.calls.map((call) => call[0]).toSorted()).toEqual(
      [path.join('/tmp/repo/docs', 'a.md'), path.join('/tmp/repo/docs', 'sub', 'b.md')].toSorted()
    );
    vi.mocked(ide.readFile).mockClear();
    const single = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [
          { id: 'find', tool: 'tomny_glob', input: { dir: '/tmp/repo/docs', pattern: 'only.md' } },
          { id: 'read', tool: 'tomny_read', input: {}, dependsOn: ['find'], when: [{ stepId: 'find', status: 'succeeded', fileCount: 1 }], inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } } },
        ],
      },
    })) as CallResult;
    expect(JSON.parse(textOf(single)).status).toBe('completed');
    expect(vi.mocked(ide.readFile).mock.calls.map((call) => call[0])).toEqual([path.join('/tmp/repo/docs', 'a.md')]);
  });
  it('supports early checkpoint, resume and polling across separate real MCP calls', async () => {
    const ide = fakeIdeService();
    let releaseE: (() => void) | undefined;
    let searchStarted = false;
    vi.mocked(ide.readFile).mockImplementation(async (filePath) => {
      if (filePath.endsWith('missing.txt')) throw new Error('ENOENT: deliberately missing');
      return {
        text: 'ok',
        lineStart: 1,
        lineEnd: 1,
        totalLines: 1,
        returnedLines: 1,
        truncated: false,
        binary: false,
        sizeBytes: 2,
      };
    });
    vi.mocked(ide.search).mockImplementation(async () => {
      searchStarted = true;
      await new Promise<void>((resolve) => {
        releaseE = resolve;
      });
      return [{ file: '/tmp/repo/a.ts', line: 1, text: 'ok' }];
    });
    const { client } = await connect({ allowDangerous: false, mode: 'external', ide });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const first = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        checkpointOnError: true,
        steps: [
          { id: 'A', tool: 'tomny_read', input: { filePath: '/tmp/repo/missing.txt' } },
          { id: 'B', tool: 'tomny_read', input: { filePath: '/tmp/repo/ok.txt' } },
          { id: 'C', tool: 'tomny_read', input: { filePath: '/tmp/repo/also-ok.txt' } },
          { id: 'E', tool: 'tomny_search', input: { rootPath: '/tmp/repo', query: 'ok' }, dependsOn: ['B', 'C'] },
        ],
      },
    })) as CallResult;
    const checkpoint = JSON.parse(textOf(first)) as { status: string; workflowId: string; mailbox: { cursor: number } };
    expect(checkpoint.status).toBe('needs_agent');
    await vi.waitFor(() => expect(searchStarted).toBe(true));
    const repair = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        resumeWorkflowId: checkpoint.workflowId,
        steps: [{ id: 'repair_A', tool: 'tomny_read', input: { filePath: '/tmp/repo/ok.txt' } }],
      },
    })) as CallResult;
    expect(repair.isError).not.toBe(true);
    expect(JSON.parse(textOf(repair)).steps[0].status).toBe('succeeded');
    expect(releaseE).toBeDefined();
    releaseE?.();
    await vi.waitFor(async () => {
      const poll = (await client.callTool({
        name: 'workflow_mailbox_poll',
        arguments: {
          sessionId,
          workflowId: checkpoint.workflowId,
          after: checkpoint.mailbox.cursor,
        },
      })) as CallResult;
      const events = (JSON.parse(textOf(poll)) as { events: Array<{ stepId: string }> }).events;
      expect(events.map((event) => event.stepId)).toContain('E');
    });
    expect(ide.readFile).toHaveBeenCalledTimes(4);
    expect(ide.search).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('can invoke a genuinely authorized command tool in local mode without widening public permissions', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({ allowDangerous: true, mode: 'local', ide });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [{ id: 'allowed', tool: 'tomny_command', input: { rootPath: '/tmp/repo', command: 'echo test' } }],
      },
    })) as CallResult;
    expect(result.isError).not.toBe(true);
    const body = JSON.parse(textOf(result)) as { status: string; steps: Array<{ status: string }> };
    expect(body.status).toBe('completed');
    expect(body.steps[0]?.status).toBe('succeeded');
    expect(ide.runCommand).toHaveBeenCalledTimes(1);
  });

  it('cannot bypass an explicit IDE child-tool denial by embedding it in a workflow', async () => {
    const ide = fakeIdeService();
    const { client } = await connect({
      allowDangerous: false,
      mode: 'external',
      ide,
      toolPermissions: { tomny_read: false },
    });
    const boot = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId,
        steps: [{ id: 'denied', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } }],
      },
    })) as CallResult;
    expect(JSON.parse(textOf(result)).steps[0].status).toBe('failed');
    expect(ide.readFile).not.toHaveBeenCalled();
  });

  it('rejects the entire workflow tool without bootstrap', async () => {
    const { client, ide } = await connect({ allowDangerous: false, mode: 'external' });
    const denied = (await client.callTool({
      name: 'workflow_run',
      arguments: {
        sessionId: 'fake',
        steps: [{ id: 'A', tool: 'tomny_read', input: { filePath: '/tmp/repo/package.json' } }],
      },
    })) as CallResult;
    expect(denied.isError).toBe(true);
    expect(ide.readFile).not.toHaveBeenCalled();
  });
});

describe('Quick Test Agent Bridge gateway policy', () => {
  it('keeps inspection tools read-only and gates replay controls as dangerous', () => {
    for (const name of [
      'ide_quick_test_list',
      'ide_quick_test_describe',
      'ide_quick_test_status',
      'ide_quick_test_compare',
    ]) {
      expect(OMNI_IDE_BASE_ALLOWLIST_NAMES.has(name)).toBe(true);
      expect(OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES.has(name)).toBe(true);
    }
    expect(OMNI_IDE_DANGEROUS_NAMES.has('ide_quick_test_run')).toBe(true);
    expect(OMNI_IDE_DANGEROUS_NAMES.has('ide_quick_test_cancel')).toBe(true);
    expect(OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES.has('ide_quick_test_run')).toBe(false);
  });

  it('allows saved-scenario inspection after bootstrap', async () => {
    const scenarios = fakeQuickTestScenarios();
    const { client } = await connect({ allowDangerous: false, quickTestScenarios: scenarios });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_quick_test_list',
      arguments: { rootPath: '/tmp/repo', sessionId },
    })) as CallResult;
    expect(result.isError).toBeFalsy();
    expect(scenarios.list).toHaveBeenCalledOnce();
  });

  it('blocks saved-scenario replay without the dangerous opt-in', async () => {
    const scenarios = fakeQuickTestScenarios();
    const { client } = await connect({ allowDangerous: false, quickTestScenarios: scenarios });
    const bootstrap = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_quick_test_run',
      arguments: { rootPath: '/tmp/repo', scenarioId: 'scenario-1', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(scenarios.run).not.toHaveBeenCalled();
  });
});

describe('omniGatewayProfile (IDE profile)', () => {
  it('lists both omni_* housekeeping tools and the underlying ide_* tools', async () => {
    const { client } = await connect({ allowDangerous: false });
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('omni_bootstrap_session');
    expect(names).toContain('omni_get_active_guide');
    expect(names).toContain('omni_list_tools');
    expect(names).toContain('ide_search');
    expect(names).toContain('ide_command'); // dangerous, but still listed
  });

  it('refuses ide_* calls before bootstrap with the canonical error message', async () => {
    const { client, ide } = await connect({ allowDangerous: false });
    const result = (await client.callTool({
      name: 'ide_search',
      arguments: { rootPath: '/tmp/repo', query: 'foo' },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('omni_bootstrap_session');
    expect(ide.search).not.toHaveBeenCalled();
  });

  it('after bootstrap, an ide_* call with the returned sessionId reaches the service', async () => {
    const { client, ide } = await connect({ allowDangerous: false });
    const bootstrap = (await client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const payload = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    expect(payload.sessionId).toMatch(/^omni-test-/);

    const result = (await client.callTool({
      name: 'ide_search',
      arguments: { rootPath: '/tmp/repo', query: 'foo', sessionId: payload.sessionId },
    })) as CallResult;
    expect(result.isError).toBeFalsy();
    expect(ide.search).toHaveBeenCalledTimes(1);
  });

  it('rejects a tool call carrying an unknown sessionId', async () => {
    const { client } = await connect({ allowDangerous: false });
    const result = (await client.callTool({
      name: 'ide_search',
      arguments: { rootPath: '/tmp/repo', query: 'foo', sessionId: 'bogus' },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('omni_bootstrap_session');
  });

  it('rejects a rootPath outside the workspace bound to the session', async () => {
    const { client, ide } = await connect({ allowDangerous: false });
    const bootstrap = (await client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_search',
      arguments: { rootPath: '/tmp/another-repo', query: 'foo', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('does not match the workspace');
    expect(ide.search).not.toHaveBeenCalled();
  });

  it('refuses dangerous tools when allowDangerous is off', async () => {
    const { client, ide } = await connect({ allowDangerous: false });
    const bootstrap = (await client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_command',
      arguments: { rootPath: '/tmp/repo', command: 'echo hi', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('dangerous');
    expect(ide.runCommand).not.toHaveBeenCalled();
  });

  it('never exposes replay controls over the public tunnel', async () => {
    const scenarios = fakeQuickTestScenarios();
    const { client } = await connect({
      allowDangerous: true,
      mode: 'external',
      quickTestScenarios: scenarios,
    });
    const bootstrap = (await client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_quick_test_run',
      arguments: { rootPath: '/tmp/repo', scenarioId: 'scenario-1', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('public External MCP tunnel');
    expect(scenarios.run).not.toHaveBeenCalled();
  });

  it('allows dangerous tools when allowDangerous is on', async () => {
    const { client, ide } = await connect({ allowDangerous: true });
    const bootstrap = (await client.callTool({
      name: 'omni_bootstrap_session',
      arguments: { clientName: 'Test Client', chatName: 'Test Conversation' },
    })) as CallResult;
    const { sessionId } = JSON.parse(textOf(bootstrap)) as { sessionId: string };
    const result = (await client.callTool({
      name: 'ide_command',
      arguments: { rootPath: '/tmp/repo', command: 'echo hi', sessionId },
    })) as CallResult;
    expect(result.isError).toBeFalsy();
    expect(ide.runCommand).toHaveBeenCalledTimes(1);
  });
});

describe('omniGatewayProfile — per-tool permissions', () => {
  const bootstrap = async (client: Awaited<ReturnType<typeof connect>>['client']): Promise<string> => {
    const result = (await client.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'Test Client', chatName: 'Test Conversation' } })) as CallResult;
    return (JSON.parse(textOf(result)) as { sessionId: string }).sessionId;
  };

  it('an explicit DENY blocks a base (normally-allowed) tool', async () => {
    const { client, ide } = await connect({ allowDangerous: false, toolPermissions: { ide_search: false } });
    const sessionId = await bootstrap(client);
    const result = (await client.callTool({
      name: 'ide_search',
      arguments: { rootPath: '/tmp/repo', query: 'foo', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('disabled');
    expect(ide.search).not.toHaveBeenCalled();
  });

  it('an explicit ALLOW lets a dangerous tool through even when the flag is OFF', async () => {
    const { client, ide } = await connect({ allowDangerous: false, toolPermissions: { ide_command: true } });
    const sessionId = await bootstrap(client);
    const result = (await client.callTool({
      name: 'ide_command',
      arguments: { rootPath: '/tmp/repo', command: 'echo hi', sessionId },
    })) as CallResult;
    expect(result.isError).toBeFalsy();
    expect(ide.runCommand).toHaveBeenCalledTimes(1);
  });

  it('absent permission falls back to default policy (dangerous still gated)', async () => {
    const { client, ide } = await connect({ allowDangerous: false, toolPermissions: { ide_search: true } });
    const sessionId = await bootstrap(client);
    const result = (await client.callTool({
      name: 'ide_command',
      arguments: { rootPath: '/tmp/repo', command: 'echo hi', sessionId },
    })) as CallResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('dangerous');
    expect(ide.runCommand).not.toHaveBeenCalled();
  });
});
