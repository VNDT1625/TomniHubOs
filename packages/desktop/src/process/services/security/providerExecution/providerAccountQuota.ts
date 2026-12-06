/**
 * Quota window normalization adapted from open-sse/services/usage/codex.js.
 * Copyright (c) 2024-2026 decolua and contributors. SPDX-License-Identifier: MIT.
 */
import type { ProviderAccountQuota } from '@/common/types/provider/providerOAuthChannels';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';

const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const percent = (v: unknown): number | undefined => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
};
const reset = (v: unknown): string | undefined => {
  if (typeof v !== 'number' && typeof v !== 'string') return undefined;
  const n = typeof v === 'number' || /^\d+$/u.test(v) ? Number(v) : undefined;
  const date = n === undefined ? new Date(v) : new Date(n < 1e12 ? n * 1000 : n);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
};
export const parseCodexAccountQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const data = object(value);
  const windows: ProviderAccountQuota['windows'][number][] = [];
  const append = (id: string, input: unknown) => {
    const outer = object(input);
    const limit = object(outer.rate_limit ?? outer);
    for (const [key, label] of [
      ['primary', 'Primary'],
      ['secondary', 'Secondary'],
    ] as const) {
      const window = object(limit[key + '_window'] ?? limit[key]);
      const used = percent(window.used_percent ?? window.percent_used);
      if (used === undefined) continue;
      const resetAt = reset(window.reset_at ?? window.resets_at ?? window.resetAt);
      const seconds = window.limit_window_seconds;
      windows.push({
        id: id + ':' + key,
        label: id + ' · ' + (typeof seconds === 'number' && seconds > 0 ? seconds / 3600 + ' h' : label),
        remaining: 100 - used,
        limit: 100,
        unit: 'percent',
        ...(resetAt ? { resetAt } : {}),
      });
    }
  };
  const byId = object(data.rate_limits_by_limit_id);
  append('Codex', data.rate_limit ?? data.rate_limits ?? byId.codex);
  append('Review', data.code_review_rate_limit ?? data.review_rate_limit ?? byId.code_review);
  append('Spark', data.spark_rate_limit ?? byId.spark);
  if (Array.isArray(data.additional_rate_limits)) {
    for (const [index, entry] of data.additional_rate_limits.slice(0, 32).entries()) {
      const row = object(entry);
      append('Additional ' + (index + 1), row);
    }
  }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};

