import { describe, expect, it, vi } from 'vitest';
import { RtkKnowledgeStage } from '@process/services/chatPipeline/stages/rtkKnowledgeStage';
import type { GroundingPack } from '@process/knowledge/realtime/rtkService';
import type { ChatStageInput } from '@process/services/chatPipeline/types';

const input = (query: string): ChatStageInput => ({ schemaVersion: 1, runId: 'r', stageId: 'rtk', query });
const pack: GroundingPack = {
  facts: [{
    score: 0.9, freshness: 'stale', whyRelevant: [],
    fact: {
      id: 'f', topic: 'node.version', question: 'Node version', value: '22',
      createdAt: '2026-01-01', updatedAt: '2026-01-01', validAsOf: '2026-01-01',
      expiresAt: '2026-01-08', ttlMs: 604800000, volatilityClass: 'version',
      sources: [{ url: 'https://nodejs.org', fetchedAt: '2026-01-01' }],
      aliases: [], history: [], tags: [], confidence: 0.9, freshness: 'stale',
      embeddingText: 'node version', status: 'active',
    },
  }],
};

describe('RTK pipeline retrieval', () => {
  it('returns actual sourced evidence and never invents freshness', async () => {
    const lookup = vi.fn(async () => pack);
    const result = await new RtkKnowledgeStage(async () => ({ lookup })).execute(input('hiện tại Node phiên bản nào?'));
    expect(lookup).toHaveBeenCalledOnce();
    expect(result.grounding).toEqual({ rtkRetrieved: true });
    expect(result.context).toContain('https://nodejs.org');
    expect(result.context).toContain('2026-01-01');
    expect(result.context).toContain('stale');
  });
  it('does not claim retrieval when there is no service or no evidence', async () => {
    const query = input('latest Node version');
    expect(await new RtkKnowledgeStage().execute(query)).toMatchObject({ decision: 'skip', reasonCode: 'RTK_UNAVAILABLE' });
    const stage = new RtkKnowledgeStage(async () => ({ lookup: async () => ({ facts: [] }) }));
    expect(await stage.execute(query)).toMatchObject({ grounding: { rtkRetrieved: false } });
  });
  it('does not invoke the knowledge service for a greeting', async () => {
    const resolve = vi.fn(async () => ({ lookup: async () => pack }));
    await new RtkKnowledgeStage(resolve).execute(input('xin chào'));
    expect(resolve).not.toHaveBeenCalled();
  });
});
