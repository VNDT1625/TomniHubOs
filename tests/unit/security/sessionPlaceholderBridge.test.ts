/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { registerSessionPlaceholderBridge } from '@process/resources/sessionSecrets/sessionPlaceholderBridge';
import {
  SESSION_SECRET_TYPES,
  type PlaceholderMeta,
  type SessionTempSecretStore,
} from '@process/services/security/sessionTempSecrets';
import { SESSION_PLACEHOLDER_CHANNELS, SESSION_PLACEHOLDER_TYPES } from '@/common/security/sessionPlaceholderContract';

type Handler = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>;

const fakeIpc = () => {
  const handlers = new Map<string, Handler>();
  const ipc = {
    handle: vi.fn((channel: string, handler: Handler) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel);
    }),
  };
  return { handlers, ipc: ipc as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>, raw: ipc };
};

const meta = (overrides: Partial<PlaceholderMeta> = {}): PlaceholderMeta => ({
  n: 1,
  ref: '{{secret:1:password}}',
  type: 'password',
  label: 'secret_1',
  state: 'masked',
  useCount: 0,
  createdAt: 1000,
  ...overrides,
});

/** A store double. The extra fields on the first item model internal data that must never leave Main. */
const fakeStore = (items: PlaceholderMeta[]) => {
  const rename = vi.fn(async (n: number, label: string) => ({ ...meta({ n }), label }));
  const forget = vi.fn(async (n: number) => items.some((item) => item.n === n && item.state === 'masked'));
  const store = { list: vi.fn(() => items), rename, forget };
  return { store: store as unknown as SessionTempSecretStore, rename, forget };
};

const event = {} as IpcMainInvokeEvent;

const setup = (options: { verify?: (event: IpcMainInvokeEvent) => boolean; store?: SessionTempSecretStore }) => {
  const { handlers, ipc, raw } = fakeIpc();
  const storeFor = vi.fn((_conversationId: string) => options.store);
  const dispose = registerSessionPlaceholderBridge({
    ipcMain: ipc,
    verifySender: options.verify ?? (() => true),
    storeFor,
  });
  const call = (channel: string, payload: unknown) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`no handler for ${channel}`);
    return handler(event, payload);
  };
  return { call, storeFor, dispose, handlers, raw };
};

const CONVERSATION = 'conv-0001';

