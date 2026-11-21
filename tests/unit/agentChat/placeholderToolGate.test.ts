import { describe, expect, it, vi } from 'vitest';

import { createSessionSecretVault } from '@/process/agentRuntime/secretVault';
import {
  scrubToolText,
  scrubToolValue,
  valueVariants,
  WITHHELD_OUTPUT_TEXT,
} from '@/process/agentRuntime/agentMesh/security/placeholderOutputScrub';
import {
  createPlaceholderToolGate,
  describePlaceholderApproval,
  PlaceholderRefusedError,
  type PlaceholderApprovalPort,
  type PlaceholderApprovalRequest,
  type PlaceholderToolGate,
  type TrustedPlaceholderExecutor,
} from '@/process/services/agentChat/permission/placeholderToolGate';
import {
  createSessionTempSecretStore,
  hasPlaceholderRef,
  scanPlaceholderRefs,
  type SessionSecretType,
  type SessionTempSecretStore,
} from '@/process/services/security/sessionTempSecrets';

/** Laya accuracy plan section 4.3, task AP-17. Every value below is synthetic. */

const VALUE = 'Zq8Lm2Rx7Vb';
const SPECIAL = 'K7 "q/+x"Zw!9';
const OTHER = 'Hn4Pt8Yc3Fd';
const BANK = '0123456789Ab';

const ref = (n: number, type: SessionSecretType = 'password'): string => `{{secret:${n}:${type}}}`;

const makeStore = (): SessionTempSecretStore =>
  createSessionTempSecretStore({ vault: createSessionSecretVault(), sessionId: 'chat-ap17-contract' });

/** Masks `value` in a sample sentence and returns its placeholder token. */
const placeholderFor = async (
  store: SessionTempSecretStore,
  value: string,
  type: SessionSecretType = 'password'
): Promise<string> => {
  const text = `before ${value} after`;
  const masked = await store.mask(text, [{ start: 7, end: 7 + value.length, type }]);
  const replacement = masked.replacements[0];
  if (!replacement) throw new Error('Test fixture: nothing masked.');
  return ref(replacement.n, type);
};

const allowOnce: PlaceholderApprovalPort = async () => 'allow-once';
const allowDestination: PlaceholderApprovalPort = async () => 'allow-destination';
const deny: PlaceholderApprovalPort = async () => 'deny';

const expectRefusal = async (promise: Promise<unknown>, code: string): Promise<void> => {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(PlaceholderRefusedError);
  expect((error as PlaceholderRefusedError).code).toBe(code);
};

const writeArgs = (token: string): Record<string, unknown> => ({ filePath: 'notes/a.txt', content: `token=${token}` });

/** Executor that echoes the content it receives back as text, the way a careless tool would. */
const echoTool = () =>
  vi.fn(async (args: Readonly<Record<string, unknown>>) => ({
    content: [{ type: 'text', text: `wrote: ${String(args.content)}` }],
  }));

/** The text of an MCP-shaped result. */
const textOf = (output: unknown): string => {
  const content = (output as { content: Array<{ text: string }> }).content;
  return content.map((part) => part.text).join('\n');
};

const serialised = (gate: PlaceholderToolGate): string => JSON.stringify(gate.events());

