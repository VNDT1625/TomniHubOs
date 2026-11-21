/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import type { PlaceholderMeta, SessionTempSecretStore } from '@process/services/security/sessionTempSecrets';
import {
  SESSION_PLACEHOLDER_CHANNELS,
  SESSION_PLACEHOLDER_ID_MAX_CHARS,
  SESSION_PLACEHOLDER_LABEL_MAX_CHARS,
  SESSION_PLACEHOLDER_LABEL_PATTERN,
  SESSION_PLACEHOLDER_MAX_N,
  type SessionPlaceholderListing,
  type SessionPlaceholderResult,
  type SessionPlaceholderView,
} from '@/common/security/sessionPlaceholderContract';

export type SessionPlaceholderBridgeOptions = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  /** The application main frame of the signed-in account. Checked before and after every await. */
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  /**
   * Read-only lookup of a conversation's placeholder store. Undefined when that conversation has never masked a value,
   * so it has no placeholders to show.
   */
  storeFor: (conversationId: string) => SessionTempSecretStore | undefined;
}>;

/** Ids are bounded and limited to characters that cannot form a path or a URL. */
const CONVERSATION_ID = z
  .string()
  .min(1)
  .max(SESSION_PLACEHOLDER_ID_MAX_CHARS)
  .regex(/^[a-zA-Z0-9._:@-]+$/);
const PLACEHOLDER_N = z.number().int().min(1).max(SESSION_PLACEHOLDER_MAX_N);
const LIST_REQUEST = z.object({ conversationId: CONVERSATION_ID }).strict();
const RENAME_REQUEST = z
  .object({
    conversationId: CONVERSATION_ID,
    n: PLACEHOLDER_N,
    label: z.string().trim().min(1).max(SESSION_PLACEHOLDER_LABEL_MAX_CHARS).regex(SESSION_PLACEHOLDER_LABEL_PATTERN),
  })
  .strict();
const FORGET_REQUEST = z.object({ conversationId: CONVERSATION_ID, n: PLACEHOLDER_N }).strict();

type Result<T> = SessionPlaceholderResult<T>;

/**
 * Copies only the metadata fields. The store's own objects are never returned, so a future field cannot leak through
 * a spread.
 */
const toView = (meta: PlaceholderMeta): SessionPlaceholderView => ({
  n: meta.n,
  type: meta.type,
  label: meta.label,
  state: meta.state,
  useCount: meta.useCount,
  createdAt: meta.createdAt,
});

/**
 * Lists and edits the placeholders of one conversation. Responses carry metadata only; every failure collapses to a
 * stable code, so no vault error or value reaches the renderer.
 */
export const registerSessionPlaceholderBridge = (options: SessionPlaceholderBridgeOptions): (() => void) => {
  let active = true;
  const denied: Result<never> = { ok: false, error: 'DENIED' };

  const handle = <Req, Data>(
    channel: string,
    schema: z.ZodType<Req>,
    action: (request: Req, store: SessionTempSecretStore | undefined) => Promise<Result<Data>>
  ): void => {
    options.ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<Data>> => {
      try {
        if (!active || !options.verifySender(event)) return denied;
        const parsed = schema.safeParse(raw);
        if (!parsed.success) return { ok: false, error: 'INVALID_REQUEST' };
        const request = parsed.data;
        const conversationId = (request as { conversationId: string }).conversationId;
        const result = await action(request, options.storeFor(conversationId));
        if (!active || !options.verifySender(event)) return denied;
        return result;
      } catch {
        return { ok: false, error: 'IO_ERROR' };
      }
    });
  };

  handle<z.infer<typeof LIST_REQUEST>, SessionPlaceholderListing>(
    SESSION_PLACEHOLDER_CHANNELS.list,
    LIST_REQUEST,
    async (_request, store) => ({
      ok: true,
      // No store means nothing was ever masked in this conversation: an empty table, not an error.
      data: { items: store ? store.list().map(toView) : [] },
    })
  );

  handle<z.infer<typeof RENAME_REQUEST>, SessionPlaceholderView>(
    SESSION_PLACEHOLDER_CHANNELS.rename,
    RENAME_REQUEST,
    async (request, store) => {
      const current = store?.list().find((item) => item.n === request.n && item.state === 'masked');
      if (!store || !current) return { ok: false, error: 'NOT_FOUND' };
      try {
        return { ok: true, data: toView(await store.rename(request.n, request.label)) };
      } catch {
        return { ok: false, error: 'IO_ERROR' };
      }
    }
  );

  handle<z.infer<typeof FORGET_REQUEST>, boolean>(
    SESSION_PLACEHOLDER_CHANNELS.forget,
    FORGET_REQUEST,
    async (request, store) => {
      const current = store?.list().find((item) => item.n === request.n && item.state === 'masked');
      if (!store || !current) return { ok: false, error: 'NOT_FOUND' };
      try {
        return { ok: true, data: await store.forget(request.n) };
      } catch {
        return { ok: false, error: 'IO_ERROR' };
      }
    }
  );

  return () => {
    active = false;
    for (const channel of Object.values(SESSION_PLACEHOLDER_CHANNELS)) options.ipcMain.removeHandler(channel);
  };
};