describe('session placeholder bridge', () => {
  it('registers exactly the three sessionSecrets channels', () => {
    const { handlers } = setup({});
    expect([...handlers.keys()].toSorted()).toEqual([
      'sessionSecrets:forget',
      'sessionSecrets:list',
      'sessionSecrets:rename',
    ]);
    expect(SESSION_PLACEHOLDER_CHANNELS).toEqual({
      list: 'sessionSecrets:list',
      rename: 'sessionSecrets:rename',
      forget: 'sessionSecrets:forget',
    });
  });

  it('keeps the type list equal to the store type list', () => {
    expect([...SESSION_PLACEHOLDER_TYPES]).toEqual([...SESSION_SECRET_TYPES]);
  });

  it('denies every channel before reading the request or the store', async () => {
    const { store } = fakeStore([meta()]);
    const { call, storeFor } = setup({ verify: () => false, store });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.list, { conversationId: CONVERSATION })).resolves.toEqual({
      ok: false,
      error: 'DENIED',
    });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.forget, { conversationId: CONVERSATION, n: 1 })).resolves.toEqual({
      ok: false,
      error: 'DENIED',
    });
    expect(storeFor).not.toHaveBeenCalled();
  });

  it('denies when the sender changes during the await', async () => {
    const { store, rename } = fakeStore([meta()]);
    let checks = 0;
    const { call } = setup({ verify: () => (checks += 1) === 1, store });
    await expect(
      call(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONVERSATION, n: 1, label: 'Card' })
    ).resolves.toEqual({ ok: false, error: 'DENIED' });
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing payload', undefined],
    ['empty id', { conversationId: '' }],
    ['id with a slash', { conversationId: 'a/b' }],
    ['id too long', { conversationId: 'c'.repeat(257) }],
    ['extra key', { conversationId: CONVERSATION, value: 'FAKE' }],
  ])('rejects a list request with %s', async (_name, payload) => {
    const { call } = setup({ store: fakeStore([meta()]).store });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.list, payload)).resolves.toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
  });

  it.each([
    ['zero number', { n: 0, label: 'Card' }],
    ['fractional number', { n: 1.5, label: 'Card' }],
    ['numeric string', { n: '1', label: 'Card' }],
    ['empty label', { n: 1, label: '   ' }],
    ['label with a brace', { n: 1, label: 'a{b' }],
    ['label too long', { n: 1, label: 'x'.repeat(41) }],
    ['label starting with a mark', { n: 1, label: '_card' }],
    ['missing label', { n: 1 }],
    ['extra key', { n: 1, label: 'Card', handle: 'secret://session/FAKE' }],
  ])('rejects a rename with %s', async (_name, body) => {
    const { call, storeFor } = setup({ store: fakeStore([meta()]).store });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONVERSATION, ...body })).resolves.toEqual(
      { ok: false, error: 'INVALID_REQUEST' }
    );
    expect(storeFor).not.toHaveBeenCalled();
  });

  it.each([
    ['negative number', { n: -1 }],
    ['number above the cap', { n: 1_000_000_001 }],
    ['missing number', {}],
  ])('rejects a forget with %s', async (_name, body) => {
    const { call } = setup({ store: fakeStore([meta()]).store });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.forget, { conversationId: CONVERSATION, ...body })).resolves.toEqual(
      { ok: false, error: 'INVALID_REQUEST' }
    );
  });

  it('lists nothing when the conversation has no store', async () => {
    const { call } = setup({ store: undefined });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.list, { conversationId: CONVERSATION })).resolves.toEqual({
      ok: true,
      data: { items: [] },
    });
  });

  it('returns metadata only, with no handle, fingerprint, cipher or ref', async () => {
    const leaky = {
      ...meta({ n: 2, type: 'bank_account', label: 'secret_2', useCount: 3, createdAt: 2000 }),
      handle: 'secret://session/FAKE-HANDLE',
      fingerprint: 'FAKE-FINGERPRINT',
      valueCipher: 'FAKE-CIPHER',
    } as PlaceholderMeta;
    const { store } = fakeStore([meta(), leaky, meta({ n: 3, state: 'forgotten', label: 'secret_3' })]);
    const { call } = setup({ store });
    const result = await call(SESSION_PLACEHOLDER_CHANNELS.list, { conversationId: CONVERSATION });
    expect(result).toEqual({
      ok: true,
      data: {
        items: [
          { n: 1, type: 'password', label: 'secret_1', state: 'masked', useCount: 0, createdAt: 1000 },
          { n: 2, type: 'bank_account', label: 'secret_2', state: 'masked', useCount: 3, createdAt: 2000 },
          { n: 3, type: 'password', label: 'secret_3', state: 'forgotten', useCount: 0, createdAt: 1000 },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('FAKE');
  });

  it('renames a live placeholder to the trimmed label', async () => {
    const { store, rename } = fakeStore([meta()]);
    const { call } = setup({ store });
    const result = await call(SESSION_PLACEHOLDER_CHANNELS.rename, {
      conversationId: CONVERSATION,
      n: 1,
      label: '  Thẻ chính  ',
    });
    expect(rename).toHaveBeenCalledWith(1, 'Thẻ chính');
    expect(result).toEqual({
      ok: true,
      data: expect.objectContaining({ n: 1, label: 'Thẻ chính', state: 'masked' }),
    });
  });

  it('refuses to rename a placeholder that is unknown, forgotten, or in a conversation without a store', async () => {
    const { store, rename } = fakeStore([meta(), meta({ n: 2, state: 'forgotten', label: 'secret_2' })]);
    const { call } = setup({ store });
    await expect(
      call(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONVERSATION, n: 9, label: 'Card' })
    ).resolves.toEqual({ ok: false, error: 'NOT_FOUND' });
    await expect(
      call(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONVERSATION, n: 2, label: 'Card' })
    ).resolves.toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(rename).not.toHaveBeenCalled();

    const none = setup({ store: undefined });
    await expect(
      none.call(SESSION_PLACEHOLDER_CHANNELS.rename, { conversationId: CONVERSATION, n: 1, label: 'Card' })
    ).resolves.toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('reports a vault failure as IO_ERROR without echoing its text', async () => {
    const { store } = fakeStore([meta()]);
    (store.rename as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('FAKE-VAULT-DETAIL'));
    const { call } = setup({ store });
    const result = await call(SESSION_PLACEHOLDER_CHANNELS.rename, {
      conversationId: CONVERSATION,
      n: 1,
      label: 'Card',
    });
    expect(result).toEqual({ ok: false, error: 'IO_ERROR' });
    expect(JSON.stringify(result)).not.toContain('FAKE');
  });

  it('forgets a live placeholder and reports the store result', async () => {
    const { store, forget } = fakeStore([meta()]);
    const { call } = setup({ store });
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.forget, { conversationId: CONVERSATION, n: 1 })).resolves.toEqual({
      ok: true,
      data: true,
    });
    expect(forget).toHaveBeenCalledWith(1);
    await expect(call(SESSION_PLACEHOLDER_CHANNELS.forget, { conversationId: CONVERSATION, n: 4 })).resolves.toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
  });

  it('stops answering after dispose and removes its channels', async () => {
    const { store } = fakeStore([meta()]);
    const { dispose, raw, handlers } = setup({ store });
    const held = handlers.get(SESSION_PLACEHOLDER_CHANNELS.list);
    dispose();
    expect(raw.removeHandler.mock.calls.map((args) => args[0]).toSorted()).toEqual([
      'sessionSecrets:forget',
      'sessionSecrets:list',
      'sessionSecrets:rename',
    ]);
    // The handler the caller still holds answers DENIED: the bridge is inactive after dispose.
    await expect(held?.(event, { conversationId: CONVERSATION })).resolves.toEqual({
      ok: false,
      error: 'DENIED',
    });
  });
});
