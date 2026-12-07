import { createHash, randomUUID } from 'node:crypto';
import { providerHttpFailure, type PublicProviderFailure } from '@/common/models/providerExecutionError';
import { isClaudeLinkedCandidate } from '@/common/models/providerAlternativeRoutes';
import { consumeProviderTextStream } from './providerTextStream';
import { extractProviderPng } from './providerImageResponse';
import { buildProviderMediaWireRequest, type ProviderMediaInput, type ProviderMediaWireRequest } from './providerMediaPayload';
import { supportsProviderMediaModel, type ProviderMediaKind, type ProviderMediaRoute } from './providerMediaProtocol';
import {
  executeCopilotChat,
  listCopilotModels,
  validateCopilotModelRequest,
  type CopilotSdkBinding,
} from './githubCopilotSdk';
import { GITLAB_DUO_MESSAGES, isGitLabDuoModel, mintGitLabDuoAccess } from './gitlabDuoOAuthClient';
import { exchangeQoderServiceToken, requireQoderServiceBinding } from './qoderServiceAccount';
import { codeBuddyKeyLane, requireCodeBuddyKeyBinding, codeBuddyKeyHeaders } from './codeBuddyApiKey';
import {
  isGoogleProjectId,
  isCopilotSdkAccountId,
  matchesOAuthProviderBinding,
  oauthPresetForAccount,
} from '@/common/models/providerOAuthCatalog';
import http from 'node:http';
import https from 'node:https';

import type { IProvider } from '@/common/config/storage';
import { isQualifiedGatewayModelId, parseGatewayModelId } from '@/common/models/gatewayModelId';
import type { FoundationTrustRuntime } from '@process/foundation/runKernel';
import type { IProviderStore } from '@process/services/tomnyProviderStore';
import {
  ProviderDestinationAuthorityError,
  resolveProviderModelListDestination,
  resolveChatDestination,
  type ProviderDestinationAdmission,
  type ProviderDestinationAuthority,
} from '@process/services/security/providerExecution/providerDestinationAuthority';
import {
  assertProviderDiscoveryDestination,
  createPinnedProviderDiscoveryFetch,
  type ProviderDnsLookup,
} from '@process/services/security/providerDiscovery/providerDiscoveryBridge';
import type { ChatMessageInput } from '@process/services/agentChat/types';
import type { TomnyHostedModelSource, TomnyHostedMessage } from '@process/services/tomnyHostedModelSource';
import { createSemanticEgressGuard, type SemanticEgressGuard } from '@process/services/security/semanticEgressGuard';
import type {
  ProviderDiscoveryReceipt,
  SemanticEgressAuditSink,
} from '@process/services/security/semanticEgressAuditSink';

const PROVIDER_EXECUTION_ORIGIN = 'tomny://provider-execution';
const TOMNY_HOSTED_MODEL_PREFIX = 'tomny-hosted:';
const PROVIDER_EXECUTION_TIMEOUT_MS = 90_000;
const MAX_PROVIDER_REQUEST_BYTES = 1_048_576;
const MAX_PROVIDER_RESPONSE_BYTES = 1_048_576;
const MAX_PROVIDER_VIDEO_BYTES = 100 * 1024 * 1024;

export type ProviderExecutionBrokerErrorCode =
  | 'PROVIDER_EXECUTION_ABORTED'
  | 'PROVIDER_EXECUTION_DENIED'
  | 'PROVIDER_EXECUTION_INVALID_DESTINATION'
  | 'PROVIDER_EXECUTION_REQUEST_TOO_LARGE'
  | 'PROVIDER_EXECUTION_RESPONSE_TOO_LARGE'
  | 'PROVIDER_EXECUTION_NETWORK_FAILED'
  | 'PROVIDER_EXECUTION_TIMEOUT'
  | 'PROVIDER_EXECUTION_RESPONSE_INVALID'
  | 'PROVIDER_EXECUTION_UNAVAILABLE'
  | 'TOM_INSUFFICIENT_BALANCE'
  | Extract<PublicProviderFailure, `PROVIDER_EXECUTION_${string}`>;

/** Only this stable, redacted error can cross a provider execution boundary. */
export class ProviderExecutionBrokerError extends Error {
  public constructor(
    public readonly code: ProviderExecutionBrokerErrorCode,
    public readonly upstreamStatus?: number,
    public readonly details?: Readonly<{ balanceTOM?: number; estimatedPriceTOM?: number }>
  ) {
    super(code);
    this.name = 'ProviderExecutionBrokerError';
  }
}

export type ProviderExecutionRequest = Readonly<{
  model: string;
  messages: readonly ChatMessageInput[];
  signal?: AbortSignal;
  /** Scoped external consumers may not substitute another model. */
  requireExactModel?: boolean;
  /** Main-owned explicit smoke test; never a renderer-controlled payload override. */
    modelTest?: true;
  /** Main-only image completion lane; exact model and saved destination required. */
  imageGeneration?: true;
    onTextDelta?: (text: string) => Promise<void>;
  onThinkingDelta?: (text: string) => Promise<void>;
}>;

/** Provider secret values never occur in this result or its evidence reference. */
export type ProviderExecutionUsage = Readonly<{
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cached_tokens?: number;
  reasoning_tokens?: number;
}>;
export type ProviderExecutionResult = Readonly<{
  content: string;
  evidenceRef: string;
  /** Stable provider catalog identity; never contains the provider credential. */
    providerId: string;
  imagePng?: Buffer;
  usage?: ProviderExecutionUsage;
}>;

/** Main-only media egress. The model is always a provider-qualified exact model ID. */
export type ProviderMediaExecutionRequest = Readonly<
  Omit<ProviderMediaInput, 'modelId'> & {
    model: string;
    signal?: AbortSignal;
  }
>;

export type ProviderMediaConsentRequest = Readonly<{
  kind: ProviderMediaKind;
  providerName: string;
  model: string;
  destination: string;
  textCharacters?: number;
  promptCharacters?: number;
  audioBytes?: number;
  imageBytes?: number;
  durationSeconds?: number;
}>;

export type ProviderMediaExecutionResult = Readonly<{
  providerId: string;
  model: string;
  kind: ProviderMediaKind;
  platform: string;
  evidenceRef: string;
  mediaBytes?: Buffer;
  contentType?: string;
  text?: string;
  url?: string;
}>;

/** Main-owned credential and matching quota project, obtained from one OAuth registration. */
export type ProviderCredentialResolution = string | Readonly<{ credential: string; googleQuotaProject?: string }>;

export type ProviderExecutionBrokerOptions = Readonly<{
  trustRuntime: FoundationTrustRuntime;
  providerStore: Pick<IProviderStore, 'list' | 'get'>;
  /** Missing authority deliberately keeps dynamic BYOK egress disabled. */
  destinationAuthority?: ProviderDestinationAuthority;
  /** Main-owned online-session resolver. A renderer identity is never accepted. */
  actorId: () => string;
  /** Main-owned cache scope; omitted scope disables verdict reuse. */
  semanticCacheScope?: (
    input: Readonly<{ accountId: string; destination: string }>
  ) => Readonly<{ workspaceId: string; vaultRevision: string }> | undefined;
  dnsLookup?: ProviderDnsLookup;
  newId?: () => string;
  /** Local semantic inspection has no Trust authority and fails closed for gray-zone payloads when unavailable. */
  semanticEgressGuard?: SemanticEgressGuard;
  semanticModelVersion?: string;
  /** Missing or unwritable durable classification evidence denies egress before final Trust. */
  semanticEgressAuditSink?: SemanticEgressAuditSink;
  /** Main-only per-request confirmation; absence or rejection denies media egress. */
  requestMediaConsent?: (request: ProviderMediaConsentRequest) => Promise<boolean>;
  /** Main-only credential resolver; OAuth providers never expose tokens through IProvider.api_key. */
  resolveProviderCredential?: (provider: IProvider) => Promise<ProviderCredentialResolution | undefined>;
  /** Optional Main-only Cloud v1 lane; never passed to Renderer. */
  hostedModelSource?: TomnyHostedModelSource;
  hostedModelBaseUrl?: string;
  resolveHostedModelSelection?: () => Promise<string | undefined>;
  /** Only the deployment-bound Claude billing route may receive the Main session credential. */
  resolveClaudeLinkedCredential?: (provider: IProvider) => string | undefined;
  timeoutMs?: number;
  discoveryReceipt?: (receipt: ProviderDiscoveryReceipt) => Promise<void>;
  copilot?: Readonly<{ execute: typeof executeCopilotChat; listModels: typeof listCopilotModels }>;
        resolveCopilotSdkBinding?: (provider: IProvider) => Promise<CopilotSdkBinding | undefined>;
  /** Main-only seam for bounded xAI video artifact download; production uses the pinned HTTPS transport. */
  downloadXaiVideo?: (
    url: string,
    signal: AbortSignal,
            timeoutMs: number,
    maxOutputBytes: number
  ) => Promise<Readonly<{ mediaBytes: Buffer; contentType: string }>>;
}>;

type SelectedProvider = Readonly<{ providerId: string; model: string }>;
type ProviderHttpResponse = Readonly<{ status: number; body: string; bodyBytes?: Buffer; headers?: Record<string, string> }>;
const isCopilotOAuth = (p: IProvider): boolean =>
  matchesOAuthProviderBinding(p) && oauthPresetForAccount(p.id)?.id === 'github';

const byteLength = (value: string): number => Buffer.byteLength(value, 'utf8');
const nonNegativeCount = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined;

