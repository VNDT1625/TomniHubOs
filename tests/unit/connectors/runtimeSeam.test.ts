import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryPermissionRepository, PermissionStore } from '@process/services/agentChat/permission';
import type {
  CoreAdapter,
  CoreAdapterProtocol,
  CoreRunInput,
  DetectedCoreTarget,
} from '@process/experimentalCore/adapters/coreAdapter';
import { ExperimentalCoreRuntime, type ExperimentalCoreEvent } from '@process/experimentalCore/experimentalCoreRuntime';
import { configureHookRuntime } from '@process/integrations/hookRuntime/hookDispatcher';
import { connectorConsentStore } from '@process/connectors/consent';
import { createConnectorToolGate, setConnectorToolGate } from '@process/connectors/gate';
import { createToolAnnotationCache } from '@process/connectors/toolClass';
import { createConnectorToolIndex } from '@process/connectors/toolIndex';
import { createHookWorld, type HookWorld } from '../integrations/hookRuntime/hookTestKit';

/**
 * The connector gate on the shared execution seam: `ExperimentalCoreRuntime` with a fake adapter. A native adapter
 * reaches the gate through `preToolUse`; every other adapter reaches it at the head of `requestPermission`.
 */

const PACKAGE_ID = 'com.tomni.connector.blender';
const CONNECTOR_KEY = `${PACKAGE_ID}:blender-mcp`;
const CODE_TOOL = 'mcp__MCP_for_Blender__execute_blender_code';
const READ_TOOL = 'mcp__MCP_for_Blender__get_scene_info';

const targetFor = (protocol: CoreAdapterProtocol): DetectedCoreTarget => ({
  id: 'agent',
  name: 'agent',
  protocol,
  candidates: ['agent'],
  args: [],
  detail: 'fake',
  runnable: true,
  detected: true,
  available: true,
  command: 'agent.exe',
});

type Rig = {
  runtime: ExperimentalCoreRuntime;
  events: ExperimentalCoreEvent[];
  permissionStore: PermissionStore;
};

let world: HookWorld;
let counter = 0;

beforeEach(async () => {
  world = await createHookWorld();
  configureHookRuntime({ registry: async () => world.registry });
  setConnectorToolGate(
    createConnectorToolGate(
      createConnectorToolIndex({
        catalogServers: async () => [{ id: `pkgconn:${PACKAGE_ID}:blender-mcp`, name: 'MCP for Blender' }],
        enabledMcp: async () => [
          {
            packageId: PACKAGE_ID,
            key: 'mcp:blender-mcp',
            trust: 'signed-store' as const,
            connection: {
              kind: 'mcp',
              id: 'blender-mcp',
              title: 'MCP for Blender',
              command: 'uvx',
              args: ['mcp-for-blender@2.2.4'],
              toolClasses: { execute_blender_code: 'code-execution', get_scene_info: 'read' },
              connector: { category: 'connector' },
            } as never,
          },
        ],
        annotations: createToolAnnotationCache(),
      })
    )
  );
});

afterEach(() => {
  configureHookRuntime();
  setConnectorToolGate(undefined);
  connectorConsentStore.forgetConversation('conv-1');
});

const makeRig = async (
  protocol: CoreAdapterProtocol,
  behaviour: (input: CoreRunInput) => Promise<void>,
  options: { broadGrant?: boolean } = {}
): Promise<Rig> => {
  counter += 1;
  const events: ExperimentalCoreEvent[] = [];
  const adapter = {
    protocol,
    listModels: vi.fn().mockResolvedValue([]),
    run: vi.fn(async (input: CoreRunInput) => behaviour(input)),
    dispose: vi.fn().mockResolvedValue(undefined),
  } as unknown as CoreAdapter;
  const permissionStore = new PermissionStore(new MemoryPermissionRepository());
  await permissionStore.initialize();
  // A broad standing grant, as a person might have given for MCP tools. It must never cover a code tool.
  if (options.broadGrant !== false) {
    await permissionStore.createGrant({
      scope: { subjectId: 'tomny', sessionId: '*', surfaceId: 'chat', capabilityId: 'core', toolPattern: 'mcp__*' },
      effect: 'allow',
      lifetime: 'persistent',
    });
  }
  const runtime = new ExperimentalCoreRuntime((event) => events.push(event), {
    detectTargets: vi.fn().mockResolvedValue([targetFor(protocol)]),
    adapters: [adapter],
    permissionStore,
    coordinator: { requestLease: vi.fn().mockResolvedValue({ id: 'lease' }), releaseLease: vi.fn() },
  });
  await runtime.listTargets();
  return { runtime, events, permissionStore };
};

const turn = async (
  rig: Rig,
  requestId: string,
  options: { conversationId?: string; mode?: 'workspace-write' | 'full-access' } = {}
): Promise<void> => {
  rig.runtime.start(
    requestId,
    'agent',
    'work',
    world.workspace,
    undefined,
    options.mode ?? 'workspace-write',
    `session-${counter}`,
    undefined,
    options.conversationId === undefined ? undefined : { conversationId: options.conversationId }
  );
  await vi.waitFor(
    () =>
      expect(
        rig.events.some(
          (event) => event.requestId === requestId && ['completed', 'error', 'cancelled'].includes(event.type)
        )
      ).toBe(true),
    { timeout: 20_000 }
  );
};

const eventsOf = (rig: Rig, requestId: string): ExperimentalCoreEvent[] =>
  rig.events.filter((event) => event.requestId === requestId);

