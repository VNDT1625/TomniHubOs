import { createHash, randomUUID } from 'node:crypto';
import type { TomnyHostedBalanceUpdate } from '@/common/types/provider/tomnyHostedModelChannels';
import type { AccountSessionService } from './security/accountSession/accountSessionService';

export const TOMNY_HOSTED_PRICING_UNIT = 'TOM/1K_TOTAL_TOKENS' as const;
export const TOMNY_HOSTED_ROUNDING = 'CEIL_TO_0.000001_TOM' as const;
export const TOMNY_MICRO_UNITS_PER_TOM = 1_000_000;

/** Convert a wire-format TOM amount to the integer microTOM ledger unit. */
export const toTomMicroUnits = (amountTOM: number): number => {
  if (!Number.isFinite(amountTOM) || amountTOM < 0) {
    throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
  }
  const microUnits = Math.round(amountTOM * TOMNY_MICRO_UNITS_PER_TOM);
  if (!Number.isSafeInteger(microUnits) || Math.abs(amountTOM - microUnits / TOMNY_MICRO_UNITS_PER_TOM) > 1e-10) {
    throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
  }
  return microUnits;
};

/** Generate once per logical invoke; retain the value unchanged for exact retries. */
export const createTomnyHostedIdempotencyKey = (): string => randomUUID();

export type TomnyHostedCanonicalRequest = Readonly<{
  modelId: string;
  messages: readonly TomnyHostedMessage[];
  maxOutputTokens: number;
}>;

/**
 * Cloud v1 canonical request: object keys are deliberately emitted in this
 * order. Each message is normalized to role then content, matching the wire
 * contract and keeping retry hashing stable across renderer object shapes.
 */
export const createTomnyHostedCanonicalRequest = (
  input: TomnyHostedCanonicalRequest
): TomnyHostedCanonicalRequest => ({
  modelId: input.modelId,
  messages: input.messages.map((message) => ({ role: message.role, content: message.content })),
  maxOutputTokens: input.maxOutputTokens,
});

export const serializeTomnyHostedCanonicalRequest = (
  input: TomnyHostedCanonicalRequest
): string => JSON.stringify(createTomnyHostedCanonicalRequest(input));

/** SHA-256 lowercase hex digest used by Cloud v1 for idempotency replay matching. */
export const hashTomnyHostedCanonicalRequest = (input: TomnyHostedCanonicalRequest): string =>
  createHash('sha256').update(serializeTomnyHostedCanonicalRequest(input), 'utf8').digest('hex');

export type TomnyHostedModel = Readonly<{
  id: string;
  name: string;
  capabilities: Readonly<{ thinking: boolean; vision: boolean; tools: boolean }>;
  pricing: Readonly<{ unit: typeof TOMNY_HOSTED_PRICING_UNIT; priceTOM: number }>;
}>;

export type TomnyHostedCatalog = Readonly<{
  version: number;
  currency: 'TOM';
  pricingUnit: typeof TOMNY_HOSTED_PRICING_UNIT;
  rounding: typeof TOMNY_HOSTED_ROUNDING;
  models: readonly TomnyHostedModel[];
}>;
export type TomnyHostedBalance = Readonly<{ balanceTOM: number; currency: 'TOM'; updatedAt: string }>;
export type TomnyHostedMessage = Readonly<{ role: 'system' | 'user' | 'assistant'; content: string }>;
export type TomnyHostedInvokeResult = Readonly<{
  ok: true;
  model: Readonly<{ id: string }>;
  output: Readonly<{ role: 'assistant'; content: string }>;
  usage: Readonly<{ inputTokens: number; outputTokens: number; totalTokens: number }>;
  charge: Readonly<{
    currency: 'TOM';
    unit: typeof TOMNY_HOSTED_PRICING_UNIT;
    reservedTOM: number;
    chargedTOM: number;
    refundedTOM: number;
    balanceTOM: number;
  }>;
}>;

export type TomnyHostedModelSource = Readonly<{
  listModels(): Promise<TomnyHostedCatalog>;
  getBalance(): Promise<TomnyHostedBalance>;
  invoke(input: Readonly<{
    modelId: string;
    messages: readonly TomnyHostedMessage[];
    maxOutputTokens: number;
    idempotencyKey: string;
  }>): Promise<TomnyHostedInvokeResult>;
}>;

export type TomnyHostedModelSourceOptions = Readonly<{
  accountSession: AccountSessionService;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Main-process notification sent to the renderer after every hosted invoke attempt. */
  onBalanceUpdated?: (update: TomnyHostedBalanceUpdate) => void;
}>;

