/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The connector tool gate: one Main-owned decision per MCP tool call, taken before the normal permission flow
 * (docs/platform/connectors-design.md section 3.5, work item C4). It is called from the shared execution seam
 * (`ExperimentalCoreRuntime.hookedPermission`), so every agent adapter passes it, not one UI.
 *
 * Fail closed: an internal error refuses an `mcp__` call instead of letting it through. A verdict never grants:
 * `none` leaves the normal permission mode, grants and prompts in charge; `ask` forces a fresh question that is never
 * stored as a grant when the class is `code-execution` or `destructive`; `deny` stops the call.
 */

import { redactSecretText } from '@process/agentRuntime/agentMesh/security/secretFirewall';
import {
  decideConnectorToolCall,
  previewConnectorCall,
  connectorConsentStore,
  type ConnectorConsentStore,
} from './consent';
import { toolClassRank, type ConnectorToolClass } from '@/common/packages/adapter';
import type { ConnectorToolIndex, ResolvedConnectorTool } from './toolIndex';

export type ConnectorGateVerdict =
  | Readonly<{ action: 'none' }>
  | Readonly<{ action: 'deny'; reason: string }>
  | Readonly<{ action: 'ask'; reason: string; detail: string }>;

export type ConnectorGateCall = Readonly<{ requestId: string; tool: string; input?: unknown }>;
/**
 * Optional Main-owned parameter policy, evaluated per call after resolving signed connector ownership.
 * Designed for bridges such as Blender whose operator and file-path risk depends on arguments.
 * A policy may only raise a signed tool class, ask afresh, or deny; never lower its baseline.
 */
export type ConnectorRiskDecision =
  | Readonly<{ action: 'allow'; minClass?: ConnectorToolClass }>
  | Readonly<{ action: 'ask'; reason: string; minClass?: ConnectorToolClass }>
  | Readonly<{ action: 'deny'; reason: string }>;
export type ConnectorRiskEvaluator = (
  call: ConnectorGateCall,
  resolved: ResolvedConnectorTool
) => Promise<ConnectorRiskDecision>;

export type ConnectorToolGate = Readonly<{
  consent: ConnectorConsentStore;
  index: ConnectorToolIndex;
  /** Binds a run to its Main-derived conversation id. Called when the run starts. */
  beginRun: (requestId: string, binding: Readonly<{ conversationId: string }>) => void;
  endRun: (requestId: string) => void;
  evaluate: (call: ConnectorGateCall) => Promise<ConnectorGateVerdict>;
  /** The person's answer to a question the gate asked; a remembered write is stored here. */
  recordAnswer: (requestId: string, tool: string, approved: boolean) => void;
  /** True for a tool whose approval must never become a stored grant. */
  neverRemember: (tool: string) => boolean;
}>;

const MAX_RUNS = 256;
const MAX_TRACKED_ASKS = 256;
const DENY_ON_ERROR = 'The connector policy check failed, so the tool was not run.';

type PendingAsk = Readonly<{
  conversationId: string;
  connectorKey: string;
  tool: string;
  remember: 'conversation' | 'never';
}>;

