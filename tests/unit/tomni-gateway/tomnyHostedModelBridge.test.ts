import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerTomnyHostedModelBridge } from '@process/services/tomnyHostedModelBridge';
import { TOMNY_HOSTED_MODEL_CHANNELS } from '@/common/types/provider/tomnyHostedModelChannels';
import type { TomnyHostedModelSource } from '@process/services/tomnyHostedModelSource';
import type { AccountModelSelectionVault } from '@process/services/security/accountSession/accountModelSelectionVault';
import type { AccountSessionService } from '@process/services/security/accountSession/accountSessionService';

const catalog = {
  version: 1,
  currency: 'TOM' as const,
  pricingUnit: 'TOM/1K_TOTAL_TOKENS' as const,
  rounding: 'CEIL_TO_0.000001_TOM' as const,
  models: [{
    id: 'tomny-reasoner',
    name: 'Tomny Reasoner',
    capabilities: { thinking: true, vision: false, tools: true },
    pricing: { unit: 'TOM/1K_TOTAL_TOKENS' as const, priceTOM: 0.012345 },
  }],
};
const balance = { balanceTOM: 12.5, currency: 'TOM' as const, updatedAt: '2026-12-07T12:00:00.000Z' };
const setup = (overrides: {
  trusted?: boolean;
  online?: boolean;
  source?: Partial<TomnyHostedModelSource>;
} = {}) => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => Promise<unknown>>();
  const accountSession = {
    requireOnlineSession: vi.fn(() => {
      if (overrides.online === false) throw new Error('offline');
      return { accountId: 'account-1' };
    }),
  } as unknown as AccountSessionService;
  type SavedSelection = { accountId: string; targetId: string; modelKey: string; updatedAt: string } | undefined;
  let saved: SavedSelection = undefined;
  const vault = {
    load: vi.fn(async (accountId: string) => saved?.accountId === accountId ? saved : undefined),
    save: vi.fn(async (value: typeof saved) => { saved = value; }),
    clear: vi.fn(async () => { saved = undefined; }),
  } as unknown as AccountModelSelectionVault;
  const source = {
    listModels: vi.fn(async () => catalog),
    getBalance: vi.fn(async () => balance),
    ...overrides.source,
  } as unknown as TomnyHostedModelSource;
  const removeHandler = vi.fn();
  const dispose = registerTomnyHostedModelBridge({
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler as (event: unknown, payload?: unknown) => Promise<unknown>),
      removeHandler,
    },
    accountSession,
    selectionVault: vault,
    source,
    verifySender: () => overrides.trusted !== false,
    now: () => new Date('2026-12-07T12:00:00.000Z'),
  });
  const call = (channel: string, payload?: unknown, event: unknown = {}) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error('Missing hosted IPC handler: ' + channel);
    return handler(event, payload);
  };
  return { call, handlers, accountSession, vault, source, removeHandler, dispose, getSaved: () => saved };
};

describe('Tomny-hosted model Main IPC bridge', () => {
  afterEach(() => vi.restoreAllMocks());

  it('rejects untrusted renderer senders and missing online accounts', async () => {
    const untrusted = setup({ trusted: false });
    await expect(untrusted.call(TOMNY_HOSTED_MODEL_CHANNELS.catalog)).resolves.toMatchObject({
      ok: false, error: { code: 'TOMNY_HOSTED_SENDER_UNTRUSTED' },
    });
    const offline = setup({ online: false });
    await expect(offline.call(TOMNY_HOSTED_MODEL_CHANNELS.catalog)).resolves.toMatchObject({
      ok: false, error: { code: 'TOMNY_HOSTED_AUTH_REQUIRED' },
    });
  });

  it('returns catalog availability and balance without inventing an empty-catalog model', async () => {
    const empty = { ...catalog, models: [] as typeof catalog.models };
    const state = setup({ source: {
      listModels: vi.fn(async () => empty),
      getBalance: vi.fn(async () => balance),
    } });
    await expect(state.call(TOMNY_HOSTED_MODEL_CHANNELS.catalog)).resolves.toMatchObject({
      ok: true,
      data: { catalog: { models: [] }, availability: 'no-approved-models', balance },
    });
  });

  it('keeps balance errors separate from a valid catalog response', async () => {
    const state = setup({ source: {
      getBalance: vi.fn(async () => { throw Object.assign(new Error('balance down'), { code: 'TOMNY_HOSTED_NETWORK_FAILED' }); }),
    } });
    await expect(state.call(TOMNY_HOSTED_MODEL_CHANNELS.catalog)).resolves.toMatchObject({
      ok: true,
      data: { availability: 'available', balanceError: 'TOMNY_HOSTED_NETWORK_FAILED' },
    });
  });

  it('persists only a model present in the Main-fetched hosted catalog', async () => {
    const state = setup();
    await expect(state.call(TOMNY_HOSTED_MODEL_CHANNELS.select, { modelId: 'unknown' })).resolves.toMatchObject({
      ok: false, error: { code: 'TOMNY_HOSTED_MODEL_NOT_FOUND' },
    });
    await expect(state.call(TOMNY_HOSTED_MODEL_CHANNELS.select, { modelId: 'tomny-reasoner' })).resolves.toMatchObject({
      ok: true, data: { modelId: 'tomny-reasoner', updatedAt: '2026-12-07T12:00:00.000Z' },
    });
    expect(state.getSaved()).toMatchObject({ accountId: 'account-1', targetId: 'tomny-hosted', modelKey: 'tomny-reasoner' });
    await expect(state.call(TOMNY_HOSTED_MODEL_CHANNELS.selection)).resolves.toMatchObject({
      ok: true, data: { modelId: 'tomny-reasoner' },
    });
  });

  it('keeps model invoke inside the Main provider broker instead of exposing a renderer bypass', async () => {
    const state = setup();
    expect([...state.handlers.keys()]).toEqual([
      TOMNY_HOSTED_MODEL_CHANNELS.catalog,
      TOMNY_HOSTED_MODEL_CHANNELS.selection,
      TOMNY_HOSTED_MODEL_CHANNELS.select,
    ]);
    expect(TOMNY_HOSTED_MODEL_CHANNELS).not.toHaveProperty('invoke');
  });

  it('removes all registered hosted handlers when disposed', async () => {
    const state = setup();
    expect(state.handlers.size).toBe(3);
    state.dispose();
    expect(state.removeHandler).toHaveBeenCalledTimes(3);
  });
});
