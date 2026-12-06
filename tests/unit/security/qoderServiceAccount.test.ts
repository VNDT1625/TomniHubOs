import { describe, expect, it, vi } from 'vitest';
import {
  approvedQoderServiceBase,
  requireQoderServiceBinding,
  exchangeQoderServiceToken,
} from '@process/services/security/providerExecution/qoderServiceAccount';
const key = 'example-service-key';
describe('Qoder service-account authorization', () => {
  it('allows only the exact configured regional transport, not arbitrary or cross-region URLs', () => {
    const env = {
      TOMNY_QODER_APPROVED_BASE_URL: 'https://api.qoder.sh/v1/',
      TOMNY_QODER_CN_APPROVED_BASE_URL: 'https://api.qoder.com.cn/v1',
    };
    const p = {
      platform: 'qoder-service',
      base_url: 'https://api.qoder.sh/v1',
      auth_type: 'api-key' as const,
      is_full_url: false,
    };
    expect(requireQoderServiceBinding(p, env)).toBe('global');
    expect(
      requireQoderServiceBinding({ ...p, platform: 'qoder-cn-service', base_url: 'https://api.qoder.com.cn/v1' }, env)
    ).toBe('china');
    for (const changed of [
      { base_url: 'https://other.qoder.sh/v1' },
      { base_url: 'https://api.qoder.com.cn/v1' },
      { auth_type: 'oauth' as const },
      { is_full_url: true },
    ])
      expect(() => requireQoderServiceBinding({ ...p, ...changed }, env)).toThrow(
        'QODER_SERVICE_TRANSPORT_NOT_APPROVED'
      );
    expect(() => requireQoderServiceBinding(p, {})).toThrow('QODER_SERVICE_TRANSPORT_NOT_APPROVED');
    for (const value of [
      'https://qoder.sh.example.test/v1',
      'https://api.qoder.sh:444/v1',
      'http://api.qoder.sh/v1',
      'https://user@api.qoder.sh/v1',
      'https://api.qoder.sh/v1?x=y',
    ])
      expect(approvedQoderServiceBase('global', { TOMNY_QODER_APPROVED_BASE_URL: value })).toBeUndefined();
    expect(requireQoderServiceBinding({ ...p, platform: 'custom' }, env)).toBeUndefined();
  });
  it('exchanges credentials separately in each region and requests only the needed scope', async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ access_token: 'short-lived-sat', expires_in: 3600 })
    );
    expect(await exchangeQoderServiceToken('global', key, 'models.read', undefined, request as typeof fetch)).toBe(
      'short-lived-sat'
    );
    expect(await exchangeQoderServiceToken('china', key, 'chat.completions', undefined, request as typeof fetch)).toBe(
      'short-lived-sat'
    );
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      'https://openapi.qoder.sh/api/v1/serviceToken/exchange',
      'https://openapi.qoder.com.cn/api/v1/serviceToken/exchange',
    ]);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      grant_type: 'client_credentials',
      audience: 'qoder',
      scope: 'models.read',
      ttl_seconds: 3600,
    });
    expect(JSON.parse(String(request.mock.calls[1][1]?.body)).scope).toBe('chat.completions');
    expect(request.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key },
    });
  });
  it('fails closed for invalid grants, denied permissions, and cancellation', async () => {
    const request = vi.fn(async () => Response.json({ access_token: 'sat' }));
    for (const payload of [
      { access_token: key },
      { access_token: 'sat', expires_in: 0 },
      { access_token: 'sat', expires_in: 3601 },
      { access_token: 'sat', scope: 'unrelated' },
      { access_token: 'invalid\nvalue' },
    ]) {
      request.mockResolvedValueOnce(Response.json(payload));
      await expect(
        exchangeQoderServiceToken('global', key, 'chat.completions', undefined, request as typeof fetch)
      ).rejects.toThrow('PROVIDER_OAUTH_TOKEN_INVALID');
    }
    request.mockResolvedValueOnce(Response.json({}, { status: 403 }));
    await expect(
      exchangeQoderServiceToken('global', key, 'chat.completions', undefined, request as typeof fetch)
    ).rejects.toThrow('PROVIDER_OAUTH_PERMISSION_REQUIRED');
    const c = new AbortController();
    c.abort();
    request.mockClear();
    await expect(
      exchangeQoderServiceToken('global', key, 'models.read', c.signal, request as typeof fetch)
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