export type TomnyHostedModelErrorCode =
  | 'TOMNY_HOSTED_AUTH_REQUIRED'
  | 'TOMNY_HOSTED_ACCOUNT_CHANGED'
  | 'TOMNY_HOSTED_CONFIGURATION_INVALID'
  | 'TOMNY_HOSTED_RESPONSE_INVALID'
  | 'TOMNY_HOSTED_REQUEST_INVALID'
  | 'TOMNY_HOSTED_NETWORK_FAILED'
  | 'TOM_INSUFFICIENT_BALANCE'
  | 'TOMNY_HOSTED_ACCOUNT_NOT_FOUND'
  | 'TOMNY_HOSTED_MODEL_NOT_FOUND'
  | 'TOMNY_HOSTED_IDEMPOTENCY_CONFLICT'
  | 'TOMNY_HOSTED_IDEMPOTENCY_IN_PROGRESS'
  | 'TOMNY_HOSTED_PROVIDER_UNAVAILABLE'
  | 'TOMNY_HOSTED_PROVIDER_USAGE_INVALID'
  | 'TOMNY_HOSTED_LEDGER_UNAVAILABLE'
  | 'TOMNY_HOSTED_IDENTITY_UNAVAILABLE'
  | 'TOMNY_HOSTED_REQUEST_FAILED';

export class TomnyHostedModelError extends Error {
  public constructor(
    public readonly code: TomnyHostedModelErrorCode,
    public readonly status?: number,
    public readonly details?: Readonly<{ balanceTOM?: number; estimatedPriceTOM?: number }>
  ) {
    super(code);
    this.name = 'TomnyHostedModelError';
  }
}

