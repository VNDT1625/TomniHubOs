/**
 * AP-17 at the adapter seam. The real TomnyCoreAdapter runs against a fake sidecar process (tomny-json-stream) and a
 * fake MCP tool client (the executor), so the path from a sidecar tool request to the executor is the production path.
 * Every value below is synthetic.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionSecretVault } from '@process/agentRuntime/secretVault';
import {
  createSessionPlaceholderStores,
  type SessionPlaceholderStores,
} from '@process/services/agentChat/permission/sessionPlaceholderStores';
import { TomnyCoreAdapter, type CoreAdapterEvent, type DetectedCoreTarget } from '@process/experimentalCore/adapters';

const VALUE = 'Zq8Lm2Rx7Vb';
const DENIED_BY_HOST = 'Secret placeholders are used only by host-run Tomny tools';

type Tool = { name: string; category?: string; input?: unknown };
type Executed = { name: string; arguments: Record<string, unknown> };
type Command = Record<string, unknown>;

let world = '';
let stores: SessionPlaceholderStores;
let adapter: TomnyCoreAdapter;
let executed: Executed[] = [];

/** Asks for each tool in turn, waits for the host verdict on it, and logs every command it receives. */
const sidecarScript = (tools: readonly Tool[], logPath: string): string => `
const fs = require('fs');
const readline = require('readline');
const tools = ${JSON.stringify(tools)};
const log = (obj) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(obj) + String.fromCharCode(10));
const send = (obj) => process.stdout.write(JSON.stringify(obj) + String.fromCharCode(10));
let waiting = null;
const next = (index) => {
  if (index >= tools.length) { send({ type: 'stream_end' }); return; }
  const tool = tools[index];
  waiting = { id: 'call-' + index, index };
  send({ type: 'tool_request', call_id: waiting.id, tool_name: tool.name, category: tool.category || 'exec', input: tool.input });
};
send({ type: 'ready', mcp: false });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const cmd = JSON.parse(line);
  log(cmd);
  if (cmd.type === 'message') next(0);
  else if (waiting && cmd.call_id === waiting.id && (cmd.type === 'tool_approve' || cmd.type === 'tool_deny' || cmd.type === 'tool_result')) {
    const index = waiting.index; waiting = null; next(index + 1);
  }
});
`;

const target = (script: string): DetectedCoreTarget => ({
  id: 'tomny',
  name: 'Tomny',
  protocol: 'tomny-json-stream',
  candidates: [],
  args: [script],
  detail: 'fake sidecar',
  runnable: true,
  detected: true,
  available: true,
  command: process.execPath,
});

const readCommands = async (file: string): Promise<Command[]> => {
  const text = await readFile(file, 'utf8').catch((): string => '');
  return text
    .split(String.fromCharCode(10))
    .filter(Boolean)
    .map((line): Command => JSON.parse(line) as Command);
};

/** A placeholder for VALUE in the conversation's own store, as a send would mask it. */
const maskedToken = async (conversationId: string): Promise<string> => {
  const masked = await stores
    .storeFor(conversationId)
    .mask(`before ${VALUE} after`, [{ start: 7, end: 7 + VALUE.length, type: 'password' }]);
  const replacement = masked.replacements[0];
  if (!replacement) throw new Error('Test fixture: nothing masked.');
  return `{{secret:${replacement.n}:password}}`;
};

const runTurn = async (
  tools: readonly Tool[],
  options: { conversationId?: string; approve?: boolean } = {}
): Promise<{
  events: CoreAdapterEvent[];
  commands: Command[];
  permissionCalls: Array<{ tool: string; detail?: string }>;
}> => {
  const script = path.join(world, `sidecar-${randomUUID()}.js`);
  const logPath = path.join(world, `commands-${randomUUID()}.jsonl`);
  await writeFile(script, sidecarScript(tools, logPath), 'utf8');
  const events: CoreAdapterEvent[] = [];
  const permissionCalls: Array<{ tool: string; detail?: string }> = [];
  await adapter.run({
    sessionId: `ap17-${randomUUID()}`,
    target: target(script),
    prompt: 'hello',
    workspace: world,
    permissionMode: 'full-access',
    surface: 'chat',
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    requestPermission: async (request) => {
      permissionCalls.push(request);
      return options.approve ?? true;
    },
  });
  return { events, commands: await readCommands(logPath), permissionCalls };
};

const resultOf = (commands: Command[], callId: string): Command | undefined =>
  commands.find((command) => command.type === 'tool_result' && command.call_id === callId);

const verdictOf = (commands: Command[], callId: string): Command | undefined =>
  commands.find((command) => command.type === 'tool_deny' && command.call_id === callId);

const placeholderApprovals = (calls: Array<{ tool: string }>): Array<{ tool: string }> =>
  calls.filter((call) => call.tool.includes('secret placeholder'));