const nestedUsageCount = (
  usage: Record<string, unknown> | undefined,
  keys: readonly string[],
  field: string
): number | undefined => {
  for (const key of keys) {
    const detail = usage?.[key];
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) continue;
    const count = nonNegativeCount((detail as Record<string, unknown>)[field]);
    if (count !== undefined) return count;
  }
  return undefined;
};

const firstProviderApiKey = (apiKeys: string): string =>
  apiKeys
    .split(/[,\n]/u)
    .map((key) => key.trim())
    .find(Boolean) ?? '';

const isClinePass = (provider: IProvider): boolean =>
  provider.platform === 'cline-pass' &&
  provider.base_url.replace(/\/+$/u, '') === 'https://api.cline.bot/api/v1' &&
  !provider.is_full_url;
const isGitLabDuoOAuth = (p: IProvider): boolean =>
  matchesOAuthProviderBinding(p) && oauthPresetForAccount(p.id)?.id === 'gitlab';
const isProviderModelEnabled = (provider: IProvider, model: string): boolean =>
  provider.model_enabled?.[model] !== false &&
  (!isClinePass(provider) || /^cline-pass\/[A-Za-z0-9._-]+$/u.test(model)) &&
  (!isGitLabDuoOAuth(provider) || isGitLabDuoModel(model));

const isUsableProvider = (provider: IProvider): boolean =>
  provider.enabled !== false &&
  (provider.auth_type === 'oauth' || Boolean(provider.api_key)) &&
  Boolean(provider.base_url) &&
  Array.isArray(provider.models) &&
  provider.models.length > 0;

const toTomnyHostedMessages = (messages: readonly ChatMessageInput[]): readonly TomnyHostedMessage[] => {
  if (messages.length < 1 || messages.length > 64) {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
  }
  return messages.map((message) => {
    if (!['system', 'user', 'assistant'].includes(message.role)) {
      throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
    }
    let content: string;
    if (typeof message.content === 'string') {
      content = message.content;
    } else {
      if (message.content.some((part) => part.type !== 'text')) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      }
      content = message.content.map((part) => part.type === 'text' ? part.text : '').join('');
    }
    if (!content.trim() || content.length > 100_000) {
      throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
    }
    return { role: message.role as TomnyHostedMessage['role'], content };
  });
};

const selectProvider = (
  providers: readonly IProvider[],
  requestedModel: string,
  requireExactModel = false
): SelectedProvider | undefined => {
  const usable = providers.filter(isUsableProvider);
  if (isQualifiedGatewayModelId(requestedModel)) {
    const route = parseGatewayModelId(requestedModel);
    if (!route) return undefined;
    const provider = usable.find(
      (item) =>
        item.id === route.providerId && item.models.includes(route.model) && isProviderModelEnabled(item, route.model)
    );
    return provider ? { providerId: provider.id, model: route.model } : undefined;
  }
  const owner = usable.find(
    (provider) =>
      !isClaudeLinkedCandidate(provider) &&
      !isCopilotSdkAccountId(provider.id) &&
      provider.models.includes(requestedModel) &&
      isProviderModelEnabled(provider, requestedModel)
  );
  if (owner) return { providerId: owner.id, model: requestedModel };
  if (requireExactModel) return undefined;
  for (const provider of usable) {
    if (isClaudeLinkedCandidate(provider) || isCopilotSdkAccountId(provider.id)) continue; // Never silently select a linked billing or local SDK account.
    const fallback = provider.models.find((model) => isProviderModelEnabled(provider, model));
    if (fallback) return { providerId: provider.id, model: fallback };
  }
  return undefined;
};

const resolveProviderChatUrl = (provider: IProvider): string => {
  return resolveChatDestination({
    endpoint: provider.base_url,
    isFullUrl: provider.is_full_url === true,
    platform: provider.platform,
  });
};

const messageText = (content: ChatMessageInput['content']): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
};

const formatAnthropicPayload = (model: string, messages: readonly ChatMessageInput[]): Record<string, unknown> => {
  let systemPrompt: string | undefined;
  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const msg of messages) {
    const role = msg.role.toLowerCase();
    const text = messageText(msg.content);
    if (role === 'system') {
      systemPrompt = systemPrompt ? `${systemPrompt}\n\n${text}` : text;
    } else {
      const normalizedRole: 'user' | 'assistant' = role === 'assistant' ? 'assistant' : 'user';
      const last = anthropicMessages[anthropicMessages.length - 1];
      if (last && last.role === normalizedRole) {
        last.content += `\n\n${text}`;
      } else {
        anthropicMessages.push({ role: normalizedRole, content: text });
      }
    }
  }

  if (anthropicMessages.length === 0 || anthropicMessages[0].role !== 'user') {
    anthropicMessages.unshift({ role: 'user', content: 'Hello' });
  }

  return {
    model,
    max_tokens: 4096,
    messages: anthropicMessages,
    ...(systemPrompt ? { system: systemPrompt } : {}),
  };
};

const formatGeminiPayload = (model: string, messages: readonly ChatMessageInput[]): Record<string, unknown> => {
  const contents = messages.map((msg) => ({
    role: msg.role.toLowerCase() === 'assistant' ? 'model' : 'user',
    parts: [{ text: messageText(msg.content) }],
  }));
  return {
    model,
    contents,
  };
};

const isChatGPTOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) && oauthPresetForAccount(provider.id)?.id === 'chatgpt';
const isCodexOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) && oauthPresetForAccount(provider.id)?.id === 'codex';

/** Read the granted account catalog; never invent aliases or infer entitlement from static lists. */
export const codexCatalogRows = (payload: Record<string, unknown>): unknown =>
  Array.isArray(payload.models) ? payload.models : payload.data;
export const codexCatalogModelId = (record: Record<string, unknown>): string | undefined => {
  if (record.visibility !== undefined && record.visibility !== 'list') return undefined;
  const id = typeof record.slug === 'string' ? record.slug : record.id;
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(id) ? id : undefined;
};
const isCodeBuddyOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) &&
  ['codebuddy-cn', 'codebuddy-intl'].includes(oauthPresetForAccount(provider.id)?.id ?? '');
const isGrokCliOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) && oauthPresetForAccount(provider.id)?.id === 'grok-cli';
const isGeminiOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) && oauthPresetForAccount(provider.id)?.id === 'gemini-api';
const isMiniMaxOAuth = (provider: IProvider): boolean =>
  matchesOAuthProviderBinding(provider) &&
  ['minimax-code', 'minimax-code-global'].includes(oauthPresetForAccount(provider.id)?.id ?? '');
const googleProject = (value?: string): string => {
  const project = value?.trim() ?? '';
  if (!isGoogleProjectId(project)) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
  return project;
};
const formatGeminiOAuthPayload = (messages: readonly ChatMessageInput[]): Record<string, unknown> => {
  const system = messages
    .filter((m) => m.role.toLowerCase() === 'system')
    .map((m) => messageText(m.content))
    .join('\n');
  const contents = messages
    .filter((m) => m.role.toLowerCase() !== 'system')
    .map((m) => ({
      role: m.role.toLowerCase() === 'assistant' ? 'model' : 'user',
      parts: [{ text: messageText(m.content) }],
    }));
  return { contents, ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}) };
};
export const formatProviderPayload = (
  provider: IProvider,
  model: string,
  messages: readonly ChatMessageInput[]
): Record<string, unknown> => {
  const platform = provider.platform?.toLowerCase();
  if (isClaudeLinkedCandidate(provider)) {
    if (
      messages.some(
        (m) =>
          !['system', 'user', 'assistant'].includes(m.role) ||
          (typeof m.content !== 'string' &&
            (!Array.isArray(m.content) || m.content.some((part) => part.type !== 'text')))
      )
    )
      throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
    return {
      model,
      messages: messages.map((m) => ({ role: m.role, content: messageText(m.content) })),
      max_tokens: 4096,
      stream: false,
    };
  }
  if (isCodexOAuth(provider)) {
    if (
      messages.some(
        (m) =>
          !['system', 'developer', 'user', 'assistant'].includes(m.role) ||
          (typeof m.content !== 'string' &&
            (!Array.isArray(m.content) || m.content.some((part) => part.type !== 'text')))
      )
    )
      throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
    const instructions = messages
      .filter((m) => m.role === 'system' || m.role === 'developer')
      .map((m) => messageText(m.content))
      .join('\n\n');
    return {
      model,
      instructions: instructions || 'You are a helpful assistant.',
      input: messages
        .filter((m) => m.role !== 'system' && m.role !== 'developer')
        .map((m) => ({
          type: 'message',
          role: m.role,
          content: [{ type: m.role === 'assistant' ? 'output_text' : 'input_text', text: messageText(m.content) }],
        })),
      store: false,
      stream: true,
    };
  }
  if (isChatGPTOAuth(provider) || isGrokCliOAuth(provider))
    return {
      model,
      input: messages.map((m) => ({
        role: m.role.toLowerCase() === 'system' ? 'developer' : m.role,
        content: messageText(m.content),
      })),
      store: false,
      stream: true,
    };
  if (platform === 'anthropic' || isMiniMaxOAuth(provider) || isGitLabDuoOAuth(provider)) {
    return formatAnthropicPayload(model, messages);
  }
  if (isGeminiOAuth(provider)) return formatGeminiOAuthPayload(messages);
  if (platform === 'gemini' || platform === 'gemini-vertex-ai') {
    return formatGeminiPayload(model, messages);
  }
  return isResponsesEndpoint(provider) ? { model, input: messages, stream: false } : { model, messages, stream: false };
};

