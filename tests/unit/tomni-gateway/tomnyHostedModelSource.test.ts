import { describe, expect, it, vi } from 'vitest';
import type { AccountSessionService } from '@process/services/security/accountSession/accountSessionService';
import type { TomnyHostedBalanceUpdate } from '@/common/types/provider/tomnyHostedModelChannels';
import {
  createTomnyHostedIdempotencyKey,
  createTomnyHostedModelSource,
  hashTomnyHostedCanonicalRequest,
  serializeTomnyHostedCanonicalRequest,
  getTomnyHostedCatalogAvailability,
  readTomnyHostedApiBaseUrl,
  toTomMicroUnits,
  resolveTomnyHostedDefaultModel,
  TomnyHostedModelError,
  TOMNY_HOSTED_PRICING_UNIT,
  TOMNY_HOSTED_ROUNDING,
  type TomnyHostedCatalog,
} from '@process/services/tomnyHostedModelSource';

const session = { accountId: 'account-1', accessToken: 'fixture-access-token' };
const accountSession = (requireOnlineSession = vi.fn(() => session)) =>
  ({ requireOnlineSession }) as unknown as AccountSessionService;
const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const catalog: TomnyHostedCatalog = {
  version: 1,
  currency: 'TOM',
  pricingUnit: TOMNY_HOSTED_PRICING_UNIT,
  rounding: TOMNY_HOSTED_ROUNDING,
  models: [{
    id: 'tomny-reasoner',
    name: 'Tomny Reasoner',
    capabilities: { thinking: true, vision: false, tools: true },
    pricing: { unit: TOMNY_HOSTED_PRICING_UNIT, priceTOM: 0.012345 },
  }],
};
const invokeResult = {
  ok: true,
  model: { id: 'tomny-reasoner' },
  output: { role: 'assistant', content: 'fixture answer' },
  usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
  charge: {
    currency: 'TOM',
    unit: TOMNY_HOSTED_PRICING_UNIT,
    reservedTOM: 0.026764,
    chargedTOM: 0.001976,
    refundedTOM: 0.024788,
    balanceTOM: 42.499753,
  },
};

