/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared "agent chat" service — lets background AI surfaces run on either an
 * API-key provider model OR a CLI agent (Claude Code, Codex, Gemini CLI…),
 * selected by an opaque `model` string (`cli:<agentId>` → CLI agent).
 *
 * Public surface:
 *  - {@link withCliAgent} — wrap an `AgentChat` (browser/editor runner style).
 *  - {@link runAgentChatMessages} — one-shot helper for the bridges that call a
 *    flat `(model, messages) => Promise<string>` (Studio, IDE, Make Video,
 *    Testing, Monitor, Company). Routes CLI ids to the driver and delegates
 *    provider ids to the injected provider runner.
 *  - {@link isCliModelId} / {@link makeCliModelId} / {@link parseCliModelId} —
 *    the model-id encoding helpers.
 *
 * Process boundary: Main-process (Node.js) modules. No DOM APIs.
 */

export { CLI_MODEL_PREFIX, isCliModelId, makeCliModelId, parseCliModelId } from './cliModelId';
export { withCliAgent, __resetSharedCliDriver } from './cliAgentChat';
export { createCliAgentDriver, flattenMessagesToPrompt } from './cliAgentDriver';
export { createDirectCliAgentDriver, resolveDirectCliWorkspace } from './directCliAgent';
export { normalizeChatMessagesForMarkdown } from './markdownMessageNormalizer';

export * from './durability';

export * from './attachments';
export * from './permission';
export type { CliAgentDriver, CliAgentDriverDeps, CliConversationHandle, TurnSignal } from './cliAgentDriver';
export type { DirectCliAgentDriver, DirectCliAgentDriverDeps, DirectCliExecutionContext } from './directCliAgent';
export type { MarkdownMessageNormalizerDeps } from './markdownMessageNormalizer';

import type { AgentChat, ChatMessageInput } from './types';
import { withCliAgent } from './cliAgentChat';
import type { DirectCliExecutionContext } from './directCliAgent';
import type {
  ProviderExecutionBroker,
  ProviderMediaExecutionRequest,
  ProviderMediaExecutionResult,
} from '@process/services/security/providerExecution/providerExecutionBroker';

let sharedProviderExecutionBroker: ProviderExecutionBroker | undefined;

/** Main composition supplies the one account-bound provider egress authority. */
export const configureProviderChatBroker = (broker: ProviderExecutionBroker): void => {
  sharedProviderExecutionBroker = broker;
};

/** Main-only media egress through the same account-bound provider broker. */
export async function executeExactProviderMedia(
  request: ProviderMediaExecutionRequest
): Promise<ProviderMediaExecutionResult> {
  if (!sharedProviderExecutionBroker) throw new Error('PROVIDER_EXECUTION_BROKER_REQUIRED');
  return sharedProviderExecutionBroker.executeMedia(request);
}

/** A flat completion call shared by the non-runner bridges. */
export type FlatChat = (model: string, messages: ChatMessageInput[], signal?: AbortSignal) => Promise<string>;
export type { AgentChat, ChatContent, ChatMessageInput } from './types';

/** Main-only image generation using the exact same account-bound provider broker. */
export async function generateExactProviderImage(model:string,prompt:string,signal:AbortSignal):Promise<Buffer>{
  if(!sharedProviderExecutionBroker)throw Error('PROVIDER_EXECUTION_BROKER_REQUIRED');
  const result=await sharedProviderExecutionBroker.execute({model,messages:[{role:'user',content:prompt}],signal,requireExactModel:true,imageGeneration:true});
  if(!result.imagePng)throw Error('PROVIDER_EXECUTION_RESPONSE_INVALID');
  return result.imagePng;
}

/** Creates a Hub-owned provider chat target from an injected Main-only broker. */
/** Harnesses must not silently substitute a different provider/model. */
export const createExactProviderChat = (): AgentChat => async ({ model, messages, signal }) => {
  if (!sharedProviderExecutionBroker) throw new Error('PROVIDER_EXECUTION_BROKER_REQUIRED');
  return (await sharedProviderExecutionBroker.execute({ model, messages, signal, requireExactModel: true })).content;
};

export const createProviderChat =
  (broker?: ProviderExecutionBroker): AgentChat =>
  async ({ model, messages, signal }) => {
    const activeBroker = broker ?? sharedProviderExecutionBroker;
    if (!activeBroker) throw new Error('PROVIDER_EXECUTION_BROKER_REQUIRED');
    return (await activeBroker.execute({ model, messages, signal })).content;
  };

/**
 * One-shot helper for bridges that expose a flat `(model, messages)` chat. It
 * adapts the flat provider runner into an {@link AgentChat}, wraps it with CLI
 * routing, and invokes it once. CLI model ids (`cli:<agentId>`) are driven via
 * a CLI agent; all other ids fall through to `providerRun` unchanged.
 *
 * @param providerRun The surface's existing provider-backed flat chat.
 * @param model       The selected model id (provider model name or `cli:<id>`).
 * @param messages    The conversation messages for this single turn.
 * @param signal      Optional cancellation signal.
 */
export const runAgentChatMessages = (
  providerRun: FlatChat,
  model: string,
  messages: ChatMessageInput[],
  signal?: AbortSignal,
  context?: DirectCliExecutionContext
): Promise<string> => {
  const adapted: AgentChat = ({ model: m, messages: msgs, signal: s }) => providerRun(m, msgs as ChatMessageInput[], s);
  return withCliAgent(adapted, undefined, context)({ model, messages, signal });
};