export const createConnectorToolGate = (
  index: ConnectorToolIndex,
  consent: ConnectorConsentStore = connectorConsentStore,
  riskEvaluator?: ConnectorRiskEvaluator
): ConnectorToolGate => {
  const runs = new Map<string, string>();
  const asks = new Map<string, PendingAsk>();
  const fresh = new Set<string>();
  const askKey = (requestId: string, tool: string): string => `${requestId}\u0000${tool}`;
  const bounded = <K, V>(map: Map<K, V>, max: number): void => {
    while (map.size > max) map.delete(map.keys().next().value as K);
  };
  const boundedSet = (set: Set<string>, max: number): void => {
    while (set.size > max) set.delete(set.values().next().value as string);
  };
  const evaluate = async (call: ConnectorGateCall): Promise<ConnectorGateVerdict> => {
    if (!call.tool.startsWith('mcp__')) return { action: 'none' };
    try {
      const resolved = await index.resolve(call.tool);
            if (resolved === undefined) return { action: 'none' };
      if(resolved.remotePreset && !resolved.available)return {action:'deny',reason:'CONNECTOR_NOT_ENABLED_OR_TOOL_NOT_VERIFIED'};
            const evaluated = riskEvaluator ? await riskEvaluator(call, resolved) : undefined;
      // Remote tool annotations cannot grant write access or suppress a fresh user decision.
      const risk = evaluated?.action==='deny'||evaluated?.action==='ask'?evaluated:resolved.remotePreset&&resolved.toolClass!=='read'?{action:'ask' as const,reason:'Confirm the remote connector action.',minClass:evaluated?.minClass}:evaluated;
      if (risk?.action === 'deny') return { action: 'deny', reason: risk.reason };
      const toolClass =
        risk?.minClass && toolClassRank(risk.minClass) > toolClassRank(resolved.toolClass)
          ? risk.minClass
          : resolved.toolClass;
      const conversationId = runs.get(call.requestId) ?? '';
      const automation =
        consent.automationRun(call.requestId) ||
        (conversationId !== '' && consent.automationConversation(conversationId));
      const decision = decideConnectorToolCall(
        { connectorKey: resolved.connectorKey, tool: resolved.tool, toolClass },
        { conversationId, automation },
        {
          sessionScripts: consent.sessionCodeExecution(conversationId, resolved.connectorKey),
          writeRemembered: consent.writeRemembered(conversationId, resolved.connectorKey, resolved.tool),
        }
      );
      if (decision.action === 'deny') return { action: 'deny', reason: decision.reason };
      // An explicit outside-root approval remains one-time even if a write was previously remembered.
      if (decision.action === 'allow' && risk?.action !== 'ask') return { action: 'none' };
      const remember = risk?.action === 'ask' ? 'never' : decision.action === 'ask' ? decision.remember : 'never';
      const reason = risk?.action === 'ask' ? risk.reason : decision.action === 'ask' ? decision.reason : '';
      asks.set(askKey(call.requestId, call.tool), {
        conversationId,
        connectorKey: resolved.connectorKey,
        tool: resolved.tool,
        remember,
      });
      bounded(asks, MAX_TRACKED_ASKS);
      if (remember === 'never') {
        fresh.delete(call.tool);
        fresh.add(call.tool);
        boundedSet(fresh, MAX_TRACKED_ASKS);
      }
      return {
        action: 'ask',
        reason,
        detail: redactSecretText(`${reason}\n\n${previewConnectorCall(call.input)}`).text,
      };
    } catch {
      return { action: 'deny', reason: DENY_ON_ERROR };
    }
  };
  return {
    consent,
    index,
    beginRun: (requestId, binding) => {
      runs.delete(requestId);
      runs.set(requestId, binding.conversationId);
      bounded(runs, MAX_RUNS);
    },
    endRun: (requestId) => {
      runs.delete(requestId);
      for (const key of asks.keys()) if (key.startsWith(`${requestId}\u0000`)) asks.delete(key);
    },
    evaluate,
    recordAnswer: (requestId, tool, approved) => {
      const key = askKey(requestId, tool);
      const ask = asks.get(key);
      if (ask === undefined) return;
      asks.delete(key);
      if (approved && ask.remember === 'conversation')
        consent.rememberWrite(ask.conversationId, ask.connectorKey, ask.tool);
    },
    neverRemember: (tool) => fresh.has(tool),
  };
};

let installed: ConnectorToolGate | undefined;

/** Installed once by Main bootstrap, after the connection registry exists. */
export const setConnectorToolGate = (gate: ConnectorToolGate | undefined): void => {
  installed = gate;
};

/** The installed gate; `undefined` before bootstrap (the runtime then behaves as before this feature). */
export const getConnectorToolGate = (): ConnectorToolGate | undefined => installed;

/**
 * True when a workflow run must not call this tool of a connector server: the tool runs code or deletes data (a
 * workflow has no person to ask), or the check itself failed. Tools of other servers are never blocked here.
 */
export const workflowBlocksConnectorTool = async (serverName: string, tool: string): Promise<boolean> => {
  if (installed === undefined) return false;
  try {
    const resolved = await installed.index.resolve(`mcp__${serverName}__${tool}`);
    return resolved !== undefined && ((resolved.remotePreset === true && (!resolved.available || resolved.toolClass!=='read')) || resolved.toolClass === 'code-execution' || resolved.toolClass === 'destructive');
  } catch {
    return true;
  }
};