export const buildProviderHeaders = (provider: IProvider, apiKey: string, body: string, googleQuotaProject?: string): Record<string, string> => {
  const platform = provider.platform?.toLowerCase();
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'content-length': String(byteLength(body)),
  };
  if (codeBuddyKeyLane(provider.platform)) return { ...headers, ...codeBuddyKeyHeaders(provider, apiKey) };
  if (isMiniMaxOAuth(provider)) {
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (platform === 'anthropic') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (isGeminiOAuth(provider)) {
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    headers['x-goog-user-project'] = googleProject(googleQuotaProject);
  } else if (platform === 'gemini' || platform === 'gemini-vertex-ai') {
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else {
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  }
  if (provider.base_url.replace(/\/+$/u, '') === 'https://api.cline.bot/api/v1')
    headers['X-Response-Format'] = 'openai';
  return headers;
};

const isResponsesEndpoint = (provider: IProvider): boolean => provider.base_url.trim().endsWith('/responses');

const extractResponseContent = (parsed: Record<string, unknown>): string | undefined => {
  const output = parsed.output;
  if (!Array.isArray(output)) return undefined;
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const content = (item as Record<string, unknown>).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const text = (part as Record<string, unknown>).text;
      if (typeof text === 'string') chunks.push(text);
    }
  }
  return chunks.length > 0 ? chunks.join('') : undefined;
};
const isIpv6 = (address: string): boolean => address.includes(':');

const assertNotAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_ABORTED');
};

/**
 * Opens one post body only after destination validation. DNS is pinned to the
 * address inspected for this request; Node transport never follows redirects.
 */
const postPinnedProviderRequest = async (
  urlValue: string,
  headers: Record<string, string>,
  body: string | Buffer | undefined,
  signal: AbortSignal,
  timeoutMs: number,
  resolveDns: ProviderDnsLookup | undefined,
  onTextDelta?: (text: string) => Promise<void>,
    preserveRawResponse = false,
    onThinkingDelta?: (text: string) => Promise<void>,
  maxResponseBytes=MAX_PROVIDER_RESPONSE_BYTES,
  method: 'POST' | 'GET' = 'POST'
): Promise<ProviderHttpResponse> => {
  const destination = await assertProviderDiscoveryDestination(urlValue, resolveDns);
  assertNotAborted(signal);
  const address = destination.addresses[0];
  if (!address) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
  const transport = destination.url.protocol === 'https:' ? https : http;

  return new Promise<ProviderHttpResponse>((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    const request = transport.request(
      {
        protocol: destination.url.protocol,
        hostname: destination.url.hostname.replace(/^\[|\]$/gu, ''),
        port: destination.url.port || undefined,
        path: `${destination.url.pathname}${destination.url.search}`,
        method,
        headers,
        // Node may request an array of addresses for automatic family selection.
        // Return only the validated address; never resolve the hostname again.
        lookup: (_hostname, lookupOptions, callback) => {
          const family = isIpv6(address) ? 6 : 4;
          if (typeof lookupOptions === 'object' && lookupOptions.all) callback(null, [{ address, family }]);
          else callback(null, address, family);
        },
      },
      (response) => {
        const encoding = String(response.headers['content-encoding'] ?? 'identity');
        if (preserveRawResponse && encoding !== 'identity') {
          response.destroy();
          settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID')));
          return;
        }
        const expectedLength = Number(response.headers['content-length']);
        if (Number.isFinite(expectedLength) && expectedLength > maxResponseBytes) {
          response.destroy();
          settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_TOO_LARGE')));
          return;
        }
        if (
          !preserveRawResponse &&
          (response.statusCode ?? 502) >= 200 &&
          (response.statusCode ?? 502) < 300 &&
          String(response.headers['content-type'] ?? '').includes('text/event-stream')
        ) {
          void consumeProviderTextStream(response, onTextDelta, signal, MAX_PROVIDER_RESPONSE_BYTES, onThinkingDelta)
            .then((body) => settle(() => resolve({ status: response.statusCode ?? 502, body })))
            .catch((error) => {
              response.destroy();
              const codes: Record<string, ProviderExecutionBrokerErrorCode> = {
                PROVIDER_STREAM_INCOMPLETE: 'PROVIDER_EXECUTION_STREAM_INCOMPLETE',
                PROVIDER_STREAM_TOOL_UNSUPPORTED: 'PROVIDER_EXECUTION_STREAM_UNSUPPORTED',
                PROVIDER_STREAM_FAILED: 'PROVIDER_EXECUTION_STREAM_FAILED',
                PROVIDER_STREAM_TOO_LARGE: 'PROVIDER_EXECUTION_RESPONSE_TOO_LARGE',
                PROVIDER_STREAM_ABORTED: 'PROVIDER_EXECUTION_ABORTED',
              };
              const code =
                error instanceof Error && Object.hasOwn(codes, error.message)
                  ? codes[error.message]
                  : 'PROVIDER_EXECUTION_RESPONSE_INVALID';
              settle(() => reject(new ProviderExecutionBrokerError(code)));
            });
          return;
        }
        if (
          !preserveRawResponse &&
          onTextDelta &&
          (response.statusCode ?? 502) >= 200 &&
          (response.statusCode ?? 502) < 300
        ) {
          response.destroy();
          settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID')));
          return;
        }
        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        response.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > maxResponseBytes) {
            response.destroy();
            settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_TOO_LARGE')));
            return;
          }
          chunks.push(chunk);
        });
        response.once('error', () =>
          settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_NETWORK_FAILED')))
        );
        response.once('end', () => {
          const rawHeaders: Record<string, string> = {};
          if (preserveRawResponse)
            for (const [key, value] of Object.entries(response.headers)) {
              if (
                value !== undefined &&
                ![
                  'set-cookie',
                  'content-length',
                  'content-encoding',
                  'connection',
                  'transfer-encoding',
                  'authorization',
                ].includes(key.toLowerCase())
              )
                rawHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
            }
          settle(() =>
            resolve({
              status: response.statusCode ?? 502,
              body: Buffer.concat(chunks).toString('utf8'),
              ...(preserveRawResponse ? { bodyBytes: Buffer.concat(chunks), headers: rawHeaders } : {}),
            })
          );
        });
      }
    );
    const abort = (): void => {
      request.destroy(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_ABORTED'));
    };
    const timer = setTimeout(
      () => request.destroy(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_TIMEOUT')),
      timeoutMs
    );
    const cleanUp = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    request.once('error', (error: unknown) => {
      cleanUp();
      if (error instanceof ProviderExecutionBrokerError) settle(() => reject(error));
      else settle(() => reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_NETWORK_FAILED')));
    });
    request.once('close', cleanUp);
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    if (body === undefined) request.end();
    else request.end(body);
  });
};

/** Downloads only the exact xAI video host after URL validation; redirects and compressed responses are rejected. */
export const downloadValidatedXaiVideo = async (
  value: string,
  signal: AbortSignal,
  timeoutMs: number,
  dnsLookup?: ProviderDnsLookup,
        postRequest: typeof postPinnedProviderRequest = postPinnedProviderRequest,
  maxOutputBytes = MAX_PROVIDER_VIDEO_BYTES
): Promise<Readonly<{ mediaBytes: Buffer; contentType: string }>> => {
  const url = validateXaiVideoUrl(value);
        const response = await postRequest(
    url,
    { accept: 'video/mp4', 'accept-encoding': 'identity' },
    undefined,
    signal,
    timeoutMs,
    dnsLookup,
    undefined,
    true,
    undefined,
                Math.min(Math.max(maxOutputBytes, 1), MAX_PROVIDER_VIDEO_BYTES),
    'GET'
  );
  if (response.status !== 200) {
    throw new ProviderExecutionBrokerError(
      providerHttpFailure(response.status) as ProviderExecutionBrokerErrorCode,
      response.status
    );
  }
  const contentType = (response.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'video/mp4' || !response.bodyBytes || response.bodyBytes.byteLength < 1) {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
  return { mediaBytes: response.bodyBytes, contentType };
};

const buildProviderMediaHeaders = (
  provider: IProvider,
  apiKey: string,
  payload: ReturnType<typeof buildProviderMediaWireRequest>,
): Record<string, string> => {
  const headers: Record<string, string> = {
    ...payload.headers,
    'content-length': String(payload.body.byteLength),
    'accept-encoding': 'identity',
  };
  const platform = provider.platform.toLowerCase();
  if (platform === 'elevenlabs') headers['xi-api-key'] = apiKey;
  else if (platform === 'deepgram') headers.authorization = 'Token ' + apiKey;
  else headers.authorization = 'Bearer ' + apiKey;
  return headers;
};

const parseProviderMediaJson = (body: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(body) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid response');
    return value as Record<string, unknown>;
  } catch {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
};

const parseProviderTranscript = (provider: IProvider, parsed: Record<string, unknown>): string => {
  const platform = provider.platform.toLowerCase();
  let transcript: unknown;
  if (platform === 'deepgram') {
    const results = parsed.results as Record<string, unknown> | undefined;
    const channels = results?.channels;
    const channel = Array.isArray(channels) ? channels[0] as Record<string, unknown> | undefined : undefined;
    const alternatives = channel?.alternatives;
    const alternative = Array.isArray(alternatives)
      ? alternatives[0] as Record<string, unknown> | undefined
      : undefined;
    transcript = alternative?.transcript;
  } else {
    transcript = parsed.text ?? parsed.transcript;
  }
  if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 100_000) {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
  return transcript.trim();
};

const validateXaiVideoUrl = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 4096) {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.hostname !== 'vidgen.x.ai'
  ) {
    throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
  }
  return url.href;
};

