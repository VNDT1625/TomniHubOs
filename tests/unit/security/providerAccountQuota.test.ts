import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCodexAccountQuota,
  parseCodexAccountQuota,
  parseOpenRouterAccountQuota,
  parseOpenCodeGoQuota,
  fetchOpenCodeGoQuota,
  parseClinePassQuota,
  fetchClinePassQuota,
  parseGlmCodingQuota,
  fetchGlmCodingQuota,
  parseMiniMaxPlanQuota,
  fetchMiniMaxPlanQuota,
  parseGrokCliQuota,
} from '@process/services/security/providerExecution/providerAccountQuota';

describe('provider account quota', () => {
  const previous = process.env.TOMNY_OPENAI_QUOTA_ENABLED;
  afterEach(() => {
    if (previous === undefined) delete process.env.TOMNY_OPENAI_QUOTA_ENABLED;
    else process.env.TOMNY_OPENAI_QUOTA_ENABLED = previous;
  });
  it('normalizes separate primary, secondary and review windows without inventing data', () => {
    const q = parseCodexAccountQuota(
      {
        rate_limit: {
          primary_window: { used_percent: 35, reset_at: 1800000000, limit_window_seconds: 18000 },
          secondary_window: { used_percent: 100 },
        },
        code_review_rate_limit: { primary_window: { percent_used: 0 } },
        spark_rate_limit: { primary_window: { used_percent: null } },
      },
      123
    );
    expect(q.status).toBe('reported');
    expect(q.observedAt).toBe(123);
    expect(q.windows.map((w) => w.remaining)).toEqual([65, 0, 100]);
    expect(q.windows[0].resetAt).toBe(new Date(1800000000000).toISOString());
    expect(parseCodexAccountQuota({ rate_limit: { primary_window: {} } }).status).toBe('unknown');
  });
  it('preserves key budget and spend separately', () => {
    const q = parseOpenRouterAccountQuota(
      { data: { limit: 100, limit_remaining: 70, usage: 30, usage_daily: 3, usage_weekly: 10, usage_monthly: 20 } },
      123
    );
    expect(q.windows[0]).toMatchObject({ remaining: 70, limit: 100 });
    expect(q.spend).toMatchObject({ total: 30, daily: 3, weekly: 10, monthly: 20 });
    expect(q.observedAt).toBe(123);
  });
  it('normalizes OpenCode Go subscription windows without treating absent usage as zero', async () => {
    const result = parseOpenCodeGoQuota(
      {
        usage: {
          rolling: { status: 'ok', percent: 30, resetsAt: '2026-12-03T17:00:00Z' },
          weekly: { status: 'rate-limited', percent: 100 },
          monthly: { percent: 50 },
        },
      },
      123
    );
    expect(result.windows.map((w) => [w.id, w.remaining])).toEqual([
      ['rolling', 70],
      ['weekly', 0],
      ['monthly', 50],
    ]);
    expect(result.windows[0].resetAt).toBe('2026-12-03T17:00:00.000Z');
    expect(
      parseOpenCodeGoQuota({
        usage: { rolling: { percent: null }, weekly: { percent: -1 }, monthly: { percent: 101 } },
      }).status
    ).toBe('unknown');
    const request = vi.fn(async (_url: URL, _init?: RequestInit) => new Response('', { status: 403 }));
    expect((await fetchOpenCodeGoQuota('test-key', request as never)).status).toBe('unknown');
    expect(String(request.mock.calls[0][0])).toBe('https://opencode.ai/inference/go/v1/usage');
  });
  it('normalizes ClinePass subscription windows without fabricating missing quota', async () => {
    const q = parseClinePassQuota(
      {
        success: true,
        data: {
          limits: [
            { type: 'five_hour', percentUsed: 35, resetsAt: '2026-12-04T05:00:00Z' },
            { type: 'weekly', percentUsed: 100 },
            { type: 'monthly', percentUsed: null },
          ],
        },
      },
      123
    );
    expect(q.windows.map((w) => [w.id, w.remaining])).toEqual([
      ['five_hour', 65],
      ['weekly', 0],
    ]);
    expect(q.windows[0].resetAt).toBe('2026-12-04T05:00:00.000Z');
    expect(q.observedAt).toBe(123);
    expect(parseClinePassQuota({ success: false, data: { limits: [{ type: 'weekly', percentUsed: 0 }] } }).status).toBe(
      'unknown'
    );
    const request = vi.fn(async (_url: URL, _init?: RequestInit) => new Response('', { status: 403 }));
    expect((await fetchClinePassQuota('test-key', request as never)).status).toBe('unknown');
    expect(String(request.mock.calls[0][0])).toBe('https://api.cline.bot/api/v1/users/me/plan/usage-limits');
  });
  it('keeps GLM token and credit quota windows distinct and routes only to their region', async () => {
    const q = parseGlmCodingQuota(
      {
        data: {
          limits: [
            { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 30, nextResetTime: 1800000000000 },
            { type: 'CREDIT_LIMIT', unit: 3, number: 5, percentage: 80 },
            { type: 'TOKENS_LIMIT', unit: 6, number: 7, percentage: 100 },
            { type: 'CREDIT_LIMIT', unit: 6, number: 7, percentage: null },
          ],
        },
      },
      123
    );
    expect(q.windows.map((w) => [w.id, w.remaining])).toEqual([
      ['TOKENS_LIMIT:5h', 70],
      ['CREDIT_LIMIT:5h', 20],
      ['TOKENS_LIMIT:7d', 0],
    ]);
    expect(q.windows[0].resetAt).toBe(new Date(1800000000000).toISOString());
    expect(parseGlmCodingQuota({ data: { limits: [{ type: 'TOKENS_LIMIT' }] } }).status).toBe('unknown');
    const request = vi.fn(async (_url: URL, _init?: RequestInit) => new Response('', { status: 403 }));
    expect((await fetchGlmCodingQuota('test-key', 'china', request as never)).status).toBe('unknown');
    expect(String(request.mock.calls[0][0])).toBe('https://open.bigmodel.cn/api/monitor/usage/quota/limit');
    await fetchGlmCodingQuota('test-key', 'international', request as never);
    expect(String(request.mock.calls[1][0])).toBe('https://api.z.ai/api/monitor/usage/quota/limit');
  });
  it('normalizes MiniMax Token Plan percentage and count windows without mixing units', async () => {
    const q = parseMiniMaxPlanQuota(
      {
        base_resp: { status_code: 0 },
        model_remains: [
          {
            model_name: 'general',
            current_interval_remaining_percent: 30,
            remains_time: 60000,
            current_weekly_total_count: 100,
            current_weekly_usage_count: 20,
          },
          { modelName: 'MiniMax-M*', currentIntervalRemainingPercent: 99 },
          { modelName: 'unknown', currentIntervalTotalCount: 100 },
        ],
      },
      123
    );
    expect(q.windows.map((w) => [w.id, w.remaining, w.limit, w.unit])).toEqual([
      ['M-series:5h', 30, 100, 'percent'],
      ['M-series:7d', 80, 100, 'count'],
    ]);
    expect(q.windows[0].resetAt).toBe(new Date(60123).toISOString());
    expect(parseMiniMaxPlanQuota({ base_resp: { status_code: 1004 }, model_remains: [] }).status).toBe('unknown');
    const request = vi.fn(async (_url: URL, _init?: RequestInit) => new Response('', { status: 403 }));
    expect((await fetchMiniMaxPlanQuota('test-key', 'china', request as never)).status).toBe('unknown');
    expect(String(request.mock.calls[0][0])).toBe('https://www.minimaxi.com/v1/token_plan/remains');
    await fetchMiniMaxPlanQuota('test-key', 'international', request as never);
    expect(String(request.mock.calls[1][0])).toBe('https://www.minimax.io/v1/token_plan/remains');
  });
  it('only displays actually reported Grok subscription limits and avoids synthetic prepaid quotas', () => {
    const q = parseGrokCliQuota(
      {
        config: {
          monthlyLimit: { val: 100 },
          includedUsed: { val: 25 },
          onDemandCap: { val: 50 },
          onDemandUsed: { val: 55 },
          prepaidBalance: { val: 20 },
          creditUsagePercent: { val: 40 },
        },
      },
      123
    );
    expect(q.windows.map((w) => [w.id, w.remaining])).toEqual([
      ['monthly-included', 75],
      ['on-demand', 0],
      ['shared-pool', 60],
    ]);
    expect(parseGrokCliQuota({ config: { monthlyLimit: { val: 100 }, prepaidBalance: { val: 20 } } }).status).toBe(
      'unknown'
    );
  });
  it('does not contact an unapproved endpoint by default', async () => {
    delete process.env.TOMNY_OPENAI_QUOTA_ENABLED;
    const request = vi.fn();
    expect((await fetchCodexAccountQuota('test', request as never)).status).toBe('unsupported');
    expect(request).not.toHaveBeenCalled();
  });
  it('extracts only quota information and handles upstream failures', async () => {
    process.env.TOMNY_OPENAI_QUOTA_ENABLED = '1';
    const request = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ rate_limit: { primary_window: { used_percent: 25 } }, privateField: 'not-returned' })
        )
    );
    const result = await fetchCodexAccountQuota('test', request as never);
    expect(result.windows[0].remaining).toBe(75);
    expect(JSON.stringify(result)).not.toContain('privateField');
    expect(
      (await fetchCodexAccountQuota('test', (async () => new Response('', { status: 403 })) as never)).status
    ).toBe('unknown');
  });
});