describe('connector gate on the runtime seam', { timeout: 60_000 }, () => {
  it('native adapter: a code tool is refused without the switch, even in full access and with a broad grant', async () => {
    let verdict: unknown;
    const rig = await makeRig('tomny-json-stream', async (input) => {
      expect(input.preToolUse).toBeTypeOf('function');
      verdict = await input.preToolUse?.({ tool: CODE_TOOL, callId: 'c1', input: { code: 'print(1)' } });
      input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
    });
    await turn(rig, 'r1', { conversationId: 'conv-1', mode: 'full-access' });
    expect(verdict).toMatchObject({ action: 'deny' });
    const notices = eventsOf(rig, 'r1').filter((event) => event.type === 'notice');
    expect(notices.map((event) => event.text).join(' ')).toContain('Connector policy blocked');
  });

  it('native adapter: with the switch on the verdict is a fresh question that shows the code; a read tool is untouched', async () => {
    connectorConsentStore.setSessionCodeExecution('conv-1', CONNECTOR_KEY, true);
    const verdicts: unknown[] = [];
    const rig = await makeRig('tomny-json-stream', async (input) => {
      verdicts.push(await input.preToolUse?.({ tool: CODE_TOOL, callId: 'c1', input: { code: 'import bpy' } }));
      verdicts.push(await input.preToolUse?.({ tool: READ_TOOL, callId: 'c2', input: {} }));
      verdicts.push(await input.preToolUse?.({ tool: 'tomny_read', callId: 'c3', input: {} }));
      input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
    });
    await turn(rig, 'r2', { conversationId: 'conv-1' });
    expect(verdicts[0]).toMatchObject({ action: 'ask', detail: expect.stringContaining('import bpy') });
    expect(verdicts[1]).toEqual({ action: 'none' });
    expect(verdicts[2]).toEqual({ action: 'none' });
  });

  it('native adapter: a run that belongs to no conversation cannot run code, even if the switch is set for another', async () => {
    connectorConsentStore.setSessionCodeExecution('conv-1', CONNECTOR_KEY, true);
    let verdict: unknown;
    const rig = await makeRig('tomny-json-stream', async (input) => {
      verdict = await input.preToolUse?.({ tool: CODE_TOOL, callId: 'c1', input: { code: 'x' } });
      input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
    });
    await turn(rig, 'r3');
    expect(verdict).toMatchObject({ action: 'deny' });
  });

  it('a scheduled run of the same conversation is refused even with the switch on (cron and workflow ban)', async () => {
    connectorConsentStore.setSessionCodeExecution('conv-1', CONNECTOR_KEY, true);
    const end = connectorConsentStore.beginAutomationRun('r4');
    try {
      let verdict: unknown;
      const rig = await makeRig('tomny-json-stream', async (input) => {
        verdict = await input.preToolUse?.({ tool: CODE_TOOL, callId: 'c1', input: { code: 'x' } });
        input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
      });
      await turn(rig, 'r4', { conversationId: 'conv-1' });
      expect(verdict).toMatchObject({ action: 'deny', reason: expect.stringMatching(/scheduled|unattended/u) });
    } finally {
      end();
    }
  });

  it('other adapters: the permission request is refused without the switch and never prompts', async () => {
    let permitted: boolean | undefined;
    const rig = await makeRig('acp', async (input) => {
      expect(input.preToolUse).toBeUndefined();
      permitted = await input.requestPermission({ tool: CODE_TOOL, detail: '{"code":"x"}' });
      input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
    });
    await turn(rig, 'r5', { conversationId: 'conv-1' });
    expect(permitted).toBe(false);
    expect(eventsOf(rig, 'r5').some((event) => event.type === 'permission')).toBe(false);
  });

  it('other adapters: with the switch on the person is asked every time and the answer is never stored as a grant', async () => {
    connectorConsentStore.setSessionCodeExecution('conv-1', CONNECTOR_KEY, true);
    const answers: boolean[] = [];
    const rig = await makeRig(
      'acp',
      async (input) => {
        answers.push(await input.requestPermission({ tool: CODE_TOOL, detail: '{"code":"one"}' }));
        answers.push(await input.requestPermission({ tool: CODE_TOOL, detail: '{"code":"two"}' }));
        input.emit({ type: 'delta', text: 'ok', mode: 'replace' });
      },
      { broadGrant: false }
    );
    const done = turn(rig, 'r6', { conversationId: 'conv-1' });
    for (const expected of [1, 2]) {
      await vi.waitFor(
        () => expect(eventsOf(rig, 'r6').filter((event) => event.type === 'permission')).toHaveLength(expected),
        { timeout: 20_000 }
      );
      const prompts = eventsOf(rig, 'r6').filter((event) => event.type === 'permission');
      const prompt = prompts[expected - 1];
      expect(prompt?.detail).toContain(expected === 1 ? 'one' : 'two');
      // The person even asks to remember it for the whole session: the runtime must ignore that for a code tool.
      await rig.runtime.resolvePermission(prompt?.permissionId ?? '', true, 'persistent');
    }
    await done;
    expect(answers).toEqual([true, true]);
    const decision = await rig.permissionStore.authorize({
      subjectId: 'tomny',
      sessionId: `session-${counter}`,
      surfaceId: 'chat',
      capabilityId: 'core',
      tool: CODE_TOOL,
    });
    // "Remember for the session" was chosen twice, yet nothing was stored: a code tool is asked every time.
    expect(decision.allowed).toBe(false);
    expect(eventsOf(rig, 'r6').filter((event) => event.type === 'permission')).toHaveLength(2);
  });
});
