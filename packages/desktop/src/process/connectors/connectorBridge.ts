/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main side of the connector IPC (contract: `common/packages/adapter/connectorSetup.ts`). Every handler checks the
 * sender, parses a strict, bounded payload and answers with a stable error code. The renderer sends ids and one
 * boolean; paths, commands, ports and environment variables are derived here from the installed package.
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import {
  CONNECTOR_CHANNELS,
  MAX_CONNECTOR_CONVERSATION_ID,
  type ConnectorErrorCode,
  type ConnectorResult,
} from '@/common/packages/adapter/connectorSetup';
import type { ConnectService } from './connect/service';
import type { ConnectorToolGate } from './gate';
import type { createConnectorSetup } from './setup';

const ID = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9][a-z0-9._-]*$/u);
const CONVERSATION = z
  .string()
  .min(1)
  .max(MAX_CONNECTOR_CONVERSATION_ID)
  .regex(/^[A-Za-z0-9._:-]+$/u);
const CONNECTOR = { packageId: ID, connectionId: ID };
const STATUS_REQUEST = z.object({ ...CONNECTOR, probe: z.boolean().optional() }).strict();
const CONNECTOR_REQUEST = z.object(CONNECTOR).strict();
const GET_SCRIPTS_REQUEST = z.object({ conversationId: CONVERSATION, ...CONNECTOR }).strict();
const SET_SCRIPTS_REQUEST = z.object({ conversationId: CONVERSATION, ...CONNECTOR, allowed: z.boolean() }).strict();
const RUN_ID = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9-]+$/u);
const CONNECT_START_REQUEST = z.object({ ...CONNECTOR, planId: RUN_ID }).strict();
const RUN_REQUEST = z.object({ runId: RUN_ID }).strict();

export type ConnectorBridgePorts = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  setup: ReturnType<typeof createConnectorSetup>;
  /** The Connect flow: environment check, then an automatic run for a plan the person confirmed. */
  connect: Pick<ConnectService, 'check' | 'start' | 'progress' | 'cancel'>;
  gate: ConnectorToolGate;
  /** Shows a file in the system file manager. Never opens or runs it. */
  reveal: (absolutePath: string) => void;
}>;

const fail = (error: ConnectorErrorCode): { ok: false; error: ConnectorErrorCode } => ({ ok: false, error });

export const registerConnectorBridge = (ports: ConnectorBridgePorts): (() => void) => {
  let active = true;
  const guarded =
    <T>(schema: z.ZodType<T> | undefined, run: (input: T) => Promise<ConnectorResult<unknown>>) =>
    async (event: IpcMainInvokeEvent, payload?: unknown): Promise<ConnectorResult<unknown>> => {
      if (!active || !ports.verifySender(event)) return fail('DENIED');
      let input: T;
      if (schema === undefined) {
        if (payload !== undefined && payload !== null) return fail('INVALID_REQUEST');
        input = undefined as T;
      } else {
        const parsed = schema.safeParse(payload);
        if (!parsed.success) return fail('INVALID_REQUEST');
        input = parsed.data;
      }
      try {
        return await run(input);
      } catch {
        return fail('FAILED');
      }
    };
  const declaresCodeExecution = async (packageId: string, connectionId: string): Promise<boolean | undefined> => {
    const item = (await ports.gate.index.list()).find(
      (entry) => entry.packageId === packageId && entry.connectionId === connectionId
    );
    return item === undefined ? undefined : item.hasCodeExecution;
  };

  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.list,
    guarded<undefined>(undefined, async () => ({ ok: true, data: [...(await ports.gate.index.list())] }))
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.status,
    guarded(STATUS_REQUEST, async ({ packageId, connectionId, probe }) => {
      const status = await ports.setup.status(packageId, connectionId, { probe: probe === true });
      if (status === 'not-found') return fail('NOT_FOUND');
      if (status === 'not-connector') return fail('NOT_CONNECTOR');
      return { ok: true, data: status };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.revealAddon,
    guarded(CONNECTOR_REQUEST, async ({ packageId, connectionId }) => {
      const file = await ports.setup.addonPath(packageId, connectionId);
      if (file === undefined) return fail('NOT_FOUND');
      ports.reveal(file);
      return { ok: true, data: null };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.setSessionScripts,
    guarded(SET_SCRIPTS_REQUEST, async ({ conversationId, packageId, connectionId, allowed }) => {
      // Only an enabled connector that declares a code tool has this switch; anything else is not a connector here.
      const declares = await declaresCodeExecution(packageId, connectionId);
      if (declares === undefined) return fail('NOT_ENABLED');
      if (!declares) return fail('NOT_AVAILABLE');
      ports.gate.consent.setSessionCodeExecution(conversationId, `${packageId}:${connectionId}`, allowed);
      return { ok: true, data: { allowed } };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.getSessionScripts,
    guarded(GET_SCRIPTS_REQUEST, async ({ conversationId, packageId, connectionId }) => ({
      ok: true,
      data: { allowed: ports.gate.consent.sessionCodeExecution(conversationId, `${packageId}:${connectionId}`) },
    }))
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.connectCheck,
    guarded(CONNECTOR_REQUEST, async ({ packageId, connectionId }) => {
      const plan = await ports.connect.check(packageId, connectionId);
      if (plan === 'not-found') return fail('NOT_FOUND');
      if (plan === 'not-connector') return fail('NOT_CONNECTOR');
      return { ok: true, data: plan };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.connectStart,
    guarded(CONNECT_START_REQUEST, async ({ packageId, connectionId, planId }) => {
      const started = await ports.connect.start(packageId, connectionId, planId);
      if (started.ok === false) {
        if (started.error === 'not-found') return fail('NOT_FOUND');
        if (started.error === 'not-connector') return fail('NOT_CONNECTOR');
        return fail(started.error === 'busy' ? 'BUSY' : 'PLAN_EXPIRED');
      }
      return { ok: true, data: { runId: started.runId } };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.connectProgress,
    guarded(RUN_REQUEST, async ({ runId }) => {
      const state = ports.connect.progress(runId);
      return state === undefined ? fail('RUN_NOT_FOUND') : { ok: true, data: state };
    })
  );
  ports.ipcMain.handle(
    CONNECTOR_CHANNELS.connectCancel,
    guarded(RUN_REQUEST, async ({ runId }) =>
      ports.connect.cancel(runId) ? { ok: true, data: null } : fail('RUN_NOT_FOUND')
    )
  );
  return () => {
    active = false;
    for (const channel of Object.values(CONNECTOR_CHANNELS)) ports.ipcMain.removeHandler(channel);
  };
};
