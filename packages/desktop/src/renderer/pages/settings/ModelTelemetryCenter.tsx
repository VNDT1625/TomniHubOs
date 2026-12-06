import React, { useCallback, useEffect, useState } from 'react';
import { Button, Card, Collapse, Input, Modal, Progress, Select, Table, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import type { ProviderAccountQuota } from '@/common/types/provider/providerOAuthChannels';

type Row = Record<string, unknown>;
type QuotaResult = ProviderAccountQuota | { error: string };
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const total = (r: Row): number => num((r.usage as Row | undefined)?.totalCount);
const count = (r: Row, field: string): number => num((r.usage as Row | undefined)?.[field]);
const baseUrl = (p: IProvider): string => p.base_url?.replace(/\/+$/u, '') ?? '';
const isOpenRouter = (p: IProvider): boolean =>
  baseUrl(p) === 'https://openrouter.ai/api/v1' || p.platform === 'openrouter';
const isOpenCodeGo = (p: IProvider): boolean =>
  ['https://opencode.ai/inference/go/openai/v1', 'https://opencode.ai/zen/go/v1'].includes(baseUrl(p));
const isClinePass = (p: IProvider): boolean =>
  p.platform === 'cline-pass' && baseUrl(p) === 'https://api.cline.bot/api/v1';
const isGlmCoding = (p: IProvider): boolean =>
  ['https://api.z.ai/api/coding/paas/v4', 'https://open.bigmodel.cn/api/coding/paas/v4'].includes(baseUrl(p));
const isMiniMaxPlan = (p: IProvider): boolean =>
  ['https://api.minimaxi.com/v1', 'https://api.minimax.io/v1'].includes(baseUrl(p));
const quotaSupported = (p: IProvider): boolean =>
  isMiniMaxPlan(p) || isGlmCoding(p) || p.auth_type === 'oauth' || isOpenRouter(p) || isOpenCodeGo(p) || isClinePass(p);
const providerGroup = (p: IProvider): string =>
  isMiniMaxPlan(p)
    ? 'MiniMax Token Plan'
    : isGlmCoding(p)
      ? 'Z.ai GLM Coding'
      : isOpenCodeGo(p)
        ? 'OpenCode Go'
        : isOpenRouter(p)
          ? 'OpenRouter'
          : isClinePass(p)
            ? 'ClinePass'
            : baseUrl(p) === 'https://api.cline.bot/api/v1'
              ? 'Cline'
              : baseUrl(p) === 'https://ai-gateway.kilo.ai/api/v1'
                ? 'Kilo Gateway'
                : p.platform || p.name;
const csvCell = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+@\-\t\r\n]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
};
const download = (name: string, data: unknown, csv?: string) => {
  const url = URL.createObjectURL(
    new Blob([csv ?? JSON.stringify(data, null, 2)], {
      type: csv === undefined ? 'application/json' : 'text/csv;charset=utf-8',
    })
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const ModelTelemetryCenter: React.FC<{ providers: readonly IProvider[] }> = ({ providers }) => {
  const { t } = useTranslation();
  const tr = (key: string, fallback: string) => t('settings.' + key, { defaultValue: fallback });
  const [detail, setDetail] = useState<'usage' | 'quota' | null>(null);
  const [history, setHistory] = useState<readonly Row[]>([]);
  const [consumers, setConsumers] = useState<readonly { consumerId: string; label: string }[]>([]);
  const [usageError, setUsageError] = useState('');
  const [usageReady, setUsageReady] = useState(false);
  const [quotas, setQuotas] = useState<Record<string, QuotaResult>>({});
  const [loading, setLoading] = useState(false);
  const [providerFilter, setProviderFilter] = useState('');
  const [accountFilter, setAccountFilter] = useState('');
  const [consumerFilter, setConsumerFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [period, setPeriod] = useState('7');
  const [query, setQuery] = useState('');
  const [quotaFilter, setQuotaFilter] = useState('all');

  const refreshUsage = useCallback(async () => {
    try {
      const [h, c] = await Promise.all([
        ipcBridge.modelConsumers.history.invoke({}),
        ipcBridge.modelConsumers.list.invoke(),
      ]);
      if (h.ok) {
        setHistory(h.data);
        setUsageError('');
        setUsageReady(true);
      } else if ('error' in h) setUsageError(h.error);
      if (c.ok) setConsumers(c.data);
    } catch {
      setUsageError('MODEL_HISTORY_UNAVAILABLE');
    }
  }, []);
  const refreshQuota = async (ids?: string[]) => {
    setLoading(true);
    try {
      const accounts = providers.filter((p) => quotaSupported(p) && (!ids || ids.includes(p.id)));
      // Sequential requests avoid overwhelming provider rate limits.
      for (const p of accounts) {
        let result: QuotaResult;
        try {
          const response = await ipcBridge.providerOAuth.quota.invoke({ providerId: p.id });
          result = response.ok ? response.data : { error: 'error' in response ? response.error : 'QUOTA_UNAVAILABLE' };
        } catch {
          result = { error: 'QUOTA_UNAVAILABLE' };
        }
        setQuotas((old) => ({ ...old, [p.id]: result }));
      }
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refreshUsage();
  }, [refreshUsage]);
  const days = Number(period);
  const summaryRecent = history.filter((r) => num(r.startedAt) >= Date.now() - 7 * 86400000);
  const recent = history.filter((r) => !days || num(r.startedAt) >= Date.now() - days * 86400000);
  const lookup = (id: unknown) => providers.find((p) => p.id === id);
  const filtered = recent.filter(
    (r) =>
      (!providerFilter ||
        providerGroup(lookup(r.providerId) ?? ({ platform: 'unknown' } as IProvider)) === providerFilter) &&
      (!accountFilter || r.providerId === accountFilter) &&
      (!consumerFilter || r.consumerId === consumerFilter) &&
      (!modelFilter || r.model === modelFilter)
  );
  const providerOptions = Array.from(new Set(providers.map(providerGroup))).map((value) => ({ value, label: value }));
  const groups = Array.from(new Set(providers.map(providerGroup)));
  const display = (p: IProvider): QuotaResult =>
    quotas[p.id] ??
    (quotaSupported(p)
      ? { status: 'unknown', observedAt: 0, windows: [] }
      : { status: 'unsupported', observedAt: 0, windows: [] });
  const quotaRows = providers
    .filter((p) => (p.name + ' ' + providerGroup(p)).toLowerCase().includes(query.toLowerCase()))
    .filter((p) => {
      const q = display(p);
      if (quotaFilter === 'all') return true;
      if (quotaFilter === 'unknown') return 'error' in q || q.status !== 'reported';
      return (
        !('error' in q) &&
        q.windows.some((w) =>
          quotaFilter === 'empty' ? w.remaining === 0 : w.remaining > 0 && w.limit > 0 && w.remaining / w.limit < 0.2
        )
      );
    });
  const known = providers.filter((p) => {
    const q = display(p);
    return !('error' in q) && q.status === 'reported';
  });
  const quotaExport = () =>
    download(
      'tomny-quota.json',
      quotaRows.map((p) => {
        const q = display(p);
        if ('error' in q) return { provider: providerGroup(p), account: p.name, accountId: p.id, ...q };
        const { spend: _spend, ...quota } = q;
        return { provider: providerGroup(p), account: p.name, accountId: p.id, ...quota };
      })
    );
  const providerSpend = providers
    .filter(
      (p) =>
        isOpenRouter(p) &&
        (!providerFilter || providerGroup(p) === providerFilter) &&
        (!accountFilter || p.id === accountFilter)
    )
    .flatMap((p) => {
      const q = display(p);
      return 'error' in q || !q.spend
        ? []
        : [{ account: p.name, accountId: p.id, observedAt: q.observedAt, ...q.spend }];
    });
  const usageExport = (csv: boolean) => {
    const rows = filtered.map((r) => ({
      requestId: r.requestId,
      provider: lookup(r.providerId)?.name ?? r.providerId,
      accountId: r.providerId,
      consumer: consumers.find((c) => c.consumerId === r.consumerId)?.label ?? r.consumerId,
      model: r.model,
      status: r.status,
      startedAt: r.startedAt,
      durationMs: r.durationMs,
      input: count(r, 'promptCount'),
      output: count(r, 'completionCount'),
      total: total(r),
      source: (r.usage as Row | undefined)?.source,
    }));
    const keys = [
      'requestId',
      'provider',
      'accountId',
      'consumer',
      'model',
      'status',
      'startedAt',
      'durationMs',
      'input',
      'output',
      'total',
      'source',
    ] as const;
    download(
      csv ? 'tomny-usage.csv' : 'tomny-usage.json',
      rows,
      csv
        ? '\uFEFF' + [keys.join(','), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(','))].join('\r\n')
        : undefined
    );
  };
  const open = (mode: 'usage' | 'quota') => {
    setDetail(mode);
    if (mode === 'usage') void refreshUsage();
    else void refreshQuota();
  };
  return (
    <>
      <Card title='Usage & Quota' bordered={false} className='settings-flat-section'>
        <div className='settings-summary-strip'>
          <div className='settings-metric-card'>
            <div className='font-600'>Usage</div>
            <div className='text-22px font-600'>
              {usageError || !usageReady ? '—' : summaryRecent.reduce((a, r) => a + total(r), 0).toLocaleString()}{' '}
              <span className='text-12px text-t-secondary'>tokens</span>
            </div>
            <div className='text-12px text-t-secondary'>
              {usageError || !usageReady
                ? tr('gatewayDataUnavailable', 'Data unavailable')
                : summaryRecent.length + ' requests · ' + tr('gatewayLast7Days', '7 days by default')}
            </div>
            <Button size='small' onClick={() => open('usage')}>
              {tr('gatewayViewMore', 'View details')}
            </Button>
          </div>
          <div className='settings-metric-card'>
            <div className='font-600'>Quota</div>
            <div className='text-22px font-600'>
              {known.length}/{providers.length}{' '}
              <span className='text-12px text-t-secondary'>
                {tr('gatewayQuotaReported', 'accounts with reported quota')}
              </span>
            </div>
            <div className='text-12px text-t-secondary'>
              {groups.length} providers · {providers.length - known.length}{' '}
              {tr('gatewayQuotaUnknown', 'unknown / unsupported')}
            </div>
            <Button size='small' onClick={() => open('quota')}>
              {tr('gatewayViewMore', 'View details')}
            </Button>
          </div>
        </div>
      </Card>
      <Modal
        title={detail === 'quota' ? 'Quota Center' : 'Usage Center'}
        visible={detail !== null}
        onCancel={() => setDetail(null)}
        footer={null}
        style={{ width: 'min(1200px, 94vw)' }}
        unmountOnExit
      >
        <div style={{ maxHeight: '70vh', overflow: 'auto' }} className='flex flex-col gap-12px'>
          {detail === 'usage' ? (
            <>
              <div className='flex flex-wrap gap-8px'>
                <Select
                  allowClear
                  placeholder='Provider'
                  value={providerFilter || undefined}
                  onChange={(v) => {
                    setProviderFilter(v || '');
                    setAccountFilter('');
                  }}
                  options={providerOptions}
                  style={{ width: 150 }}
                />
                <Select
                  allowClear
                  showSearch
                  placeholder='Account'
                  value={accountFilter || undefined}
                  onChange={(v) => setAccountFilter(v || '')}
                  options={providers
                    .filter((p) => !providerFilter || providerGroup(p) === providerFilter)
                    .map((p) => ({ value: p.id, label: p.name }))}
                  style={{ width: 180 }}
                />
                <Select
                  allowClear
                  showSearch
                  placeholder='CLI / App'
                  value={consumerFilter || undefined}
                  onChange={(v) => setConsumerFilter(v || '')}
                  options={consumers.map((c) => ({ value: c.consumerId, label: c.label }))}
                  style={{ width: 150 }}
                />
                <Select
                  allowClear
                  showSearch
                  placeholder='Model'
                  value={modelFilter || undefined}
                  onChange={(v) => setModelFilter(v || '')}
                  options={Array.from(new Set(history.map((r) => str(r.model)).filter(Boolean)))}
                  style={{ width: 180 }}
                />
                <Select
                  value={period}
                  onChange={setPeriod}
                  options={[
                    { value: '1', label: '24h' },
                    { value: '7', label: '7 days' },
                    { value: '30', label: '30 days' },
                    { value: '0', label: 'All' },
                  ]}
                  style={{ width: 105 }}
                />
                <Button onClick={() => void refreshUsage()}>{tr('gatewayRefresh', 'Refresh')}</Button>
                <Button onClick={() => usageExport(true)}>CSV</Button>
                <Button onClick={() => usageExport(false)}>JSON</Button>
              </div>
              <div className='grid grid-cols-3 gap-8px'>
                {[
                  [tr('modelConsumerRequestCount', 'Requests'), filtered.length],
                  ['Input tokens', filtered.reduce((a, r) => a + count(r, 'promptCount'), 0)],
                  ['Output tokens', filtered.reduce((a, r) => a + count(r, 'completionCount'), 0)],
                ].map(([name, value]) => (
                  <Card key={name} bordered={false}>
                    <div className='text-12px text-t-secondary'>{name}</div>
                    <div className='text-22px font-600'>{Number(value).toLocaleString()}</div>
                  </Card>
                ))}
              </div>
              <div className='text-12px text-t-secondary'>
                {tr(
                  'gatewayUsageScope',
                  'Recorded native gateway requests only. Token source is reported, estimated, or unavailable; this is not a provider billing report.'
                )}
              </div>
              {providers.some((p) => isOpenRouter(p)) && (
                <Card title='OpenRouter · API key usage (USD)' bordered={false} size='small'>
                  <div className='flex flex-wrap gap-8px mb-8px'>
                    <Button size='small' onClick={() => void refreshQuota()}>
                      Refresh provider data
                    </Button>
                    <Button size='small' onClick={() => download('tomny-provider-usage.json', providerSpend)}>
                      JSON
                    </Button>
                  </div>
                  <div className='text-12px text-t-secondary'>
                    Provider-reported key totals; not filtered by model, CLI or request time.
                  </div>
                  {providerSpend.map((s) => (
                    <div key={s.accountId} className='flex flex-wrap gap-12px py-6px'>
                      <strong>{s.account}</strong>
                      <span>24h: {s.daily ?? '—'}</span>
                      <span>7d: {s.weekly ?? '—'}</span>
                      <span>Month: {s.monthly ?? '—'}</span>
                      <span>Total: {s.total ?? '—'}</span>
                    </div>
                  ))}
                  {!providerSpend.length && <div className='text-t-secondary'>—</div>}
                </Card>
              )}
              {usageError && <Tag color='red'>{usageError}</Tag>}
              <Table
                rowKey={(r: Row) => str(r.requestId)}
                data={[...filtered]}
                pagination={{ pageSize: 15 }}
                size='small'
                columns={[
                  {
                    title: 'Provider / Account',
                    render: (_, r: Row) => lookup(r.providerId)?.name ?? str(r.providerId),
                  },
                  {
                    title: 'CLI / App',
                    render: (_, r: Row) =>
                      consumers.find((c) => c.consumerId === r.consumerId)?.label ?? str(r.consumerId),
                  },
                  { title: 'Model', dataIndex: 'model' },
                  { title: 'Status', dataIndex: 'status' },
                  {
                    title: 'Tokens',
                    render: (_, r: Row) =>
                      (r.usage as Row | undefined)?.source === 'unavailable' ? '—' : total(r).toLocaleString(),
                  },
                  { title: 'Source', render: (_, r: Row) => str((r.usage as Row | undefined)?.source) || 'unknown' },
                ]}
              />
            </>
          ) : (
            <>
              <div className='flex flex-wrap items-center gap-8px'>
                <Input
                  value={query}
                  onChange={setQuery}
                  placeholder={tr('gatewaySearchAccounts', 'Search provider or account')}
                  style={{ width: 240 }}
                />
                <Select
                  value={quotaFilter}
                  onChange={setQuotaFilter}
                  options={[
                    { value: 'all', label: tr('gatewayAll', 'All') },
                    { value: 'low', label: tr('gatewayLow', 'Low quota') },
                    { value: 'empty', label: tr('gatewayEmpty', 'Exhausted') },
                    { value: 'unknown', label: tr('gatewayUnknown', 'Unknown') },
                  ]}
                  style={{ width: 145 }}
                />
                <Button loading={loading} onClick={() => void refreshQuota()}>
                  {tr('gatewayRefresh', 'Refresh')}
                </Button>
                <Button onClick={quotaExport}>JSON</Button>
              </div>
              <Collapse>
                {groups
                  .filter((group) => quotaRows.some((p) => providerGroup(p) === group))
                  .map((group) => (
                    <Collapse.Item
                      key={group}
                      name={group}
                      header={group + ' · ' + quotaRows.filter((p) => providerGroup(p) === group).length + ' accounts'}
                    >
                      <div className='flex flex-col gap-8px'>
                        <Button
                          size='mini'
                          loading={loading}
                          onClick={() =>
                            void refreshQuota(quotaRows.filter((p) => providerGroup(p) === group).map((p) => p.id))
                          }
                        >
                          {tr('gatewayRefresh', 'Refresh')} {group}
                        </Button>
                        {quotaRows
                          .filter((p) => providerGroup(p) === group)
                          .map((p) => {
                            const q = display(p);
                            return (
                              <Card
                                key={p.id}
                                size='small'
                                title={p.name}
                                bordered={false}
                                extra={
                                  quotaSupported(p) && (
                                    <Button size='mini' loading={loading} onClick={() => void refreshQuota([p.id])}>
                                      {tr('gatewayRefresh', 'Refresh')}
                                    </Button>
                                  )
                                }
                              >
                                {'error' in q ? (
                                  <Tag color='red'>{q.error}</Tag>
                                ) : (
                                  <>
                                    <Tag color={q.status === 'reported' ? 'green' : 'gray'}>{q.status}</Tag>
                                    {q.windows.map((w) => (
                                      <div key={w.id} className='mt-8px'>
                                        <div className='flex justify-between text-12px'>
                                          <span>{w.label}</span>
                                          <span>
                                            {w.remaining}/{w.limit} {w.unit}
                                          </span>
                                        </div>
                                        <Progress
                                          percent={w.limit > 0 ? Math.round((w.remaining / w.limit) * 100) : 0}
                                        />
                                        <div className='text-12px text-t-secondary'>
                                          Reset: {w.resetAt ? new Date(w.resetAt).toLocaleString() : '—'}
                                        </div>
                                      </div>
                                    ))}
                                    {q.observedAt > 0 && (
                                      <div className='text-12px text-t-secondary'>
                                        {new Date(q.observedAt).toLocaleString()}
                                      </div>
                                    )}
                                  </>
                                )}
                              </Card>
                            );
                          })}
                      </div>
                    </Collapse.Item>
                  ))}
              </Collapse>
              {quotaRows.length === 0 && (
                <div className='text-t-secondary'>{tr('gatewayNoAccounts', 'No matching accounts')}</div>
              )}
            </>
          )}
        </div>
      </Modal>
    </>
  );
};
export default ModelTelemetryCenter;