const nonnegative = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
/** OpenRouter's documented /key endpoint describes the current API key, not the entire billing account. */
export const parseOpenRouterAccountQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const data = object(object(value).data);
  const windows: ProviderAccountQuota['windows'][number][] = [];
  const add = (id: string, label: string, remaining: unknown, limit: unknown, unit: string, resetAt?: unknown) => {
    const r = nonnegative(remaining),
      l = nonnegative(limit);
    if (r === undefined || l === undefined || r > l) return;
    const at = reset(resetAt);
    windows.push({ id, label, remaining: r, limit: l, unit, ...(at ? { resetAt: at } : {}) });
  };
  add('key-budget', 'API key budget', data.limit_remaining, data.limit, 'USD');
  const free = object(data.free_model_daily_requests);
  add('free-daily', 'Free model daily requests', free.remaining, free.limit, 'requests');
  const budget = object(data.effective_budget);
  add('effective-budget', 'Effective budget', budget.remaining_usd, budget.limit_usd, 'USD', budget.resets_at);
  const spend = {
    total: nonnegative(data.usage),
    daily: nonnegative(data.usage_daily),
    weekly: nonnegative(data.usage_weekly),
    monthly: nonnegative(data.usage_monthly),
    currency: 'USD' as const,
  };
  return {
    status: windows.length ? 'reported' : 'unknown',
    observedAt,
    windows,
    ...(Object.values(spend).some((v) => typeof v === 'number') ? { spend } : {}),
  };
};
export const fetchOpenRouterAccountQuota = async (
  access: string,
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  try {
    const response = await request(new URL('https://openrouter.ai/api/v1/key'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { status: 'unknown', observedAt, windows: [] };
    return parseOpenRouterAccountQuota(await response.json(), observedAt);
  } catch {
    return { status: 'unknown', observedAt, windows: [] };
  }
};

/** OpenCode Go's documented subscription meters, scoped to the supplied key. */
export const parseOpenCodeGoQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const usage = object(object(value).usage);
  const windows: ProviderAccountQuota['windows'][number][] = [];
  for (const [id, label] of [
    ['rolling', '5 hours'],
    ['weekly', 'Weekly'],
    ['monthly', 'Monthly'],
  ] as const) {
    const row = object(usage[id]);
    if (typeof row.percent !== 'number' || !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100)
      continue;
    const resetAt = reset(row.resetsAt);
    windows.push({
      id,
      label,
      limit: 100,
      remaining: 100 - row.percent,
      unit: 'percent',
      ...(resetAt ? { resetAt } : {}),
    });
  }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const fetchOpenCodeGoQuota = async (
  access: string,
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  try {
    const response = await request(new URL('https://opencode.ai/inference/go/v1/usage'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return parseOpenCodeGoQuota(await response.json(), observedAt);
  } catch {
    /* no quota reported */
  }
  return { status: 'unknown', observedAt, windows: [] };
};
/** ClinePass subscription limits. Missing/invalid windows stay unknown. */
export const parseClinePassQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const outer = object(value);
  if (outer.success === false) return { status: 'unknown', observedAt, windows: [] };
  const data = object(outer.data ?? outer);
  const rows = Array.isArray(data.limits) ? data.limits : [];
  const windows: ProviderAccountQuota['windows'][number][] = [];
  for (const [id, label] of [
    ['five_hour', '5 hours'],
    ['weekly', 'Weekly'],
    ['monthly', 'Monthly'],
  ] as const) {
    const row = rows.map(object).find((v) => v.type === id);
    if (!row || typeof row.percentUsed !== 'number') continue;
    const used = percent(row.percentUsed);
    if (used === undefined) continue;
    const resetAt = reset(row.resetsAt);
    windows.push({ id, label, limit: 100, remaining: 100 - used, unit: 'percent', ...(resetAt ? { resetAt } : {}) });
  }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const fetchClinePassQuota = async (
  access: string,
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  try {
    const response = await request(new URL('https://api.cline.bot/api/v1/users/me/plan/usage-limits'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return parseClinePassQuota(await response.json(), observedAt);
  } catch {
    /* Provider did not report quota. */
  }
  return { status: 'unknown', observedAt, windows: [] };
};
/** GLM Coding Plan window normalization adapted from 9Router open-sse/services/usage/glm.js (MIT).
 * Keep token and credit limits distinct, and never interpret absent percentages as zero.
 */
export const parseGlmCodingQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const outer = object(value);
  if (outer.success === false) return { status: 'unknown', observedAt, windows: [] };
  const data = object(outer.data);
  const rows = Array.isArray(data.limits) ? data.limits : [];
  const windows: ProviderAccountQuota['windows'][number][] = [];
  const seen = new Set<string>();
  for (const raw of rows.slice(0, 64)) {
    const row = object(raw);
    if (row.type !== 'TOKENS_LIMIT' && row.type !== 'CREDIT_LIMIT') continue;
    const used = percent(row.percentage);
    if (used === undefined) continue;
    const n = typeof row.number === 'number' && Number.isFinite(row.number) && row.number > 0 ? row.number : undefined;
    const period = row.unit === 3 && n ? String(n) + 'h' : row.unit === 6 ? '7d' : n ? 'period-' + n : 'unknown';
    const id = row.type + ':' + period;
    if (seen.has(id)) continue;
    seen.add(id);
    const resetAt = reset(row.nextResetTime);
    windows.push({
      id,
      label: (row.type === 'TOKENS_LIMIT' ? 'Tokens' : 'Credits') + ' · ' + period,
      limit: 100,
      remaining: 100 - used,
      unit: 'percent',
      ...(resetAt ? { resetAt } : {}),
    });
  }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const fetchGlmCodingQuota = async (
  access: string,
  region: 'international' | 'china' = 'international',
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  const origin = region === 'china' ? 'https://open.bigmodel.cn' : 'https://api.z.ai';
  try {
    const response = await request(new URL('/api/monitor/usage/quota/limit', origin), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return parseGlmCodingQuota(await response.json(), observedAt);
  } catch {
    /* quota unavailable */
  }
  return { status: 'unknown', observedAt, windows: [] };
};
/** MiniMax's public Token Plan quota, adapted from the 9Router MiniMax usage parser (MIT).
 * This endpoint is for user-provided plan API keys, not agent OAuth tokens.
 */
export const parseMiniMaxPlanQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const data = object(value);
  const status = object(data.base_resp ?? data.baseResp);
  if (
    (status.status_code !== undefined && status.status_code !== 0) ||
    (status.statusCode !== undefined && status.statusCode !== 0)
  )
    return { status: 'unknown', observedAt, windows: [] };
  const raw = data.model_remains ?? data.modelRemains;
  const windows: ProviderAccountQuota['windows'][number][] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw))
    for (const item of raw.slice(0, 64)) {
      const row = object(item);
      const original = row.model_name ?? row.modelName;
      if (typeof original !== 'string' || !original.trim() || original.length > 128) continue;
      const name = ['MiniMax-M*', 'general'].includes(original) ? 'M-series' : original;
      for (const [period, stem, camel, resetKey, resetCamel, endKey, endCamel] of [
        ['5h', 'current_interval', 'currentInterval', 'remains_time', 'remainsTime', 'end_time', 'endTime'],
        [
          '7d',
          'current_weekly',
          'currentWeekly',
          'weekly_remains_time',
          'weeklyRemainsTime',
          'weekly_end_time',
          'weeklyEndTime',
        ],
      ] as const) {
        const id = name + ':' + period;
        if (seen.has(id)) continue;
        const reported = percent(row[stem + '_remaining_percent'] ?? row[camel + 'RemainingPercent']);
        const limit = nonnegative(row[stem + '_total_count'] ?? row[camel + 'TotalCount']);
        const used = nonnegative(row[stem + '_usage_count'] ?? row[camel + 'UsageCount']);
        const remaining =
          reported !== undefined
            ? reported
            : limit !== undefined && limit > 0 && used !== undefined && used <= limit
              ? limit - used
              : undefined;
        if (remaining === undefined) continue;
        const duration = nonnegative(row[resetKey] ?? row[resetCamel]);
        const resetAt =
          duration && duration <= 31 * 86400000
            ? new Date(observedAt + duration).toISOString()
            : reset(row[endKey] ?? row[endCamel]);
        seen.add(id);
        windows.push({
          id,
          label: name + ' · ' + period,
          limit: reported !== undefined ? 100 : limit!,
          remaining,
          unit: reported !== undefined ? 'percent' : 'count',
          ...(resetAt ? { resetAt } : {}),
        });
      }
    }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const fetchMiniMaxPlanQuota = async (
  access: string,
  region: 'international' | 'china',
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  const origin = region === 'china' ? 'https://www.minimaxi.com' : 'https://www.minimax.io';
  try {
    const response = await request(new URL('/v1/token_plan/remains', origin), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return parseMiniMaxPlanQuota(await response.json(), observedAt);
  } catch {
    /* quota unavailable */
  }
  return { status: 'unknown', observedAt, windows: [] };
};
/** Grok CLI billing windows from the reference 9Router parser. Only reported
 * finite limits are shown; prepaid balances are not treated as full quotas. */
export const parseGrokCliQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const root = object(value),
    config = object(root.config ?? root);
  const val = (v: unknown) => nonnegative(typeof v === 'object' && v !== null ? object(v).val : v);
  const windows: ProviderAccountQuota['windows'][number][] = [];
  const resetAt = reset(
    config.billingPeriodEnd ?? config.billing_period_end ?? object(config.currentPeriod).end ?? root.billingPeriodEnd
  );
  const add = (id: string, label: string, limit: unknown, used: unknown) => {
    const l = val(limit),
      u = val(used);
    if (l === undefined || l <= 0 || u === undefined) return;
    windows.push({
      id,
      label,
      limit: l,
      remaining: Math.max(0, l - u),
      unit: 'credits',
      ...(resetAt ? { resetAt } : {}),
    });
  };
  add(
    'monthly-included',
    'Monthly included',
    config.monthlyLimit ?? config.monthly_limit ?? root.monthlyLimit,
    config.includedUsed ?? config.included_used ?? root.includedUsed
  );
  add('on-demand', 'On-demand', config.onDemandCap ?? root.onDemandCap, config.onDemandUsed ?? root.onDemandUsed);
  const used = val(config.creditUsagePercent ?? config.credit_usage_percent ?? root.creditUsagePercent);
  if (used !== undefined && used <= 100)
    windows.push({
      id: 'shared-pool',
      label: 'Shared subscription pool',
      limit: 100,
      remaining: 100 - used,
      unit: 'percent',
    });
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const fetchGrokCliQuota = async (
  access: string,
  request = createPinnedProviderDiscoveryFetch()
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  if (process.env.TOMNY_GROK_CLI_APPROVED !== '1') return { status: 'unsupported', observedAt, windows: [] };
  try {
    const response = await request(new URL('https://cli-chat-proxy.grok.com/v1/billing?format=credits'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json', 'User-Agent': 'Tomny' },
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return parseGrokCliQuota(await response.json(), observedAt);
  } catch {
    /* No quota reported. */
  }
  return { status: 'unknown', observedAt, windows: [] };
};
/** Explicitly configured, read-only provider endpoint; no redirect or token exposure to renderer. */
export const fetchCodexAccountQuota = async (
  access: string,
  request: typeof fetch = fetch
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  // The upstream endpoint is internal and not guaranteed. Opt in only for an authorized client.
  if (process.env.TOMNY_OPENAI_QUOTA_ENABLED !== '1') return { status: 'unsupported', observedAt, windows: [] };
  try {
    const response = await request('https://chatgpt.com/backend-api/wham/usage', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { status: 'unknown', observedAt, windows: [] };
    return parseCodexAccountQuota(await response.json(), observedAt);
  } catch {
    return { status: 'unknown', observedAt, windows: [] };
  }
};