export const readTomnyHostedApiBaseUrl = (
  environment: Readonly<Record<string, string | undefined>> = process.env
): string | undefined => {
  const value = environment.TOMNY_HOSTED_API_URL?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TomnyHostedModelError('TOMNY_HOSTED_CONFIGURATION_INVALID');
  }
  if ((url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new TomnyHostedModelError('TOMNY_HOSTED_CONFIGURATION_INVALID');
  }
  return url.toString();
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const boundedText = (value: unknown, maximum = 2_048): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= maximum && !/\p{Cc}/u.test(value);
const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const validMicroTomAmount = (value: unknown): value is number => {
  if (!finiteNonNegative(value)) return false;
  const units = Math.round(value * TOMNY_MICRO_UNITS_PER_TOM);
  return Number.isSafeInteger(units) && Math.abs(value - units / TOMNY_MICRO_UNITS_PER_TOM) <= 1e-10;
};

const parseCatalog = (value: unknown): TomnyHostedCatalog => {
  if (!isObject(value) || !Number.isSafeInteger(value.version) || (value.version as number) < 1 ||
      value.currency !== 'TOM' || value.pricingUnit !== TOMNY_HOSTED_PRICING_UNIT ||
      value.rounding !== TOMNY_HOSTED_ROUNDING || !Array.isArray(value.models)) {
    throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
  }
  const models: TomnyHostedModel[] = [];
  const seen = new Set<string>();
  for (const item of value.models) {
    if (!isObject(item) || !boundedText(item.id, 80) || !/^[a-z0-9][a-z0-9._-]{0,79}$/u.test(item.id) ||
        !boundedText(item.name, 120) || !isObject(item.capabilities) || !isObject(item.pricing) ||
        typeof item.capabilities.thinking !== 'boolean' ||
        typeof item.capabilities.vision !== 'boolean' ||
        typeof item.capabilities.tools !== 'boolean' ||
        item.pricing.unit !== TOMNY_HOSTED_PRICING_UNIT ||
        typeof item.pricing.priceTOM !== 'number' || !Number.isFinite(item.pricing.priceTOM) ||
        item.pricing.priceTOM <= 0 || Number(item.pricing.priceTOM.toFixed(6)) !== item.pricing.priceTOM ||
        seen.has(item.id)) {
      throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
    }
    seen.add(item.id);
    models.push({
      id: item.id,
      name: item.name,
      capabilities: {
        thinking: item.capabilities.thinking,
        vision: item.capabilities.vision,
        tools: item.capabilities.tools,
      },
      pricing: { unit: TOMNY_HOSTED_PRICING_UNIT, priceTOM: item.pricing.priceTOM },
    });
  }
  return {
    version: value.version as number,
    currency: 'TOM',
    pricingUnit: TOMNY_HOSTED_PRICING_UNIT,
    rounding: TOMNY_HOSTED_ROUNDING,
    models,
  };
};

const parseBalance = (value: unknown): TomnyHostedBalance => {
  if (!isObject(value) || !validMicroTomAmount(value.balanceTOM) ||
      value.currency !== 'TOM' || !boundedText(value.updatedAt, 64) ||
      !Number.isFinite(Date.parse(value.updatedAt))) {
    throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
  }
  return { balanceTOM: value.balanceTOM, currency: 'TOM', updatedAt: value.updatedAt };
};

const parseInvokeResult = (value: unknown, requestedModel: string): TomnyHostedInvokeResult => {
  if (!isObject(value) || value.ok !== true || !isObject(value.model) ||
      value.model.id !== requestedModel || !isObject(value.output) ||
      value.output.role !== 'assistant' || typeof value.output.content !== 'string' ||
      !isObject(value.usage) || !Number.isSafeInteger(value.usage.inputTokens) ||
      !Number.isSafeInteger(value.usage.outputTokens) || !Number.isSafeInteger(value.usage.totalTokens) ||
      (value.usage.inputTokens as number) < 0 || (value.usage.outputTokens as number) < 0 ||
      (value.usage.totalTokens as number) !== (value.usage.inputTokens as number) + (value.usage.outputTokens as number) ||
      !isObject(value.charge) || value.charge.currency !== 'TOM' ||
      value.charge.unit !== TOMNY_HOSTED_PRICING_UNIT ||
      !validMicroTomAmount(value.charge.reservedTOM) || !validMicroTomAmount(value.charge.chargedTOM) ||
      !validMicroTomAmount(value.charge.refundedTOM) || !validMicroTomAmount(value.charge.balanceTOM)) {
    throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID');
  }
  return {
    ok: true,
    model: { id: requestedModel },
    output: { role: 'assistant', content: value.output.content },
    usage: {
      inputTokens: value.usage.inputTokens as number,
      outputTokens: value.usage.outputTokens as number,
      totalTokens: value.usage.totalTokens as number,
    },
    charge: {
      currency: 'TOM',
      unit: TOMNY_HOSTED_PRICING_UNIT,
      reservedTOM: value.charge.reservedTOM,
      chargedTOM: value.charge.chargedTOM,
      refundedTOM: value.charge.refundedTOM,
      balanceTOM: value.charge.balanceTOM,
    },
  };
};

const mapHttpError = (status: number, payload: unknown): TomnyHostedModelError => {
  const payloadRecord = isObject(payload) ? payload : {};
  const code = typeof payloadRecord.error === 'string' ? payloadRecord.error : '';
  if (status === 401 || code === 'UNAUTHORIZED') return new TomnyHostedModelError('TOMNY_HOSTED_AUTH_REQUIRED', 401);
  if (status === 402 || code === 'TOM_INSUFFICIENT_BALANCE') {
    return new TomnyHostedModelError('TOM_INSUFFICIENT_BALANCE', 402, {
      ...(finiteNonNegative(payloadRecord.balanceTOM) ? { balanceTOM: payloadRecord.balanceTOM } : {}),
      ...(finiteNonNegative(payloadRecord.estimatedPriceTOM) ? { estimatedPriceTOM: payloadRecord.estimatedPriceTOM } : {}),
    });
  }
  if (status === 400) return new TomnyHostedModelError('TOMNY_HOSTED_REQUEST_INVALID', 400);
  if (status === 404 && code === 'TOM_ACCOUNT_NOT_FOUND') return new TomnyHostedModelError('TOMNY_HOSTED_ACCOUNT_NOT_FOUND', 404);
  if (status === 404 && code === 'HOSTED_MODEL_NOT_FOUND') return new TomnyHostedModelError('TOMNY_HOSTED_MODEL_NOT_FOUND', 404);
  if (status === 409 && code === 'IDEMPOTENCY_KEY_REUSED') return new TomnyHostedModelError('TOMNY_HOSTED_IDEMPOTENCY_CONFLICT', 409);
  if (status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') return new TomnyHostedModelError('TOMNY_HOSTED_IDEMPOTENCY_IN_PROGRESS', 409);
  if (status === 503 && code === 'HOSTED_PROVIDER_UNAVAILABLE') return new TomnyHostedModelError('TOMNY_HOSTED_PROVIDER_UNAVAILABLE', 503);
  if (status === 502 && code === 'PROVIDER_USAGE_INVALID') return new TomnyHostedModelError('TOMNY_HOSTED_PROVIDER_USAGE_INVALID', 502);
  if (status === 503 && code === 'LEDGER_UNAVAILABLE') return new TomnyHostedModelError('TOMNY_HOSTED_LEDGER_UNAVAILABLE', 503);
  if (status === 503 && code === 'IDENTITY_UNAVAILABLE') return new TomnyHostedModelError('TOMNY_HOSTED_IDENTITY_UNAVAILABLE', 503);
  if (status >= 500) return new TomnyHostedModelError('TOMNY_HOSTED_REQUEST_FAILED', status);
  return new TomnyHostedModelError('TOMNY_HOSTED_REQUEST_INVALID', status);
};

/** Main-only client for the frozen Tomny-hosted v1 contract. */
export const createTomnyHostedModelSource = (options: TomnyHostedModelSourceOptions): TomnyHostedModelSource => {
  const configuredBaseUrl = options.baseUrl ?? readTomnyHostedApiBaseUrl();
  if (!configuredBaseUrl) throw new TomnyHostedModelError('TOMNY_HOSTED_CONFIGURATION_INVALID');
  let baseUrl: URL;
  try {
    baseUrl = new URL(configuredBaseUrl);
  } catch {
    throw new TomnyHostedModelError('TOMNY_HOSTED_CONFIGURATION_INVALID');
  }
  if ((baseUrl.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname)) ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash || baseUrl.pathname !== '/') {
    throw new TomnyHostedModelError('TOMNY_HOSTED_CONFIGURATION_INVALID');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 15_000, 1_000), 60_000);

  const request = async (path: string, init?: RequestInit): Promise<unknown> => {
    let session;
    try {
      session = options.accountSession.requireOnlineSession();
    } catch {
      throw new TomnyHostedModelError('TOMNY_HOSTED_AUTH_REQUIRED');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetchImpl(new URL(path, baseUrl), {
          ...init,
          redirect: 'error',
          signal: controller.signal,
          headers: {
            accept: 'application/json',
            authorization: 'Bearer ' + session.accessToken,
            ...(init?.body ? { 'content-type': 'application/json' } : {}),
            ...init?.headers,
          },
        });
      } catch {
        throw new TomnyHostedModelError('TOMNY_HOSTED_NETWORK_FAILED');
      }
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > 1_048_576) {
        throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID', response.status);
      }
      let payload: unknown;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        throw new TomnyHostedModelError('TOMNY_HOSTED_RESPONSE_INVALID', response.status);
      }
      if (!response.ok) throw mapHttpError(response.status, payload);
      try {
        if (options.accountSession.requireOnlineSession().accountId !== session.accountId) {
          throw new TomnyHostedModelError('TOMNY_HOSTED_ACCOUNT_CHANGED');
        }
      } catch (error) {
        if (error instanceof TomnyHostedModelError) throw error;
        throw new TomnyHostedModelError('TOMNY_HOSTED_ACCOUNT_CHANGED');
      }
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  };

  const getBalance = async (): Promise<TomnyHostedBalance> =>
    parseBalance(await request('/v1/billing/tom-balance'));

  const refreshBalance = async (): Promise<void> => {
    let update: TomnyHostedBalanceUpdate;
    try {
      update = { status: 'refreshed', balance: await getBalance() };
    } catch (error) {
      update = {
        status: 'unavailable',
        error: {
          code: error instanceof TomnyHostedModelError ? error.code : 'TOMNY_HOSTED_BALANCE_REFRESH_FAILED',
        },
      };
    }
    try {
      options.onBalanceUpdated?.(update);
    } catch {
      // A closed renderer must never turn a successful model invocation into a failure.
    }
  };

  return {
    async listModels() {
      return parseCatalog(await request('/v1/models/tomny-hosted'));
    },
    async getBalance() {
      return getBalance();
    },
    async invoke(input) {
      if (!boundedText(input.modelId, 80) || !/^[a-z0-9][a-z0-9._-]{0,79}$/u.test(input.modelId) ||
          !Array.isArray(input.messages) || input.messages.length < 1 || input.messages.length > 64 ||
          !Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens < 1 || input.maxOutputTokens > 8192 ||
          !boundedText(input.idempotencyKey, 128) || !/^[\x21-\x7e]{8,128}$/u.test(input.idempotencyKey) ||
          input.messages.some((message) => !isObject(message) ||
            !['system', 'user', 'assistant'].includes(String(message.role)) ||
            typeof message.content !== 'string' || !message.content.length || message.content.length > 100_000)) {
        throw new TomnyHostedModelError('TOMNY_HOSTED_REQUEST_INVALID', 400);
      }
      const canonicalRequest = createTomnyHostedCanonicalRequest(input);
      try {
        const payload = await request('/v1/models/tomny-hosted/' + encodeURIComponent(canonicalRequest.modelId) + '/invoke', {
          method: 'POST',
          headers: { 'Idempotency-Key': input.idempotencyKey },
          body: JSON.stringify({
            messages: canonicalRequest.messages,
            maxOutputTokens: canonicalRequest.maxOutputTokens,
          }),
        });
        return parseInvokeResult(payload, input.modelId);
      } finally {
        // Refresh asynchronously so the chat response/error is never delayed by a second GET.
        void refreshBalance();
      }
    },
  };
};

export const getTomnyHostedCatalogAvailability = (
  catalog: TomnyHostedCatalog
): 'available' | 'no-approved-models' => catalog.models.length > 0 ? 'available' : 'no-approved-models';

export const resolveTomnyHostedDefaultModel = (
  catalog: TomnyHostedCatalog,
  selectedModelId?: string
): TomnyHostedModel | undefined =>
  catalog.models.find((model) => model.id === selectedModelId) ?? catalog.models[0];
