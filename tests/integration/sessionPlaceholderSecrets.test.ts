/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Integration (AP-16 with AP-17): a placeholder masked for one conversation appears in that conversation's
 * `sessionSecrets:list` only, and forgetting it through the bridge makes the tool gate refuse its use. The registry,
 * the vault, the bridge handler and the gate are the production modules; only the Electron IPC object is a fake.
 * Every value below is synthetic.
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { createSessionSecretVault } from '@process/agentRuntime/secretVault';
import { registerSessionPlaceholderBridge } from '@process/resources/sessionSecrets/sessionPlaceholderBridge';
import {
  createSessionPlaceholderStores,
  type SessionPlaceholderStores,
} from '@process/services/agentChat/permission/sessionPlaceholderStores';
import {
  PlaceholderRefusedError,
  type PlaceholderApprovalPort,
} from '@process/services/agentChat/permission/placeholderToolGate';
import {
  SESSION_PLACEHOLDER_CHANNELS,
  type SessionPlaceholderResult,
} from '@/common/security/sessionPlaceholderContract';

type Handler = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>;

const SYNTHETIC_VALUE = 'Qx7Lm2Rv9Kz';
const CONV_A = 'conv-alpha-0001';
const CONV_B = 'conv-beta-0002';
const event = {} as IpcMainInvokeEvent;
const allowOnce: PlaceholderApprovalPort = async () => 'allow-once';

/** Wires the bridge the way Main does: the handlers read the same registry the send path writes to. */
const bridgeOver = (stores: SessionPlaceholderStores) => {
  const handlers = new Map<string, Handler>();
  const ipc = {
    handle: vi.fn((channel: string, handler: Handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>;
  registerSessionPlaceholderBridge({
    ipcMain: ipc,
    verifySender: () => true,
    storeFor: (conversationId) => stores.storeFor(conversationId),
  });
  const invoke = async <T>(channel: string, payload: unknown): Promise<SessionPlaceholderResult<T>> => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`no handler for ${channel}`);
    return (await handler(event, payload)) as SessionPlaceholderResult<T>;
  };
  return invoke;
};

/** The Laya send path masks through the conversation's store, as the pipeline stage does for its run id. */
const maskInConversation = async (stores: SessionPlaceholderStores, conversationId: string) => {
  const text = `pass ${SYNTHETIC_VALUE} done`;
  const start = text.indexOf(SYNTHETIC_VALUE);
  const masked = await stores
    .storeFor(conversationId)
    .mask(text, [{ start, end: start + SYNTHETIC_VALUE.length, type: 'password' }]);
  expect(masked.verification.verified).toBe(true);
  return masked.replacements[0]!.n;
};

describe('session placeholders across the secrets table and the tool gate', () => {
  it('lists a masked placeholder for its own conversation only', async () => {
    const stores = createSessionPlaceholderStores(createSessionSecretVault());
    const invoke = bridgeOver(stores);
    const n = await maskInConversation(stores, CONV_A);

    const listed = await invoke<{ items: { n: number; label: string; type: string; state: string }[] }>(
      SESSION_PLACEHOLDER_CHANNELS.list,
      { conversationId: CONV_A }
    );
    expect(listed).toEqual({
      ok: true,
      data: { items: [expect.objectContaining({ n, label: `secret_${n}`, type: 'password', state: 'masked' })] },
    });
    expect(JSON.stringify(listed)).not.toContain(SYNTHETIC_VALUE);

    const other = await invoke<{ items: unknown[] }>(SESSION_PLACEHOLDER_CHANNELS.list, { conversationId: CONV_B });
    expect(other).toEqual({ ok: true, data: { items: [] } });
    stores.end(CONV_A);
    stores.end(CONV_B);
  });

  it('refuses a tool call with the placeholder once the table forgets it, and keeps other conversations apart', async () => {
    const stores = createSessionPlaceholderStores(createSessionSecretVault());
    const invoke = bridgeOver(stores);
    const n = await maskInConversation(stores, CONV_A);
    const token = `{{secret:${n}:password}}`;
    const execute = vi.fn(async () => ({ ok: true }));
    const args = { filePath: 'notes/a.txt', content: `token=${token}` };

    // Before forgetting, the gate of the same conversation resolves the placeholder for a trusted tool.
    await expect(stores.gateFor(CONV_A).call({ tool: 'tomny_write', args }, execute, allowOnce)).resolves.toEqual({
      ok: true,
    });
    expect(execute).toHaveBeenCalledTimes(1);

    // The person forgets it in the table. The bridge answers through the same store the gate reads.
    await expect(invoke(SESSION_PLACEHOLDER_CHANNELS.forget, { conversationId: CONV_A, n })).resolves.toEqual({
      ok: true,
      data: true,
    });
    const after = await invoke<{ items: { n: number; state: string }[] }>(SESSION_PLACEHOLDER_CHANNELS.list, {
      conversationId: CONV_A,
    });
    expect(after).toEqual({ ok: true, data: { items: [expect.objectContaining({ n, state: 'forgotten' })] } });

    const refused = await stores
      .gateFor(CONV_A)
      .call({ tool: 'tomny_write', args }, execute, allowOnce)
      .then(
        () => undefined,
        (caught: unknown) => caught
      );
    expect(refused).toBeInstanceOf(PlaceholderRefusedError);
    expect(execute).toHaveBeenCalledTimes(1);

    // A placeholder number of conversation A means nothing in conversation B: its gate refuses the same token.
    const crossRefused = await stores
      .gateFor(CONV_B)
      .call({ tool: 'tomny_write', args }, execute, allowOnce)
      .then(
        () => undefined,
        (caught: unknown) => caught
      );
    expect(crossRefused).toBeInstanceOf(PlaceholderRefusedError);
    expect(execute).toHaveBeenCalledTimes(1);
    stores.end(CONV_A);
    stores.end(CONV_B);
  });

  it('renames a live placeholder and the new label reaches the gate-side listing', async () => {
    const stores = createSessionPlaceholderStores(createSessionSecretVault());
    const invoke = bridgeOver(stores);
    const n = await maskInConversation(stores, CONV_A);
    await expect(
      invoke(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONV_A, n, label: 'Thẻ chính' })
    ).resolves.toEqual({ ok: true, data: expect.objectContaining({ n, label: 'Thẻ chính' }) });
    const listed = await invoke<{ items: { label: string }[] }>(SESSION_PLACEHOLDER_CHANNELS.list, {
      conversationId: CONV_A,
    });
    expect(listed).toEqual({ ok: true, data: { items: [expect.objectContaining({ label: 'Thẻ chính' })] } });
    stores.end(CONV_A);
  });
});