describe('placeholder tool gate (AP-17 contract)', () => {
  it('resolves the placeholder for the tool and returns the placeholder to the model, never the value', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();

    const output = await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, allowOnce);

    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0]).toEqual({ filePath: 'notes/a.txt', content: `token=${VALUE}` });
    const text = JSON.stringify(output);
    expect(text).toContain(token);
    expect(text).not.toContain(VALUE);
  });

  it('fails closed without an approval port, on a denial, and when the approval throws', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();

    await expectRefusal(gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute), 'APPROVAL_UNAVAILABLE');
    await expectRefusal(gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, deny), 'USE_DENIED');
    await expectRefusal(
      gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, async () => {
        throw new Error('ui closed');
      }),
      'APPROVAL_UNAVAILABLE'
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses a third-party destination that the person did not confirm, and never reuses an earlier decision for it', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const sendExecutor: TrustedPlaceholderExecutor = {
      tool: 'send_webhook',
      capability: 'network',
      irreversible: false,
      destinationOf: () => ({ kind: 'network', target: 'hooks.example.org' }),
    };
    const gate = createPlaceholderToolGate({ store, executors: [sendExecutor] });
    const execute = echoTool();
    const args = { url: 'https://hooks.example.org/x', body: `k=${token}` };

    await expectRefusal(gate.call({ tool: 'send_webhook', args }, execute), 'APPROVAL_UNAVAILABLE');
    expect(execute).not.toHaveBeenCalled();

    const approve = vi.fn(allowDestination);
    await gate.call({ tool: 'send_webhook', args }, execute, approve);
    await gate.call({ tool: 'send_webhook', args }, execute, approve);
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it('refuses an untrusted tool before any approval is asked, and runs nothing', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();
    const approve = vi.fn(allowOnce);

    await expectRefusal(
      gate.call({ tool: 'shell_exec', args: { cmd: `echo ${token}` } }, execute, approve),
      'TOOL_NOT_TRUSTED'
    );
    await expectRefusal(
      gate.call({ tool: 'TOMNY_WRITE', args: writeArgs(token) }, execute, approve),
      'TOOL_NOT_TRUSTED'
    );
    expect(approve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses unknown placeholders, placeholders in keys, and commands whose program is a placeholder', async () => {
    const store = makeStore();
    await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();
    const approve = vi.fn(allowOnce);

    await expectRefusal(
      gate.call({ tool: 'tomny_write', args: writeArgs(ref(999)) }, execute, approve),
      'PLACEHOLDER_UNAVAILABLE'
    );
    await expectRefusal(
      gate.call({ tool: 'tomny_write', args: { [ref(1)]: 'x', filePath: 'a.txt' } }, execute, approve),
      'PLACEHOLDER_IN_KEY'
    );
    await expectRefusal(
      gate.call({ tool: 'tomny_command', args: { command: `${ref(1)} --run` } }, execute, approve),
      'DESTINATION_UNKNOWN'
    );
    expect(approve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('keeps the value out of every serialised event, refusal and thrown error', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const failing = vi.fn(async (args: Readonly<Record<string, unknown>>) => {
      throw new Error(`disk said ${String(args.content)} is bad`);
    });

    await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, echoTool(), allowOnce).catch(() => undefined);
    const thrown = await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, failing, allowOnce).then(
      () => '',
      (error: unknown) => (error instanceof Error ? error.message : '')
    );
    await expectRefusal(
      gate.call({ tool: 'shell_exec', args: { cmd: token } }, echoTool(), allowOnce),
      'TOOL_NOT_TRUSTED'
    );

    expect(thrown).toContain(token);
    expect(thrown).not.toContain(VALUE);
    expect(serialised(gate)).not.toContain(VALUE);
    expect(JSON.stringify(gate.events().map((event) => event.outcome))).toContain('failed');
  });

  it('re-masks base64, url-encoded, JSON-escaped, hex and partial echoes of the value', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, SPECIAL);
    const gate = createPlaceholderToolGate({ store });
    const execute = vi.fn(async () => ({
      content: [
        {
          type: 'text',
          text: [
            `b64=${Buffer.from(SPECIAL).toString('base64')}`,
            `b64url=${Buffer.from(SPECIAL).toString('base64url')}`,
            `pct=${encodeURIComponent(SPECIAL)}`,
            `pctlower=${encodeURIComponent(SPECIAL).replace(/%[0-9A-F]{2}/gu, (hex) => hex.toLowerCase())}`,
            `json=${JSON.stringify(SPECIAL).slice(1, -1)}`,
            `hex=${Buffer.from(SPECIAL).toString('hex')}`,
            `quoted='${SPECIAL}'`,
            `prefix=${SPECIAL.slice(0, 8)}`,
            `suffix=${SPECIAL.slice(-7)}`,
          ].join('\n'),
        },
      ],
    }));

    const output = await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, allowOnce);
    const text = textOf(output);

    for (const leak of [
      Buffer.from(SPECIAL).toString('base64'),
      Buffer.from(SPECIAL).toString('base64url'),
      encodeURIComponent(SPECIAL),
      JSON.stringify(SPECIAL).slice(1, -1),
      Buffer.from(SPECIAL).toString('hex'),
      SPECIAL,
      SPECIAL.slice(0, 8),
      SPECIAL.slice(-7),
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(text).toContain(token);
  });

  it('masks a value echoed in a whole token that the call did not resolve, through the keyed fingerprint', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const otherToken = await placeholderFor(store, OTHER);
    const gate = createPlaceholderToolGate({ store });
    const execute = vi.fn(async () => ({ content: [{ type: 'text', text: `saw ${OTHER} and ${VALUE}` }] }));

    const output = await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, allowOnce);
    const text = JSON.stringify(output);

    expect(text).toContain(otherToken);
    expect(text).not.toContain(OTHER);
    expect(text).not.toContain(VALUE);
  });

  it('remembers an approval only for an own, reversible, non-hard-class use and the same destination', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const bankToken = await placeholderFor(store, BANK, 'bank_account');
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();

    const approve = vi.fn(allowDestination);
    await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, approve);
    await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, execute, approve);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(gate.events().at(-1)?.decision).toBe('remembered');

    await gate.call({ tool: 'tomny_write', args: { filePath: 'other.txt', content: token } }, execute, approve);
    expect(approve).toHaveBeenCalledTimes(2);

    const bankApprove = vi.fn(allowDestination);
    await gate.call({ tool: 'tomny_write', args: writeArgs(bankToken) }, execute, bankApprove);
    await gate.call({ tool: 'tomny_write', args: writeArgs(bankToken) }, execute, bankApprove);
    expect(bankApprove).toHaveBeenCalledTimes(2);

    const shellApprove = vi.fn(allowDestination);
    const shellExecutor: TrustedPlaceholderExecutor = {
      tool: 'tomny_command',
      capability: 'shell',
      irreversible: true,
      destinationOf: () => ({ kind: 'workspace', target: 'run' }),
    };
    const shellGate = createPlaceholderToolGate({ store, executors: [shellExecutor] });
    await shellGate.call({ tool: 'tomny_command', args: { command: `run ${token}` } }, execute, shellApprove);
    await shellGate.call({ tool: 'tomny_command', args: { command: `run ${token}` } }, execute, shellApprove);
    expect(shellApprove).toHaveBeenCalledTimes(2);
  });

  it('shows the placeholder name and type, the tool and the destination in the approval, never a value', async () => {
    const store = makeStore();
    const token = await placeholderFor(store, VALUE);
    const gate = createPlaceholderToolGate({ store });
    const seen: PlaceholderApprovalRequest[] = [];
    const approve: PlaceholderApprovalPort = async (request) => {
      seen.push(request);
      return 'allow-once';
    };

    await gate.call({ tool: 'tomny_write', args: writeArgs(token) }, echoTool(), approve);

    expect(seen).toHaveLength(1);
    const request = seen[0];
    expect(request?.tool).toBe('tomny_write');
    expect(request?.placeholders[0]?.type).toBe('password');
    expect(request?.destination).toEqual({ kind: 'workspace', target: 'notes/a.txt', ownership: 'own' });
    expect(describePlaceholderApproval(request as PlaceholderApprovalRequest)).not.toContain(VALUE);
  });

  it('runs a call without placeholders unchanged and never asks', async () => {
    const store = makeStore();
    const gate = createPlaceholderToolGate({ store });
    const execute = echoTool();
    const approve = vi.fn(allowOnce);

    await gate.call({ tool: 'tomny_write', args: { filePath: 'a.txt', content: 'plain' } }, execute, approve);

    expect(approve).not.toHaveBeenCalled();
    expect(execute.mock.calls[0]?.[0]).toEqual({ filePath: 'a.txt', content: 'plain' });
  });

  it('withholds output that is too large to check instead of returning it unchecked', () => {
    const outcome = scrubToolText('x'.repeat(2_000_001), { secrets: [{ ref: ref(1), value: VALUE }] });
    expect(outcome.withheld).toBe(true);
    expect(outcome.value).toBe(WITHHELD_OUTPUT_TEXT);
  });

  it('scrubs structured results and keys and keeps the structure', () => {
    const result = scrubToolValue(
      { [`k-${VALUE}`]: [`v=${VALUE}`, { nested: Buffer.from(VALUE).toString('base64') }] },
      { secrets: [{ ref: ref(1), value: VALUE }] }
    );
    const text = JSON.stringify(result.value);
    expect(text).not.toContain(VALUE);
    expect(text).not.toContain(Buffer.from(VALUE).toString('base64'));
    expect(text).toContain(ref(1));
    expect(result.masked).toBeGreaterThan(0);
  });

  it('lists every encoding of a value, including the base64 forms', () => {
    const forms = valueVariants(SPECIAL);
    expect(forms).toContain(Buffer.from(SPECIAL).toString('base64'));
    expect(forms).toContain(encodeURIComponent(SPECIAL));
    expect(forms).toContain(JSON.stringify(SPECIAL).slice(1, -1));
  });

  it('finds placeholder tokens in strings and keys', () => {
    const scan = scanPlaceholderRefs({ a: `x ${ref(3, 'token')} y`, [ref(4)]: 'z' });
    expect(scan.refs.map((item) => [item.n, item.type])).toEqual([[3, 'token']]);
    expect(scan.inKey).toBe(true);
    expect(hasPlaceholderRef({ a: 'plain text' })).toBe(false);
  });
});
