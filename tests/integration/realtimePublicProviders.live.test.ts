import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  REALTIME_CONTENT_CHANNEL,
  REALTIME_DISCOVER_CHANNEL,
  DEFAULT_REALTIME_NEWS_SOURCES,
  type RealtimeDiscoverResult,
  type RealtimeReadRequest,
  type RealtimeReadResult,
} from '../../packages/desktop/src/common/types/platform/realtimeContent';
import { registerRealtimeContentBridge } from '../../packages/desktop/src/process/services/realtime/realtimeContentBridge';

/**
 * Opt-in live smoke: TOMNI_REALTIME_LIVE=1. Uses the production pinned DNS,
 * admission, parsing and IPC handler. No fake data and no credentials.
 * Failures reflect actual provider/network restrictions, not a mocked pass.
 */
const explicitlyTargeted = process.argv.some((argument) => argument.includes('realtimePublicProviders.live.test.ts'));
const live = process.env.TOMNI_REALTIME_LIVE === '1' || explicitlyTargeted ? describe : describe.skip;

live('Realtime public provider live network smoke', () => {
  const bridge = () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, raw: unknown) => Promise<RealtimeReadResult>>();
    const ipcMain = {
      handle(channel: string, handler: (event: IpcMainInvokeEvent, raw: unknown) => Promise<RealtimeReadResult>) {
        handlers.set(channel, handler);
      },
      removeHandler(channel: string) {
        handlers.delete(channel);
      },
    } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>;
    const dispose = registerRealtimeContentBridge({ ipcMain, verifySender: () => true });
    const read = async (request: RealtimeReadRequest): Promise<RealtimeReadResult> => {
      const handler = handlers.get(REALTIME_CONTENT_CHANNEL);
      if (!handler) throw new Error('REALTIME_IPC_NOT_REGISTERED');
      return handler({} as IpcMainInvokeEvent, request);
    };
    const discover = async (url: string): Promise<RealtimeDiscoverResult> => {
      const handler = handlers.get(REALTIME_DISCOVER_CHANNEL);
      if (!handler) throw new Error('REALTIME_DISCOVER_IPC_NOT_REGISTERED');
      return handler({} as IpcMainInvokeEvent, { url }) as unknown as Promise<RealtimeDiscoverResult>;
    };
    return { read, discover, dispose };
  };

  it('discovers TechCrunch public feed from the provided homepage and fetches actual new articles', async () => {
    const { discover, read, dispose } = bridge();
    try {
      const inspected = await discover('https://techcrunch.com');
      if (!inspected.ok) throw new Error(`TECHCRUNCH_DISCOVERY_${'code' in inspected ? inspected.code : 'UNKNOWN'}`);
      expect(inspected.source.url).toContain('techcrunch.com');
      expect(['feed', 'wordpress']).toContain(inspected.source.mode);
      const result = await read({ source: 'news', newsSources: [inspected.source] });
      if (!result.ok) throw new Error(`TECHCRUNCH_READ_${'code' in result ? result.code : 'UNKNOWN'}`);
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items[0]?.sourceLabel).toBe('techcrunch.com');
    } finally {
      dispose();
    }
  }, 50_000);

  it('reads Comet-related news from a labelled public Google News RSS query', async () => {
    const { read, dispose } = bridge();
    try {
      const source = DEFAULT_REALTIME_NEWS_SOURCES.find((item) => item.id === 'perplexity-comet');
      if (!source) throw new Error('COMET_SOURCE_MISSING');
      const result = await read({ source: 'news', newsSources: [source] });
      if (!result.ok) throw new Error(`COMET_NEWS_${'code' in result ? result.code : 'UNKNOWN'}`);
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items[0]?.sourceLabel).toBe(source.title);
    } finally {
      dispose();
    }
  }, 50_000);

  it.each([
    ['news', { source: 'news' }],
    ['github', { source: 'github', trend: 'daily' }],
    ['huggingface', { source: 'huggingface', kind: 'models' }],
    ['weather', { source: 'weather', city: 'hochiminh' }],
    ['market', { source: 'market', range: '1m' }],
  ] as const)(
    '%s returns non-synthetic provider readings through pinned Main IPC',
    async (source, request) => {
      const { read, dispose } = bridge();
      try {
        const result = await read(request);
        if (!result.ok) throw new Error(`${source.toUpperCase()}_LIVE_${'code' in result ? result.code : 'UNKNOWN'}`);
        expect(result.source).toBe(source);
        expect(result.items.length).toBeGreaterThan(0);
        expect(result.updatedAt).toBeTruthy();
        for (const item of result.items) {
          expect(item.id.length).toBeGreaterThan(0);
          expect(item.title.length).toBeGreaterThan(0);
        }
      } finally {
        dispose();
      }
    },
    50_000
  );
});