describe('Tomny-hosted model source — frozen Cloud v1 contract', () => {
  it('uses integer microTOM for ledger amounts and creates valid per-invocation idempotency keys', () => {
    expect(toTomMicroUnits(42.5)).toBe(42_500_000);
    expect(toTomMicroUnits(0.001)).toBe(1_000);
    expect(() => toTomMicroUnits(0.0000001)).toThrow('TOMNY_HOSTED_RESPONSE_INVALID');
    const key = createTomnyHostedIdempotencyKey();
    expect(key).toMatch(/^[\x21-\x7e]{8,128}$/u);
    expect(key).toHaveLength(36);
  });
  it('serializes and hashes the exact Cloud v1 canonical request in frozen key order', () => {
    const canonical = {
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user' as const, content: 'hello' }],
      maxOutputTokens: 512,
    };
    expect(serializeTomnyHostedCanonicalRequest(canonical)).toBe(
      '{"modelId":"tomny-reasoner","messages":[{"role":"user","content":"hello"}],"maxOutputTokens":512}'
    );
    expect(hashTomnyHostedCanonicalRequest(canonical)).toBe(
      '60ea5c24a0ff3c2d16efd3629944c4420a0376bf6935fecb094498dbd6928441'
    );
    expect(hashTomnyHostedCanonicalRequest({
      ...canonical,
      messages: [{ role: 'user', content: 'hello!' }],
    })).not.toBe(hashTomnyHostedCanonicalRequest(canonical));
  });

  it('reads only a configured HTTPS Cloud origin and fails closed on unsafe or missing configuration', () => {
    expect(readTomnyHostedApiBaseUrl({})).toBeUndefined();
    expect(readTomnyHostedApiBaseUrl({ TOMNY_HOSTED_API_URL: 'https://cloud.tomny.test' })).toBe('https://cloud.tomny.test/');
    expect(() => readTomnyHostedApiBaseUrl({ TOMNY_HOSTED_API_URL: 'http://example.com' })).toThrow('TOMNY_HOSTED_CONFIGURATION_INVALID');
  });

  it('requires an online Tomny account session before any Cloud request', async () => {
    const fetchImpl = vi.fn();
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(vi.fn(() => { throw new Error('ACCOUNT_SESSION_UNAUTHENTICATED'); })),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(source.listModels()).rejects.toMatchObject({ code: 'TOMNY_HOSTED_AUTH_REQUIRED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('loads the versioned catalog, including the exact pricing unit and rounding contract', async () => {
    const fetchImpl = vi.fn(async () => json(catalog));
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(source.listModels()).resolves.toEqual(catalog);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL('https://cloud.tomny.test/v1/models/tomny-hosted'),
      expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer fixture-access-token' }) })
    );
  });

  it('returns an empty catalog without inventing a default model', async () => {
    const empty: TomnyHostedCatalog = { ...catalog, models: [] };
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: vi.fn(async () => json(empty)) as typeof fetch,
    });
    const result = await source.listModels();
    expect(result.models).toEqual([]);
    expect(getTomnyHostedCatalogAvailability(result)).toBe('no-approved-models');
    expect(resolveTomnyHostedDefaultModel(result)).toBeUndefined();
    expect(getTomnyHostedCatalogAvailability(catalog)).toBe('available');
  });

  it('selects the requested default model or the first model when no selection exists', () => {
    expect(resolveTomnyHostedDefaultModel(catalog, 'tomny-reasoner')?.id).toBe('tomny-reasoner');
    expect(resolveTomnyHostedDefaultModel(catalog, 'missing')?.id).toBe('tomny-reasoner');
  });

  it('reads and validates the TOM balance in six-decimal microTOM precision', async () => {
    const balance = { balanceTOM: 125.5, currency: 'TOM', updatedAt: '2026-12-07T12:00:00.000Z' };
    const fetchImpl = vi.fn(async () => json(balance));
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(source.getBalance()).resolves.toEqual(balance);
    expect(fetchImpl).toHaveBeenCalledWith(new URL('https://cloud.tomny.test/v1/billing/tom-balance'), expect.any(Object));
  });

  it('invokes the selected model-specific endpoint and refreshes the balance after success', async () => {
    const balance = { balanceTOM: 42.499753, currency: 'TOM' as const, updatedAt: '2026-12-08T03:40:00.000Z' };
    const onBalanceUpdated = vi.fn();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json(invokeResult))
      .mockResolvedValueOnce(json(balance));
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
      onBalanceUpdated,
    });
    const result = await source.invoke({
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 512,
      idempotencyKey: 'request-123456',
    });
    expect(result).toEqual(invokeResult);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      new URL('https://cloud.tomny.test/v1/models/tomny-hosted/tomny-reasoner/invoke'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Idempotency-Key': 'request-123456' }),
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }], maxOutputTokens: 512 }),
      })
    );
    await vi.waitFor(() => expect(onBalanceUpdated).toHaveBeenCalledWith({ status: 'refreshed', balance }));
    expect(fetchImpl).toHaveBeenNthCalledWith(2, new URL('https://cloud.tomny.test/v1/billing/tom-balance'), expect.any(Object));
  });

  it('refreshes the balance after an insufficient-TOM invoke while preserving price details', async () => {
    const balance = { balanceTOM: 0.001, currency: 'TOM' as const, updatedAt: '2026-12-08T03:40:00.000Z' };
    const onBalanceUpdated = vi.fn();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({
        ok: false,
        error: 'TOM_INSUFFICIENT_BALANCE',
        balanceTOM: 0.001,
        estimatedPriceTOM: 0.002,
      }, 402))
      .mockResolvedValueOnce(json(balance));
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
      onBalanceUpdated,
    });

    await expect(source.invoke({
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 64,
      idempotencyKey: 'request-123456',
    })).rejects.toMatchObject({
      code: 'TOM_INSUFFICIENT_BALANCE',
      details: { balanceTOM: 0.001, estimatedPriceTOM: 0.002 },
    });
    await vi.waitFor(() => expect(onBalanceUpdated).toHaveBeenCalledWith({ status: 'refreshed', balance }));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('emits a typed unavailable balance update when the post-invoke refresh fails', async () => {
    const updates: TomnyHostedBalanceUpdate[] = [];
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json(invokeResult))
      .mockRejectedValueOnce(new Error('offline'));
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
      onBalanceUpdated: (update: TomnyHostedBalanceUpdate): void => { updates.push(update); },
    });

    await expect(source.invoke({
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 64,
      idempotencyKey: 'request-123456',
    })).resolves.toEqual(invokeResult);
    await vi.waitFor(() => expect(updates).toEqual([{
      status: 'unavailable',
      error: { code: 'TOMNY_HOSTED_NETWORK_FAILED' },
    }]));
  });

  it('maps the frozen 401, 402, 400, 404 and 409 Cloud errors without losing insufficient-balance details', async () => {
    const cases = [
      [401, { ok: false, error: 'UNAUTHORIZED' }, 'TOMNY_HOSTED_AUTH_REQUIRED'],
      [402, { ok: false, error: 'TOM_INSUFFICIENT_BALANCE', balanceTOM: 0.001, estimatedPriceTOM: 0.002 }, 'TOM_INSUFFICIENT_BALANCE'],
      [400, { ok: false, error: 'IDEMPOTENCY_KEY_REQUIRED' }, 'TOMNY_HOSTED_REQUEST_INVALID'],
      [404, { ok: false, error: 'TOM_ACCOUNT_NOT_FOUND' }, 'TOMNY_HOSTED_ACCOUNT_NOT_FOUND'],
      [404, { ok: false, error: 'HOSTED_MODEL_NOT_FOUND' }, 'TOMNY_HOSTED_MODEL_NOT_FOUND'],
      [409, { ok: false, error: 'IDEMPOTENCY_KEY_REUSED' }, 'TOMNY_HOSTED_IDEMPOTENCY_CONFLICT'],
      [409, { ok: false, error: 'IDEMPOTENCY_IN_PROGRESS' }, 'TOMNY_HOSTED_IDEMPOTENCY_IN_PROGRESS'],
      [503, { ok: false, error: 'HOSTED_PROVIDER_UNAVAILABLE' }, 'TOMNY_HOSTED_PROVIDER_UNAVAILABLE'],
      [502, { ok: false, error: 'PROVIDER_USAGE_INVALID' }, 'TOMNY_HOSTED_PROVIDER_USAGE_INVALID'],
    ] as const;
    for (const [status, payload, code] of cases) {
      const source = createTomnyHostedModelSource({
        accountSession: accountSession(),
        baseUrl: 'https://cloud.tomny.test',
        fetchImpl: vi.fn(async () => json(payload, status)) as typeof fetch,
      });
      await expect(source.invoke({
        modelId: 'tomny-reasoner',
        messages: [{ role: 'user', content: 'hello' }],
        maxOutputTokens: 64,
        idempotencyKey: 'request-123456',
      })).rejects.toMatchObject({ code, status });
    }
    const insufficient = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: vi.fn(async () => json(cases[1][1], 402)) as typeof fetch,
    });
    await expect(insufficient.invoke({
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 64,
      idempotencyKey: 'request-123456',
    })).rejects.toMatchObject({
      code: 'TOM_INSUFFICIENT_BALANCE',
      details: { balanceTOM: 0.001, estimatedPriceTOM: 0.002 },
    });
  });

  it('fails closed on network errors, account changes and malformed model responses', async () => {
    const network = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: vi.fn(async () => { throw new Error('offline'); }) as typeof fetch,
    });
    await expect(network.listModels()).rejects.toMatchObject({ code: 'TOMNY_HOSTED_NETWORK_FAILED' });

    const requireOnlineSession = vi.fn()
      .mockReturnValueOnce(session)
      .mockReturnValueOnce({ ...session, accountId: 'account-2' });
    const switched = createTomnyHostedModelSource({
      accountSession: accountSession(requireOnlineSession),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: vi.fn(async () => json(catalog)) as typeof fetch,
    });
    await expect(switched.listModels()).rejects.toMatchObject({ code: 'TOMNY_HOSTED_ACCOUNT_CHANGED' });

    const invalid = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: vi.fn(async () => json({ ...catalog, models: [{ id: 'bad' }] })) as typeof fetch,
    });
    await expect(invalid.listModels()).rejects.toBeInstanceOf(TomnyHostedModelError);
  });

  it('rejects unsafe origins and invalid invocation input before network egress', async () => {
    expect(() => createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'http://example.com',
    })).toThrow('TOMNY_HOSTED_CONFIGURATION_INVALID');
    const fetchImpl = vi.fn();
    const source = createTomnyHostedModelSource({
      accountSession: accountSession(),
      baseUrl: 'https://cloud.tomny.test',
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(source.invoke({
      modelId: 'tomny-reasoner',
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 64,
      idempotencyKey: 'short',
    })).rejects.toMatchObject({ code: 'TOMNY_HOSTED_REQUEST_INVALID', status: 400 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