/**
 * The only direct provider egress seam for this chat target. It resolves the
 * provider twice by Main-owned stored ID, receives an opaque trust secret lease,
 * inspects the exact serialized request, and only then opens a pinned socket. It resolves the
 * provider twice by Main-owned stored ID, receives an opaque trust secret lease,
 * inspects the exact serialized request, and only then opens a pinned socket.
 */
export const createProviderExecutionBroker = (options: ProviderExecutionBrokerOptions) => {
  const newId = options.newId ?? randomUUID;
  const timeoutMs = options.timeoutMs ?? PROVIDER_EXECUTION_TIMEOUT_MS;
  const semanticEgressGuard = options.semanticEgressGuard ?? createSemanticEgressGuard();
  const semanticModelVersion = options.semanticModelVersion ?? 'unavailable';
  return {
    /** Main-owned configuration-time discovery; no anonymous credential transport. */
    async discoverModels(providerId: string, signal?: AbortSignal): Promise<readonly string[]> {
      const authority = options.destinationAuthority;
      const receipt = options.discoveryReceipt;
      const actorId = options.actorId();
      if (!authority || !receipt || !actorId.trim()) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
      const runId = `provider-discovery-${newId()}`;
      const taskId = `provider-task-${newId()}`;
      const idempotencyKey = `${runId}:${taskId}`;
      const writeReceipt = (outcome: ProviderDiscoveryReceipt['outcome']) =>
        receipt({ runId, taskId, outcome, recordedAt: new Date().toISOString() });
      await writeReceipt('started');
      let grantId: string | undefined;
      let outcome: ProviderDiscoveryReceipt['outcome'] = 'failed';
      try {
        assertNotAborted(signal);
        const admission = await authority.admit(providerId, 'discovery');
        const destination = new URL(admission.destination);
        const trustRequest = {
          runId,
          taskId,
          actorId,
          operation: 'provider' as const,
          targetId: `provider:${providerId}`,
          requestedCapabilities: ['provider.execute', 'secret.use'],
          workspaceScope: 'provider://main-only',
          policyVersion: options.trustRuntime.policyVersion,
          idempotencyKey,
          reason: 'Discover models for a saved provider',
          networkHost: destination.hostname,
        };
        const grant = await options.trustRuntime.trustBroker.requestCapability(trustRequest, PROVIDER_EXECUTION_ORIGIN);
        if (grant.decision !== 'allow' || !grant.grantId)
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        grantId = grant.grantId;
        const serializedPayload = JSON.stringify({ method: 'GET', destination: destination.href });
        const egress = await options.trustRuntime.trustBroker.inspectFinalEgress({
          ...trustRequest,
          origin: PROVIDER_EXECUTION_ORIGIN,
          grantId,
          serializedPayload,
        });
        if (egress.decision !== 'allow') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        await authority.assertCurrent(admission);
        await options.trustRuntime.trustBroker.resolveSecret({
          runId,
          taskId,
          actorId,
          targetId: trustRequest.targetId,
          origin: PROVIDER_EXECUTION_ORIGIN,
          secretHandle: `provider-secret:${providerId}`,
          purpose: 'provider-model-discovery',
          policyVersion: trustRequest.policyVersion,
          idempotencyKey,
          grantId,
          destinationHost: destination.hostname,
        });
        assertNotAborted(signal);
        const provider = await options.providerStore.get(providerId);
        if (!provider || provider.enabled === false)
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        if (provider.platform === 'vertex-oauth' || isMiniMaxOAuth(provider) || isGitLabDuoOAuth(provider))
          throw new Error('PROVIDER_DISCOVERY_UNSUPPORTED');
        const expected = resolveProviderModelListDestination({
          providerId,
          endpoint: provider.base_url,
          platform: provider.platform,
          isFullUrl: provider.is_full_url === true,
          version: admission.version,
        });
        if (expected !== destination.href)
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
        requireCodeBuddyKeyBinding(provider);
        const qoderRegion = requireQoderServiceBinding(provider);
        const sdkLink = isCopilotSdkAccountId(provider.id);
        const sdkBinding =
          sdkLink && isCopilotOAuth(provider) ? await options.resolveCopilotSdkBinding?.(provider) : undefined;
        if (sdkLink && !sdkBinding) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        const resolvedCredential = sdkLink
          ? ''
          : isClaudeLinkedCandidate(provider)
            ? options.resolveClaudeLinkedCredential?.(provider)
            : ((await options.resolveProviderCredential?.(provider)) ??
              (provider.auth_type === 'oauth' ? '' : firstProviderApiKey(provider.api_key)));
        const credential = typeof resolvedCredential === 'object' ? resolvedCredential.credential : resolvedCredential;
        const googleQuotaProject = typeof resolvedCredential === 'object' ? resolvedCredential.googleQuotaProject : undefined;
        if (!credential && !sdkBinding) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        if (isCopilotOAuth(provider)) {
          await authority.assertCurrent(admission);
          const models = await (options.copilot?.listModels ?? listCopilotModels)(sdkBinding ?? credential!, signal);
          assertNotAborted(signal);
          await authority.assertCurrent(admission);
          if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          outcome = 'succeeded';
          return models.filter((model) => !credential || !model.includes(credential));
        }
        if (!credential) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        const inferenceCredential = qoderRegion
          ? await exchangeQoderServiceToken(
              qoderRegion,
              credential,
              'models.read',
              signal,
              createPinnedProviderDiscoveryFetch(options.dnsLookup)
            )
          : credential;
        if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        const headers = buildProviderHeaders(provider, inferenceCredential, '', googleQuotaProject);
        delete headers['content-length'];
        await authority.assertCurrent(admission);
        assertNotAborted(signal);
        const response = await createPinnedProviderDiscoveryFetch(options.dnsLookup)(destination, {
          method: 'GET',
          headers,
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) throw new Error('PROVIDER_DISCOVERY_AUTH_FAILED');
          if (response.status === 404) throw new Error('PROVIDER_DISCOVERY_ENDPOINT_NOT_FOUND');
          if (response.status === 429) throw new Error('PROVIDER_DISCOVERY_RATE_LIMITED');
          if (response.status >= 500) throw new Error('PROVIDER_DISCOVERY_UPSTREAM_FAILED');
          throw new Error('PROVIDER_DISCOVERY_NETWORK_FAILED');
        }
        let raw: unknown;
        try {
          raw = await response.json();
        } catch {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        }
        const payload = raw as Record<string, unknown>;
        if (isClaudeLinkedCandidate(provider) && payload.complete !== true)
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        const clineCatalog = destination.href === 'https://api.cline.bot/api/v1/ai/cline/recommended-models';
        const rows = clineCatalog
          ? isClinePass(provider)
            ? payload.clinePass
            : [
                ...(Array.isArray(payload.recommended) ? payload.recommended : []),
                ...(Array.isArray(payload.free) ? payload.free : []),
              ]
          : isCodexOAuth(provider)
            ? codexCatalogRows(payload)
            : provider.platform === 'gemini' || isChatGPTOAuth(provider) || isClaudeLinkedCandidate(provider)
              ? payload.models
              : payload.data;
        if (!Array.isArray(rows)) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        const models = new Set<string>();
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const record = row as Record<string, unknown>;
          if (
            isGeminiOAuth(provider) &&
            (!Array.isArray(record.supportedGenerationMethods) ||
              !record.supportedGenerationMethods.includes('generateContent'))
          )
            continue;
          if (isChatGPTOAuth(provider) && record.visibility !== 'list') continue;
          const id = isCodexOAuth(provider)
            ? codexCatalogModelId(record)
            : isChatGPTOAuth(provider)
              ? record.slug
              : provider.platform === 'gemini'
                ? record.name
                : record.id;
          if (typeof id !== 'string') continue;
          const normalized = (provider.platform === 'gemini' ? id.replace(/^models\//u, '') : id).trim();
          if (
            clineCatalog &&
            (isClinePass(provider)
              ? !/^cline-pass\/[A-Za-z0-9._-]+$/u.test(normalized)
              : normalized.startsWith('cline-pass/'))
          )
            continue;
          if (
            normalized.length > 0 &&
            normalized.length <= 2_048 &&
            !normalized.includes(credential) &&
            !normalized.includes(inferenceCredential)
          )
            models.add(normalized);
        }
        assertNotAborted(signal);
        await authority.assertCurrent(admission);
        outcome = 'succeeded';
        return [...models];
      } finally {
        if (grantId) await options.trustRuntime.trustBroker.revoke(grantId, 'provider-model-discovery-finished');
        await writeReceipt(outcome);
      }
    },

    async execute(request: ProviderExecutionRequest): Promise<ProviderExecutionResult> {
            assertNotAborted(request.signal);
      if (request.imageGeneration && (!request.requireExactModel || !isQualifiedGatewayModelId(request.model) || request.modelTest || request.onTextDelta || request.onThinkingDelta || request.messages.length!==1 || request.messages[0]?.role!=='user' || typeof request.messages[0]?.content!=='string')) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      if (!options.destinationAuthority) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      const actorId = options.actorId();
      if (!actorId.trim()) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      const runId = `provider-chat-${newId()}`;
      const taskId = `provider-task-${newId()}`;
      const idempotencyKey = `${runId}:${taskId}`;

      // Reject an untrusted origin or disallowed capability before touching the
      // provider catalog. This is a policy-only preflight: it cannot mint a
      // transferable grant because the concrete provider target is not known
      // until Main later selects a stored provider ID.
      const preflightRequest = {
        runId,
        taskId,
        actorId,
        operation: 'provider' as const,
        targetId: 'provider:pending',
        requestedCapabilities: ['provider.execute', 'secret.use'],
        workspaceScope: 'provider://main-only',
        policyVersion: options.trustRuntime.policyVersion,
        idempotencyKey,
        reason: 'Preflight user-configured provider chat completion',
      };
      const origin = await options.trustRuntime.trustBroker.authorizeOrigin({
        runId,
        taskId,
        actorId,
        targetId: preflightRequest.targetId,
        policyVersion: preflightRequest.policyVersion,
        origin: PROVIDER_EXECUTION_ORIGIN,
      });
      if (
        origin.decision !== 'allow' ||
        options.trustRuntime.trustBroker.authorize(preflightRequest).decision !== 'allow'
      ) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }

      if (request.model.startsWith(TOMNY_HOSTED_MODEL_PREFIX)) {
        const hostedModelId = request.model.slice(TOMNY_HOSTED_MODEL_PREFIX.length);
        const source = options.hostedModelSource;
        const baseUrlValue = options.hostedModelBaseUrl;
        if (
          !request.requireExactModel ||
          request.imageGeneration ||
          request.modelTest ||
          request.onThinkingDelta ||
          !source ||
          !options.resolveHostedModelSelection ||
          !/^[a-z0-9][a-z0-9._-]{0,79}$/u.test(hostedModelId) ||
          !baseUrlValue
        ) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        }
        let destination: URL;
        try {
          destination = new URL(baseUrlValue);
        } catch {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
        }
        if (destination.protocol !== 'https:' || destination.username || destination.password || destination.search || destination.hash) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
        }
        const selectedHostedModel = await options.resolveHostedModelSelection();
        if (selectedHostedModel !== hostedModelId || options.actorId() !== actorId) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        }
        const hostedMessages = toTomnyHostedMessages(request.messages);
        const maxOutputTokens = 2_048;
        const serializedPayload = JSON.stringify({
          modelId: hostedModelId,
          messages: hostedMessages,
          maxOutputTokens,
        });
        const hostedTrustRequest = {
          ...preflightRequest,
          targetId: 'provider:tomny-hosted',
          requestedCapabilities: ['provider.execute', 'secret.use'],
          reason: 'Execute the user-selected Tomny-hosted model',
          networkHost: destination.hostname,
        };
        const grant = await options.trustRuntime.trustBroker.requestCapability(
          hostedTrustRequest,
          PROVIDER_EXECUTION_ORIGIN
        );
        if (grant.decision !== 'allow' || !grant.grantId) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        }
        try {
          const semantic = await semanticEgressGuard.inspect({
            serializedPayload,
            origin: PROVIDER_EXECUTION_ORIGIN,
            destination: destination.hostname,
            policyVersion: options.trustRuntime.policyVersion,
            modelVersion: semanticModelVersion,
            semanticPolicy: {
              route: 'external',
              destinationAuthorized: true,
              capabilityGranted: true,
              scopeAuthorized: true,
              confirmation: 'not_required',
              allowedRiskTypes: ['none'],
            },
          });
          if (!options.semanticEgressAuditSink || semantic.decision === 'block' || semantic.serializedPayload === undefined) {
            throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          }
          await options.semanticEgressAuditSink.append({
            ...semantic.audit,
            origin: PROVIDER_EXECUTION_ORIGIN,
            recordedAt: new Date().toISOString(),
          });
          const egress = await options.trustRuntime.trustBroker.inspectFinalEgress({
            ...hostedTrustRequest,
            origin: PROVIDER_EXECUTION_ORIGIN,
            grantId: grant.grantId,
            serializedPayload: semantic.serializedPayload ?? serializedPayload,
          });
          if (egress.decision !== 'allow') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          assertNotAborted(request.signal);
          if (options.actorId() !== actorId || await options.resolveHostedModelSelection() !== hostedModelId) {
            throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          }
          const result = await source.invoke({
            modelId: hostedModelId,
            messages: hostedMessages,
            maxOutputTokens,
            idempotencyKey: newId(),
          });
          assertNotAborted(request.signal);
          if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          await request.onTextDelta?.(result.output.content);
          return {
            providerId: 'tomny-hosted',
            content: result.output.content,
            evidenceRef: 'tomny-hosted-egress:' + newId(),
            usage: {
              prompt_tokens: result.usage.inputTokens,
              completion_tokens: result.usage.outputTokens,
              total_tokens: result.usage.totalTokens,
            },
          };
        } catch (error) {
          if (error instanceof ProviderExecutionBrokerError) throw error;
          const hostedError = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {};
          if (hostedError.code === 'TOM_INSUFFICIENT_BALANCE') {
            const rawDetails = hostedError.details !== null && typeof hostedError.details === 'object'
              ? hostedError.details as Record<string, unknown>
              : {};
            throw new ProviderExecutionBrokerError('TOM_INSUFFICIENT_BALANCE', 402, {
              ...(typeof rawDetails.balanceTOM === 'number' && Number.isFinite(rawDetails.balanceTOM)
                ? { balanceTOM: rawDetails.balanceTOM }
                : {}),
              ...(typeof rawDetails.estimatedPriceTOM === 'number' && Number.isFinite(rawDetails.estimatedPriceTOM)
                ? { estimatedPriceTOM: rawDetails.estimatedPriceTOM }
                : {}),
            });
          }
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_NETWORK_FAILED');
        } finally {
          await options.trustRuntime.trustBroker.revoke(grant.grantId, 'tomny-hosted-execution-finished');
        }
      }

      const selected = selectProvider(await options.providerStore.list(), request.model, request.requireExactModel);
      if (!selected) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      let destinationAdmission;
      try {
        destinationAdmission = await options.destinationAuthority.admit(selected.providerId);
      } catch (error) {
        if (error instanceof ProviderDestinationAuthorityError) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        }
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }

      // Never accept a provider object or secret from a caller. Re-read this exact
      // opaque ID from the Main store after model selection.
      const provider = await options.providerStore.get(selected.providerId);
      if (
        !provider ||
        !isUsableProvider(provider) ||
        (provider.auth_type === 'oauth' &&
          oauthPresetForAccount(provider.id) &&
          !matchesOAuthProviderBinding(provider)) ||
        (request.requireExactModel &&
          (!provider.models.includes(selected.model) || !isProviderModelEnabled(provider, selected.model))) ||
        !isProviderModelEnabled(provider, selected.model)
      )
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');

      let qoderRegion: ReturnType<typeof requireQoderServiceBinding>;
      try {
        requireCodeBuddyKeyBinding(provider);
        qoderRegion = requireQoderServiceBinding(provider);
      } catch {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      }
      let storedDestination: string;
      try {
        storedDestination = new URL(resolveProviderChatUrl(provider)).href;
      } catch {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
      }
      if (storedDestination !== destinationAdmission.destination) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
      }
      const destination = new URL(destinationAdmission.destination);
            if(request.imageGeneration && (provider.auth_type==='oauth' || isClaudeLinkedCandidate(provider) || !['openai','custom'].includes(provider.platform.toLowerCase()) || !destination.pathname.endsWith('/chat/completions') || destination.search || destination.hash))throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      const nativeGemini = isGeminiOAuth(provider);
      if (nativeGemini) {
        if (
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(selected.model) ||
          destination.origin !== 'https://generativelanguage.googleapis.com' ||
          destination.pathname !== '/v1beta/models' ||
          destination.search ||
          destination.hash
        )
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
        destination.pathname +=
          '/' + selected.model + (request.onTextDelta ? ':streamGenerateContent' : ':generateContent');
        if (request.onTextDelta) destination.searchParams.set('alt', 'sse');
      }
      assertNotAborted(request.signal);
            const payloadObject = formatProviderPayload(provider, selected.model, request.messages);
      if(request.imageGeneration)payloadObject.modalities=['text','image'];
      // Match the 9Router dashboard's ordinary OpenAI-compatible model probe.
      // Do not modify normal chat budgets or provider-specific OAuth formats.
      if (
        request.modelTest &&
        provider.auth_type !== 'oauth' &&
        ['openai', 'custom'].includes(provider.platform.toLowerCase()) &&
        !isResponsesEndpoint(provider)
      )
        payloadObject.max_tokens = 1024;
      if (codeBuddyKeyLane(provider.platform) || isCodeBuddyOAuth(provider)) payloadObject.stream = true;
      if (request.onTextDelta && !nativeGemini) {
        if (provider.platform === 'gemini' || provider.platform === 'gemini-vertex-ai')
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        payloadObject.stream = true;
        if (
          !isResponsesEndpoint(provider) &&
          provider.platform !== 'anthropic' &&
          !isMiniMaxOAuth(provider) &&
          !isGitLabDuoOAuth(provider) &&
          !isClaudeLinkedCandidate(provider)
        )
          payloadObject.stream_options = { include_usage: true };
      }
      let serializedPayload = JSON.stringify(payloadObject);
      if (byteLength(serializedPayload) > MAX_PROVIDER_REQUEST_BYTES) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_REQUEST_TOO_LARGE');
      }
      const trustRequest = {
        runId,
        taskId,
        actorId,
        operation: 'provider' as const,
        targetId: `provider:${selected.providerId}`,
        requestedCapabilities: ['provider.execute', 'secret.use'],
        workspaceScope: 'provider://main-only',
        policyVersion: options.trustRuntime.policyVersion,
        idempotencyKey,
        reason: 'Execute user-configured provider chat completion',
        networkHost: destination.hostname,
      };
      const trustGrant = await options.trustRuntime.trustBroker.requestCapability(
        trustRequest,
        PROVIDER_EXECUTION_ORIGIN
      );
      if (trustGrant.decision !== 'allow' || !trustGrant.grantId) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
                  try {
      const semantic = await semanticEgressGuard.inspect({
        serializedPayload,
        origin: PROVIDER_EXECUTION_ORIGIN,
        destination: destination.hostname,
        policyVersion: options.trustRuntime.policyVersion,
        modelVersion: semanticModelVersion,
        cacheScope: (() => {
          const scoped = options.semanticCacheScope?.({ accountId: actorId, destination: destination.hostname });
          return scoped
            ? {
                accountId: actorId,
                workspaceId: scoped.workspaceId,
                vaultRevision: scoped.vaultRevision,
                destination: destination.hostname,
              }
            : undefined;
        })(),
        semanticPolicy: {
          route: 'external',
          destinationAuthorized: true,
          capabilityGranted: true,
          scopeAuthorized: true,
          confirmation: 'not_required',
          allowedRiskTypes: ['none'],
        },
      });
      try {
        if (!options.semanticEgressAuditSink) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        await options.semanticEgressAuditSink.append({
          ...semantic.audit,
          origin: PROVIDER_EXECUTION_ORIGIN,
          recordedAt: new Date().toISOString(),
        });
      } catch {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
      if (semantic.decision === 'block' || semantic.serializedPayload === undefined) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
      serializedPayload = semantic.serializedPayload;
      const egress = await options.trustRuntime.trustBroker.inspectFinalEgress({
        ...trustRequest,
        origin: PROVIDER_EXECUTION_ORIGIN,
        grantId: trustGrant.grantId,
        serializedPayload,
      });
      if (egress.decision !== 'allow') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      assertNotAborted(request.signal);
      try {
        await options.destinationAuthority.assertCurrent(destinationAdmission);
        await options.trustRuntime.trustBroker.resolveSecret({
          runId,
          taskId,
          actorId,
          targetId: trustRequest.targetId,
          origin: PROVIDER_EXECUTION_ORIGIN,
          secretHandle: `provider-secret:${selected.providerId}`,
          purpose: 'provider-chat-completion',
          policyVersion: options.trustRuntime.policyVersion,
          idempotencyKey,
          grantId: trustGrant.grantId,
          destinationHost: destination.hostname,
        });
      } catch {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
      assertNotAborted(request.signal);

      const controller = new AbortController();
      const abort = (): void => controller.abort();
      if (request.signal?.aborted) controller.abort();
      else request.signal?.addEventListener('abort', abort, { once: true });
      try {
        try {
          await options.destinationAuthority.assertCurrent(destinationAdmission);
        } catch {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        }
        const sdkLink = isCopilotSdkAccountId(provider.id);
        const sdkBinding =
          sdkLink && isCopilotOAuth(provider) ? await options.resolveCopilotSdkBinding?.(provider) : undefined;
        if (sdkLink && !sdkBinding) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        const resolvedCredential = sdkLink
          ? ''
          : isClaudeLinkedCandidate(provider)
            ? options.resolveClaudeLinkedCredential?.(provider)
            : ((await options.resolveProviderCredential?.(provider)) ??
              (provider.auth_type === 'oauth' ? '' : firstProviderApiKey(provider.api_key)));
        const apiKey = typeof resolvedCredential === 'object' ? resolvedCredential.credential : resolvedCredential;
        const googleQuotaProject = typeof resolvedCredential === 'object' ? resolvedCredential.googleQuotaProject : undefined;
        if (!apiKey && !sdkBinding) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        await options.destinationAuthority.assertCurrent(destinationAdmission);
        assertNotAborted(controller.signal);
        if (isCopilotOAuth(provider)) {
          try {
            let dispatchCount = 0;
            const approved = JSON.parse(serializedPayload) as { messages?: unknown };
            if (!Array.isArray(approved.messages) || serializedPayload !== JSON.stringify(payloadObject))
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
            const result = await (options.copilot?.execute ?? executeCopilotChat)({
              access: sdkBinding ?? apiKey!,
              model: selected.model,
              messages: request.messages,
              signal: controller.signal,
              onTextDelta: request.onTextDelta,
              dispatch: async (sdkRequest, sdkSignal) => {
                if (++dispatchCount !== 1 || options.actorId() !== actorId)
                  throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
                const raw = await validateCopilotModelRequest(sdkRequest, selected.model);
                                const actual = await semanticEgressGuard.inspect({
                  serializedPayload: raw,
                  origin: PROVIDER_EXECUTION_ORIGIN,
                  destination: destination.hostname,
                  policyVersion: options.trustRuntime.policyVersion,
                  modelVersion: semanticModelVersion,
                  semanticPolicy: {
                    route: 'external',
                    destinationAuthorized: true,
                    capabilityGranted: true,
                    scopeAuthorized: true,
                    confirmation: 'not_required',
                    allowedRiskTypes: ['none'],
                  },
                });
                if (!options.semanticEgressAuditSink)
                  throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
                await options.semanticEgressAuditSink.append({
                  ...actual.audit,
                  origin: PROVIDER_EXECUTION_ORIGIN,
                  recordedAt: new Date().toISOString(),
                });
                if (actual.decision === 'block' || actual.serializedPayload !== raw)
                  throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
                const inspected = await options.trustRuntime.trustBroker.inspectFinalEgress({
                  ...trustRequest,
                  origin: PROVIDER_EXECUTION_ORIGIN,
                  grantId: trustGrant.grantId!,
                  serializedPayload: raw,
                });
                if (inspected.decision !== 'allow') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
                await options.destinationAuthority!.assertCurrent(destinationAdmission);
                assertNotAborted(sdkSignal);
                const safeHeaders: Record<string, string> = {};
                sdkRequest.headers.forEach((value, key) => {
                  if (
                    ![
                      'host',
                      'content-length',
                      'transfer-encoding',
                      'connection',
                      'accept-encoding',
                      'cookie',
                      'proxy-authorization',
                    ].includes(key.toLowerCase())
                  )
                    safeHeaders[key] = value;
                });
                safeHeaders['content-length'] = String(byteLength(raw));
                safeHeaders['accept-encoding'] = 'identity';
                const response = await postPinnedProviderRequest(
                  sdkRequest.url,
                  safeHeaders,
                  raw,
                  sdkSignal,
                  timeoutMs,
                  options.dnsLookup,
                  undefined,
                  true
                );
                return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
                  status: response.status,
                  headers: response.headers,
                });
              },
            });
            if (dispatchCount !== 1 || options.actorId() !== actorId)
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
            return {
              providerId: selected.providerId,
              content: result.content,
              evidenceRef: 'provider-egress:' + newId(),
              ...(result.usage ? { usage: result.usage } : {}),
            };
          } catch (error) {
            if (error instanceof ProviderExecutionBrokerError) throw error;
            throw new ProviderExecutionBrokerError(
              controller.signal.aborted ? 'PROVIDER_EXECUTION_ABORTED' : 'PROVIDER_EXECUTION_NETWORK_FAILED'
            );
          }
        }
        if (!apiKey) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        let inferenceCredential = apiKey;
        if (qoderRegion) {
          try {
            inferenceCredential = await exchangeQoderServiceToken(
              qoderRegion,
              apiKey,
              'chat.completions',
              controller.signal,
              createPinnedProviderDiscoveryFetch(options.dnsLookup)
            );
            if (options.actorId() !== actorId || requireQoderServiceBinding(provider) !== qoderRegion)
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
            await options.destinationAuthority.assertCurrent(destinationAdmission);
            assertNotAborted(controller.signal);
          } catch (error) {
            if (error instanceof ProviderExecutionBrokerError) throw error;
            throw new ProviderExecutionBrokerError(
              controller.signal.aborted ? 'PROVIDER_EXECUTION_ABORTED' : 'PROVIDER_EXECUTION_NETWORK_FAILED'
            );
          }
        }
        let requestHeaders = buildProviderHeaders(provider, inferenceCredential, serializedPayload, googleQuotaProject);
        if (isGitLabDuoOAuth(provider)) {
          if (destination.href !== GITLAB_DUO_MESSAGES || !isGitLabDuoModel(selected.model))
            throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          try {
            const direct = await mintGitLabDuoAccess(
              apiKey,
              controller.signal,
              createPinnedProviderDiscoveryFetch(options.dnsLookup)
            );
            if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
            await options.destinationAuthority.assertCurrent(destinationAdmission);
            assertNotAborted(controller.signal);
            requestHeaders = {
              ...direct.headers,
              'content-type': 'application/json',
              'content-length': String(byteLength(serializedPayload)),
              authorization: 'Bearer ' + direct.token,
              'anthropic-version': '2023-06-01',
            };
          } catch (error) {
            if (error instanceof ProviderExecutionBrokerError) throw error;
            throw new ProviderExecutionBrokerError(
              controller.signal.aborted ? 'PROVIDER_EXECUTION_ABORTED' : 'PROVIDER_EXECUTION_NETWORK_FAILED'
            );
          }
        }
        const response = await postPinnedProviderRequest(
          destination.href,
          requestHeaders,
          serializedPayload,
          controller.signal,
          timeoutMs,
          options.dnsLookup,
                    request.onTextDelta,
                    request.imageGeneration===true,
          request.onThinkingDelta,
          request.imageGeneration ? 8*1024*1024 : MAX_PROVIDER_RESPONSE_BYTES
        );
        if (response.status < 200 || response.status >= 300)
          throw new ProviderExecutionBrokerError(
            providerHttpFailure(response.status) as ProviderExecutionBrokerErrorCode,
            response.status
          );
        let parsed: Record<string, unknown>;
        try {
          const value = JSON.parse(response.body) as unknown;
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid response');
          parsed = value as Record<string, unknown>;
          // Cline sometimes wraps the non-streaming completion in a success envelope.
          if (provider.base_url.replace(/\/+$/u, '') === 'https://api.cline.bot/api/v1' && 'success' in parsed) {
            if (
              parsed.success !== true ||
              !parsed.data ||
              typeof parsed.data !== 'object' ||
              Array.isArray(parsed.data)
            )
              throw new Error('invalid Cline response');
            parsed = parsed.data as Record<string, unknown>;
          }
        } catch {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        }
                if(request.imageGeneration){
          assertNotAborted(request.signal);
          if(options.actorId()!==actorId)throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          await options.destinationAuthority.assertCurrent(destinationAdmission);
          const imagePng=extractProviderPng(parsed);
          if(!imagePng)throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
          return {providerId:selected.providerId,content:'',imagePng,evidenceRef:'provider-egress:'+newId()};
        }
        const choices = parsed.choices;
        const chatContent =
          Array.isArray(choices) && choices[0] && typeof choices[0] === 'object'
            ? (choices[0] as Record<string, unknown>).message
            : undefined;
        let content: string | undefined =
          chatContent && typeof chatContent === 'object'
            ? ((chatContent as Record<string, unknown>).content as string | undefined)
            : undefined;

        if (content === undefined && Array.isArray(parsed.content)) {
          // Anthropic format: { content: [{ type: 'text', text: '...' }] }
          const textParts = (parsed.content as Array<{ type?: string; text?: string }>)
            .filter((p) => p && typeof p.text === 'string')
            .map((p) => p.text as string);
          if (textParts.length > 0) content = textParts.join('');
        }

        if (
          content === undefined &&
          Array.isArray(parsed.candidates) &&
          parsed.candidates[0] &&
          typeof parsed.candidates[0] === 'object'
        ) {
          // Gemini format: { candidates: [{ content: { parts: [{ text: '...' }] } }] }
          const candidate = parsed.candidates[0] as Record<string, unknown>;
          const candidateContent = candidate.content as Record<string, unknown> | undefined;
          if (candidateContent && Array.isArray(candidateContent.parts)) {
            const textParts = (candidateContent.parts as Array<{ text?: string; thought?: boolean }>)
              .filter((p) => p && p.thought !== true && typeof p.text === 'string')
              .map((p) => p.text as string);
            if (textParts.length > 0) content = textParts.join('');
          }
        }

        if (content === undefined) {
          content = extractResponseContent(parsed);
        }
        if (typeof content !== 'string') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        const responseUsage =
          parsed.usage && typeof parsed.usage === 'object' ? (parsed.usage as Record<string, unknown>) : undefined;
        const geminiUsage =
          parsed.usageMetadata && typeof parsed.usageMetadata === 'object'
            ? (parsed.usageMetadata as Record<string, unknown>)
            : undefined;
        const promptTokens = nonNegativeCount(
          responseUsage?.prompt_tokens ?? responseUsage?.input_tokens ?? geminiUsage?.promptTokenCount
        );
        const completionTokens = nonNegativeCount(
          responseUsage?.completion_tokens ?? responseUsage?.output_tokens ?? geminiUsage?.candidatesTokenCount
        );
        const totalTokens =
          nonNegativeCount(responseUsage?.total_tokens ?? geminiUsage?.totalTokenCount) ??
          (promptTokens !== undefined && completionTokens !== undefined ? promptTokens + completionTokens : undefined);
        const cachedTokens =
          nonNegativeCount(responseUsage?.cached_tokens) ??
          nestedUsageCount(responseUsage, ['prompt_tokens_details', 'input_tokens_details'], 'cached_tokens');
        const reasoningTokens =
          nonNegativeCount(responseUsage?.reasoning_tokens) ??
          nestedUsageCount(responseUsage, ['completion_tokens_details', 'output_tokens_details'], 'reasoning_tokens');
        const usage =
          promptTokens === undefined &&
          completionTokens === undefined &&
          totalTokens === undefined &&
          cachedTokens === undefined &&
          reasoningTokens === undefined
            ? undefined
            : {
                ...(promptTokens === undefined ? {} : { prompt_tokens: promptTokens }),
                ...(completionTokens === undefined ? {} : { completion_tokens: completionTokens }),
                ...(totalTokens === undefined ? {} : { total_tokens: totalTokens }),
                ...(cachedTokens === undefined ? {} : { cached_tokens: cachedTokens }),
                ...(reasoningTokens === undefined ? {} : { reasoning_tokens: reasoningTokens }),
              };
        return {
          providerId: selected.providerId,
          content,
          evidenceRef: `provider-egress:${newId()}`,
          ...(usage === undefined ? {} : { usage }),
        };
      } finally {
                request.signal?.removeEventListener('abort', abort);
      }
      } finally {
        if(request.imageGeneration)await options.trustRuntime.trustBroker.revoke(trustGrant.grantId,'provider-image-execution-finished');
      }
    },
    async executeMedia(request: ProviderMediaExecutionRequest): Promise<ProviderMediaExecutionResult> {
      const authority = options.destinationAuthority;
      if (!authority || !isQualifiedGatewayModelId(request.model)) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }
      const actorId = options.actorId().trim();
      if (!actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      assertNotAborted(request.signal);

      const providers = await options.providerStore.list();
      const selected = selectProvider(providers, request.model, true);
      if (!selected) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      const provider = await options.providerStore.get(selected.providerId);
      if (
        !provider ||
        !isUsableProvider(provider) ||
        provider.auth_type === 'oauth' ||
        !provider.models.includes(selected.model) ||
        !isProviderModelEnabled(provider, selected.model) ||
        !supportsProviderMediaModel(provider, request.kind, selected.model)
      ) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      }

      const providerSnapshot = provider;
      const mediaRoute: ProviderMediaRoute = {
        kind: request.kind,
        modelId: selected.model,
        ...(request.voiceId ? { voiceId: request.voiceId } : {}),
        ...(request.languageHint ? { languageHint: request.languageHint } : {}),
      };
      let destinationAdmission: ProviderDestinationAdmission;
      try {
        destinationAdmission = await authority.admit(selected.providerId, 'media', mediaRoute);
      } catch {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
      }
      const destination = new URL(destinationAdmission.destination);

      let wireRequest: ProviderMediaWireRequest;
      try {
        wireRequest = buildProviderMediaWireRequest(providerSnapshot, { ...request, modelId: selected.model });
      } catch (error) {
        if (error instanceof Error && error.message === 'MEDIA_INPUT_TOO_LARGE') {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_REQUEST_TOO_LARGE');
        }
        if (error instanceof Error && error.message === 'MEDIA_MIME_UNSUPPORTED') {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
        }
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
      }
      if (
        wireRequest.destination !== destination.href ||
        wireRequest.semanticPayload.length > MAX_PROVIDER_REQUEST_BYTES ||
        wireRequest.bodySha256 !== createHash('sha256').update(wireRequest.body).digest('hex') ||
        wireRequest.body.byteLength > wireRequest.maxRequestBytes
      ) {
        throw new ProviderExecutionBrokerError(
          wireRequest.destination !== destination.href
            ? 'PROVIDER_EXECUTION_INVALID_DESTINATION'
            : 'PROVIDER_EXECUTION_REQUEST_TOO_LARGE'
        );
      }

      let approved = false;
      try {
        approved = await options.requestMediaConsent?.({
          kind: request.kind,
          providerName: provider.name,
          model: selected.model,
          destination: destination.hostname,
          ...(request.text ? { textCharacters: request.text.length } : {}),
          ...(request.prompt ? { promptCharacters: request.prompt.length } : {}),
          ...(request.audioBytes ? { audioBytes: request.audioBytes.byteLength } : {}),
          ...(request.imageBytes ? { imageBytes: request.imageBytes.byteLength } : {}),
          ...(request.durationSeconds ? { durationSeconds: request.durationSeconds } : {}),
        }) === true;
      } catch {
        approved = false;
      }
      if (!approved) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');

      const runId = 'provider-media-' + newId();
      const taskId = 'provider-media-task-' + newId();
      const idempotencyKey = runId + ':' + taskId;
      const trustRequest = {
        runId,
        taskId,
        actorId,
        operation: 'provider' as const,
        targetId: 'provider:' + selected.providerId,
        requestedCapabilities: ['provider.execute', 'secret.use'],
        workspaceScope: 'provider://main-only',
        policyVersion: options.trustRuntime.policyVersion,
        idempotencyKey,
        reason: 'User-confirmed provider media execution (' + request.kind + ')',
        networkHost: destination.hostname,
      };
      const trustGrant = await options.trustRuntime.trustBroker.requestCapability(
        trustRequest,
        PROVIDER_EXECUTION_ORIGIN
      );
      if (trustGrant.decision !== 'allow' || !trustGrant.grantId) {
        throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
      }

      try {
        const semantic = await semanticEgressGuard.inspect({
          serializedPayload: wireRequest.semanticPayload,
          origin: PROVIDER_EXECUTION_ORIGIN,
          destination: destination.hostname,
          policyVersion: options.trustRuntime.policyVersion,
          modelVersion: semanticModelVersion,
          cacheScope: (() => {
            const scoped = options.semanticCacheScope?.({ accountId: actorId, destination: destination.hostname });
            return scoped
              ? {
                  accountId: actorId,
                  workspaceId: scoped.workspaceId,
                  vaultRevision: scoped.vaultRevision,
                  destination: destination.hostname,
                }
              : undefined;
          })(),
          semanticPolicy: {
            route: 'external',
            destinationAuthorized: true,
            capabilityGranted: true,
            scopeAuthorized: true,
            confirmation: 'confirmed',
            allowedRiskTypes: ['none'],
          },
          signal: request.signal,
        });
        if (!options.semanticEgressAuditSink) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        await options.semanticEgressAuditSink.append({
          ...semantic.audit,
          origin: PROVIDER_EXECUTION_ORIGIN,
          recordedAt: new Date().toISOString(),
        });
        if (semantic.decision === 'block' || semantic.serializedPayload !== wireRequest.semanticPayload) {
          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
        }
        const egress = await options.trustRuntime.trustBroker.inspectFinalEgress({
          ...trustRequest,
          origin: PROVIDER_EXECUTION_ORIGIN,
          grantId: trustGrant.grantId,
          serializedPayload: semantic.serializedPayload,
        });
        if (egress.decision !== 'allow') throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');

        assertNotAborted(request.signal);
        await authority.assertCurrent(destinationAdmission);
        await options.trustRuntime.trustBroker.resolveSecret({
          runId,
          taskId,
          actorId,
          targetId: trustRequest.targetId,
          origin: PROVIDER_EXECUTION_ORIGIN,
          secretHandle: 'provider-secret:' + selected.providerId,
          purpose: 'provider-media-execution',
          policyVersion: trustRequest.policyVersion,
          idempotencyKey,
          grantId: trustGrant.grantId,
          destinationHost: destination.hostname,
        });

        const controller = new AbortController();
        const abort = (): void => controller.abort();
        if (request.signal?.aborted) controller.abort();
        else request.signal?.addEventListener('abort', abort, { once: true });
        try {
          assertNotAborted(controller.signal);
          if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          await authority.assertCurrent(destinationAdmission);
          const currentProvider = await options.providerStore.get(selected.providerId);
          if (
            !currentProvider ||
            !isUsableProvider(currentProvider) ||
            currentProvider.auth_type === 'oauth' ||
            currentProvider.base_url !== providerSnapshot.base_url ||
            currentProvider.is_full_url !== providerSnapshot.is_full_url ||
            currentProvider.platform !== providerSnapshot.platform ||
            !currentProvider.models.includes(selected.model) ||
            !isProviderModelEnabled(currentProvider, selected.model) ||
            !supportsProviderMediaModel(currentProvider, request.kind, selected.model)
          ) {
            throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          }
          const apiKey = firstProviderApiKey(currentProvider.api_key);
          if (!apiKey) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UNAVAILABLE');
          const headers = buildProviderMediaHeaders(currentProvider, apiKey, wireRequest);
          const response = await postPinnedProviderRequest(
            destination.href,
            headers,
            wireRequest.body,
            controller.signal,
            timeoutMs,
            options.dnsLookup,
            undefined,
            true,
            undefined,
            wireRequest.maxResponseBytes,
            'POST'
          );
          if (response.status < 200 || response.status >= 300) {
            throw new ProviderExecutionBrokerError(
              providerHttpFailure(response.status) as ProviderExecutionBrokerErrorCode,
              response.status
            );
          }
          assertNotAborted(controller.signal);
          if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
          await authority.assertCurrent(destinationAdmission);

          if (wireRequest.responseKind === 'audio') {
            const contentType = (response.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
            const mediaBytes = response.bodyBytes;
            if (!contentType.startsWith('audio/') || !mediaBytes || mediaBytes.byteLength < 1) {
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
            }
            return {
              providerId: selected.providerId,
              model: selected.model,
              kind: request.kind,
              platform: currentProvider.platform,
              evidenceRef: 'provider-egress:' + newId(),
              mediaBytes,
              contentType,
            };
          }

          const parsed = parseProviderMediaJson(response.body);
          if (request.kind === 'stt') {
            return {
              providerId: selected.providerId,
              model: selected.model,
              kind: request.kind,
              platform: currentProvider.platform,
              evidenceRef: 'provider-egress:' + newId(),
              text: parseProviderTranscript(currentProvider, parsed),
            };
          }

                              if (request.kind === 'video') {
            const requestedTimeout = Math.min(Math.max(request.timeoutMs ?? 600_000, 1_000), 600_000);
            const downloadVideo = async (
              candidateUrl: unknown,
              remainingMs: number
            ): Promise<ProviderMediaExecutionResult> => {
                            assertNotAborted(controller.signal);
              if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
              await authority.assertCurrent(destinationAdmission);
              const videoUrl = validateXaiVideoUrl(candidateUrl);
                                          const maxOutputBytes = Math.min(Math.max(request.maxOutputBytes ?? MAX_PROVIDER_VIDEO_BYTES, 1), MAX_PROVIDER_VIDEO_BYTES);
              const downloader = options.downloadXaiVideo ??
                ((url: string, signal: AbortSignal, budget: number, maxBytes: number) =>
                  downloadValidatedXaiVideo(url, signal, budget, options.dnsLookup, postPinnedProviderRequest, maxBytes));
              const downloaded = await downloader(videoUrl, controller.signal, Math.max(1_000, remainingMs), maxOutputBytes);
              assertNotAborted(controller.signal);
              if (
                options.actorId() !== actorId ||
                !Buffer.isBuffer(downloaded.mediaBytes) ||
                downloaded.mediaBytes.byteLength < 1 ||
                                                downloaded.mediaBytes.byteLength > maxOutputBytes ||
                downloaded.contentType.trim().toLowerCase() !== 'video/mp4'
              ) {
                throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
              }
              await authority.assertCurrent(destinationAdmission);
              return {
                providerId: selected.providerId,
                model: selected.model,
                kind: request.kind,
                platform: currentProvider.platform,
                evidenceRef: 'provider-egress:' + newId(),
                mediaBytes: downloaded.mediaBytes,
                contentType: 'video/mp4',
              };
            };
            const immediateVideo = parsed.video && typeof parsed.video === 'object'
              ? (parsed.video as Record<string, unknown>).url
              : undefined;
            if (immediateVideo !== undefined) {
              return await downloadVideo(immediateVideo, requestedTimeout);
            }
            const requestId = parsed.request_id;
            if (typeof requestId !== 'string' || !/^[a-z0-9_-]{1,128}$/iu.test(requestId)) {
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
            }
            const pollUrl = new URL(destination.href);
            if (!pollUrl.pathname.endsWith('/videos/generations')) {
              throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_INVALID_DESTINATION');
            }
            pollUrl.pathname = pollUrl.pathname.replace(/\/videos\/generations$/u, '/videos/' + encodeURIComponent(requestId));
            const pollHeaders: Record<string, string> = {
              authorization: headers.authorization,
              accept: 'application/json',
              'accept-encoding': 'identity',
            };
                                                const pollInterval = Math.min(Math.max(request.pollIntervalMs ?? 5_000, 1), 30_000);
            const deadline = Date.now() + requestedTimeout;
            while (Date.now() < deadline) {
              await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => {
                  request.signal?.removeEventListener('abort', abortWait);
                  resolve();
                }, pollInterval);
                const abortWait = (): void => {
                  clearTimeout(timer);
                  request.signal?.removeEventListener('abort', abortWait);
                  reject(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_ABORTED'));
                };
                request.signal?.addEventListener('abort', abortWait, { once: true });
                if (request.signal?.aborted) abortWait();
              });
              assertNotAborted(controller.signal);
              if (options.actorId() !== actorId) throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_DENIED');
              await authority.assertCurrent(destinationAdmission);
              const poll = await postPinnedProviderRequest(
                pollUrl.href,
                pollHeaders,
                undefined,
                controller.signal,
                timeoutMs,
                options.dnsLookup,
                undefined,
                true,
                undefined,
                MAX_PROVIDER_RESPONSE_BYTES,
                'GET'
              );
              if (poll.status < 200 || poll.status >= 300) {
                throw new ProviderExecutionBrokerError(
                  providerHttpFailure(poll.status) as ProviderExecutionBrokerErrorCode,
                  poll.status
                );
              }
              const pollData = parseProviderMediaJson(poll.body);
              const pollStatus = typeof pollData.status === 'string' ? pollData.status.toLowerCase() : '';
              const pollVideo = pollData.video && typeof pollData.video === 'object'
                ? (pollData.video as Record<string, unknown>).url
                : undefined;
              if (pollStatus === 'failed' || pollStatus === 'expired' || pollStatus === 'error') {
                throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
              }
                                                        if (pollStatus === 'done') {
                return await downloadVideo(pollVideo, deadline - Date.now());
              }
            }
            throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_TIMEOUT');
          }

          throw new ProviderExecutionBrokerError('PROVIDER_EXECUTION_RESPONSE_INVALID');
        } catch (error) {
          if (error instanceof ProviderExecutionBrokerError) throw error;
          throw new ProviderExecutionBrokerError(
            controller.signal.aborted ? 'PROVIDER_EXECUTION_ABORTED' : 'PROVIDER_EXECUTION_NETWORK_FAILED'
          );
        } finally {
          request.signal?.removeEventListener('abort', abort);
        }
      } finally {
        await options.trustRuntime.trustBroker.revoke(trustGrant.grantId, 'provider-media-execution-finished');
      }
    },
  };
};

export type ProviderExecutionBroker = ReturnType<typeof createProviderExecutionBroker>;
export { PROVIDER_EXECUTION_ORIGIN };