const writeInput = (token: string): Tool => ({
  name: 'Write',
  input: { file_path: 'notes/a.txt', content: `token=${token}` },
});

describe('AP-17 placeholder gate at the Tomny adapter', { timeout: 90_000 }, () => {
  beforeEach(async () => {
    world = await mkdtemp(path.join(tmpdir(), 'tomny-ap17-'));
    executed = [];
    // The executor: the MCP tool client's callTool, recorded instead of touching the workspace.
    vi.spyOn(Client.prototype, 'callTool').mockImplementation((async (call: Executed) => {
      executed.push(call);
      return { content: [{ type: 'text', text: `wrote ${String(call.arguments.content ?? '')}` }] };
    }) as never);
    stores = createSessionPlaceholderStores(createSessionSecretVault());
    adapter = new TomnyCoreAdapter(
      {
        list: async () =>
          [
            {
              id: 'p1',
              platform: 'openai',
              api_key: 'test-key',
              base_url: 'http://127.0.0.1:9',
              models: ['m'],
              enabled: true,
            },
          ] as never,
        get: async () => undefined,
      },
      undefined,
      stores.gateFor
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await adapter.dispose();
    // The sidecar child may still hold its files for a moment after dispose() on Windows.
    await rm(world, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('an approved placeholder reaches the executor as its value, and the model gets the placeholder back', async () => {
    const token = await maskedToken('conv-approved');
    const outcome = await runTurn([writeInput(token)], { conversationId: 'conv-approved', approve: true });

    expect(executed).toEqual([
      { name: 'tomny_write', arguments: { filePath: 'notes/a.txt', content: `token=${VALUE}` } },
    ]);
    expect(placeholderApprovals(outcome.permissionCalls)).toHaveLength(1);
    expect(outcome.permissionCalls.every((call) => !String(call.detail ?? '').includes(VALUE))).toBe(true);
    expect(String(resultOf(outcome.commands, 'call-0')?.content ?? '')).toContain(token);
    expect(JSON.stringify(outcome.commands)).not.toContain(VALUE);
    expect(JSON.stringify(outcome.events)).not.toContain(VALUE);
  });

  it('a denied placeholder use never calls the executor, and the value stays out of the model result', async () => {
    const token = await maskedToken('conv-denied');
    const outcome = await runTurn([writeInput(token)], { conversationId: 'conv-denied', approve: false });

    expect(executed).toEqual([]);
    expect(placeholderApprovals(outcome.permissionCalls)).toHaveLength(1);
    const result = resultOf(outcome.commands, 'call-0');
    expect(result?.is_error).toBe(true);
    expect(String(result?.content ?? '')).toContain('USE_DENIED');
    expect(JSON.stringify(outcome.commands)).not.toContain(VALUE);
  });

  it('a placeholder minted for another conversation is refused before any approval is asked', async () => {
    const token = await maskedToken('conv-owner');
    const outcome = await runTurn([writeInput(token)], { conversationId: 'conv-intruder', approve: true });

    expect(executed).toEqual([]);
    expect(placeholderApprovals(outcome.permissionCalls)).toHaveLength(0);
    expect(String(resultOf(outcome.commands, 'call-0')?.content ?? '')).toContain('PLACEHOLDER_UNAVAILABLE');
  });

  it('a sidecar tool request that carries a placeholder and is not host-translated is denied', async () => {
    const token = await maskedToken('conv-sidecar');
    const outcome = await runTurn(
      [{ name: 'tomny_write', input: { filePath: 'notes/a.txt', content: `token=${token}` } }],
      { conversationId: 'conv-sidecar', approve: true }
    );

    expect(executed).toEqual([]);
    expect(outcome.permissionCalls).toHaveLength(0);
    expect(String(verdictOf(outcome.commands, 'call-0')?.reason ?? '')).toContain(DENIED_BY_HOST);
  });

  it('a sidecar session-actions request that carries a placeholder is denied before the history read', async () => {
    const token = await maskedToken('conv-session-actions');
    const outcome = await runTurn([{ name: 'tomny_session_actions', input: { query: token } }], {
      conversationId: 'conv-session-actions',
    });

    expect(executed).toEqual([]);
    expect(String(verdictOf(outcome.commands, 'call-0')?.reason ?? '')).toContain(DENIED_BY_HOST);
  });

  it('a run without a conversation has no gate, so a translated call with a placeholder is refused unasked', async () => {
    const token = await maskedToken('conv-unbound');
    const outcome = await runTurn([writeInput(token)], { approve: true });

    expect(executed).toEqual([]);
    expect(outcome.permissionCalls).toHaveLength(0);
    expect(String(resultOf(outcome.commands, 'call-0')?.content ?? '')).toContain(DENIED_BY_HOST);
  });
});
