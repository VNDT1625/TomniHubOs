/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Consent for connector tools (docs/platform/connectors-design.md sections 3.5 and 4.6, work item C4).
 *
 * - `read`: no extra question; the normal permission flow decides.
 * - `write`: asked once per conversation and tool, then remembered for that conversation only (in memory).
 * - `destructive`: asked on every call, never remembered, refused in automation.
 * - `code-execution`: refused unless the person turned on "Allow scripts" for this conversation, then asked on every
 *   call with the code shown. Never remembered, never auto-approved, refused in cron, workflow and other automation.
 *
 * The store keeps state in memory only. The session toggle therefore ends with the application and is never read
 * from disk, a renderer-supplied payload or a package. An automation run is marked by the code that starts it; a run
 * with no conversation id (sterile, or started outside a chat) has no toggle and is refused.
 */

import type { ConnectorToolClass } from '@/common/packages/adapter';

export type ConnectorRunContext = Readonly<{
  /** Main-derived conversation id of the run; empty when the run belongs to no conversation. */
  conversationId: string;
  /** True for a cron, workflow or other unattended run. */
  automation: boolean;
}>;

export type ConnectorCallFacts = Readonly<{
  /** Stable key of the connector: `<packageId>:<connectionId>`. */
  connectorKey: string;
  /** Bare tool name. */
  tool: string;
  toolClass: ConnectorToolClass;
}>;

export type ConnectorDecision =
  | Readonly<{ action: 'allow' }>
  | Readonly<{ action: 'deny'; reason: string }>
  | Readonly<{ action: 'ask'; reason: string; remember: 'conversation' | 'never' }>;

export type ConnectorConsentStore = Readonly<{
  setSessionCodeExecution: (conversationId: string, connectorKey: string, allowed: boolean) => void;
  sessionCodeExecution: (conversationId: string, connectorKey: string) => boolean;
  rememberWrite: (conversationId: string, connectorKey: string, tool: string) => void;
  writeRemembered: (conversationId: string, connectorKey: string, tool: string) => boolean;
  /** Marks a conversation whose current turn is unattended. Returns a function that ends the mark. */
  beginAutomationConversation: (conversationId: string) => () => void;
  automationConversation: (conversationId: string) => boolean;
  beginAutomationRun: (requestId: string) => () => void;
  automationRun: (requestId: string) => boolean;
  forgetConversation: (conversationId: string) => void;
}>;

const MAX_CONVERSATIONS = 512;
const MAX_WRITES_PER_CONVERSATION = 256;

const boundedSet = <T>(set: Set<T>, value: T, max: number): void => {
  set.delete(value);
  set.add(value);
  while (set.size > max) set.delete(set.values().next().value as T);
};

export const createConnectorConsentStore = (): ConnectorConsentStore => {
  /** conversation id -> connector keys whose scripts the person allowed for this conversation. */
  const scripts = new Map<string, Set<string>>();
  const writes = new Map<string, Set<string>>();
  /** Reference counts, so two overlapping marks for one id end only when both ended. */
  const automationConversations = new Map<string, number>();
  const automationRuns = new Map<string, number>();
  const touch = (map: Map<string, Set<string>>, id: string): Set<string> => {
    const existing = map.get(id) ?? new Set<string>();
    map.delete(id);
    map.set(id, existing);
    while (map.size > MAX_CONVERSATIONS) map.delete(map.keys().next().value as string);
    return existing;
  };
  const count = (map: Map<string, number>, id: string): (() => void) => {
    map.set(id, (map.get(id) ?? 0) + 1);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const left = (map.get(id) ?? 1) - 1;
      if (left <= 0) map.delete(id);
      else map.set(id, left);
    };
  };
  return {
    setSessionCodeExecution: (conversationId, connectorKey, allowed) => {
      if (conversationId === '') return;
      const keys = touch(scripts, conversationId);
      if (allowed) keys.add(connectorKey);
      else keys.delete(connectorKey);
    },
    sessionCodeExecution: (conversationId, connectorKey) => scripts.get(conversationId)?.has(connectorKey) === true,
    rememberWrite: (conversationId, connectorKey, tool) => {
      if (conversationId === '') return;
      boundedSet(touch(writes, conversationId), `${connectorKey}\u0000${tool}`, MAX_WRITES_PER_CONVERSATION);
    },
    writeRemembered: (conversationId, connectorKey, tool) =>
      writes.get(conversationId)?.has(`${connectorKey}\u0000${tool}`) === true,
    beginAutomationConversation: (conversationId) => count(automationConversations, conversationId),
    automationConversation: (conversationId) => (automationConversations.get(conversationId) ?? 0) > 0,
    beginAutomationRun: (requestId) => count(automationRuns, requestId),
    automationRun: (requestId) => (automationRuns.get(requestId) ?? 0) > 0,
    forgetConversation: (conversationId) => {
      scripts.delete(conversationId);
      writes.delete(conversationId);
    },
  };
};

/**
 * The decision for one call. `sessionScripts` and `writeRemembered` come from the store; `context.automation` is true
 * when the run or its conversation is marked unattended.
 */
export const decideConnectorToolCall = (
  facts: ConnectorCallFacts,
  context: ConnectorRunContext,
  state: Readonly<{ sessionScripts: boolean; writeRemembered: boolean }>
): ConnectorDecision => {
  switch (facts.toolClass) {
    case 'read':
      return { action: 'allow' };
    case 'write':
      return state.writeRemembered
        ? { action: 'allow' }
        : { action: 'ask', reason: `${facts.tool} changes data in the connected app.`, remember: 'conversation' };
    case 'destructive':
      if (context.automation) {
        return { action: 'deny', reason: `${facts.tool} is destructive and cannot run in an unattended run.` };
      }
      return { action: 'ask', reason: `${facts.tool} can delete or send data. Approve each call.`, remember: 'never' };
    case 'code-execution':
      if (context.automation) {
        return {
          action: 'deny',
          reason: `${facts.tool} runs code and cannot run from a scheduled task, workflow or other unattended run.`,
        };
      }
      if (context.conversationId === '') {
        return { action: 'deny', reason: `${facts.tool} runs code and needs a chat with "Allow scripts" turned on.` };
      }
      if (!state.sessionScripts) {
        return {
          action: 'deny',
          reason: `${facts.tool} runs code. Ask the person to turn on "Allow scripts" for this chat first.`,
        };
      }
      return {
        action: 'ask',
        reason: `${facts.tool} runs code as the user on this computer. Approve each call.`,
        remember: 'never',
      };
  }
};

const MAX_PREVIEW_CHARS = 4_000;
const CODE_FIELDS = ['code', 'script', 'python', 'source', 'command'] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/**
 * The text the person reads before approving: the code argument when there is one, otherwise the arguments as JSON.
 * Control characters are removed and the length is bounded; the caller redacts secrets before it shows the text.
 */
export const previewConnectorCall = (input: unknown): string => {
  const record =
    typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const field = CODE_FIELDS.find((name) => typeof record[name] === 'string');
  const text = field === undefined ? safeJson(input) : (record[field] as string);
  const clean = text.replaceAll(CONTROL, '');
  return clean.length > MAX_PREVIEW_CHARS
    ? `${clean.slice(0, MAX_PREVIEW_CHARS)}\n... (${clean.length - MAX_PREVIEW_CHARS} more characters)`
    : clean;
};

const safeJson = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
};

/**
 * The process-wide store. Code that starts unattended runs (cron, workflow) marks them here without needing the gate,
 * so a mark made before the gate is installed still counts.
 */
export const connectorConsentStore: ConnectorConsentStore = createConnectorConsentStore();
