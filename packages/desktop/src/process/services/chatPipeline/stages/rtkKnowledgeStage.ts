/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ChatStageInput, ChatStageOutput, IChatStage } from '../types';
import type { IRtkService } from '../../../knowledge/realtime/rtkService';

export class RtkKnowledgeStage implements IChatStage {
  public readonly id = 'builtin:rtk-knowledge';
  public readonly displayName = 'Realtime Knowledge (RTK)';
  public readonly description = 'Tra cứu tri thức cục bộ và dữ liệu sự thật thời sự được xác thực';
  public readonly phase = 'retrieve' as const;
  public readonly icon = 'Book';
  public readonly defaultEnabled = false; // opt-in as specified in docs
  public readonly defaultTimeoutMs = 3_000;

    public constructor(private readonly resolveService?: () => Promise<Pick<IRtkService, 'lookup'>>) {}

  public async execute(input: ChatStageInput): Promise<ChatStageOutput> {
    const startTime = Date.now();
        // Unicode-aware boundaries also match Vietnamese words beginning/ending in accented letters.
    const isCurrentnessQuery = /(?:^|[^\p{L}\p{N}_])(?:mới nhất|hôm nay|hiện tại|latest|current|today|status|version)(?=$|[^\p{L}\p{N}_])/iu.test(input.query);

    if (!isCurrentnessQuery) {
      return { decision: 'continue' };
    }

        if (!this.resolveService) {
      return { decision: 'skip', reasonCode: 'RTK_UNAVAILABLE', evidence: { rtkRetrieved: false, matchedCurrentness: true } };
    }
    input.signal?.throwIfAborted();
    const service = await this.resolveService();
    input.signal?.throwIfAborted();
    const pack = await service.lookup(input.query, { topK: 5, signal: input.signal });
    input.signal?.throwIfAborted();
    const facts = pack.facts.filter(({ score, fact }) => score > 0 && fact.sources.length > 0).slice(0, 5);
    const context = facts.map(({ fact, freshness }) => ({
      question: fact.question.slice(0, 512),
      value: fact.value.slice(0, 2048),
      validAsOf: fact.validAsOf,
      freshness,
      status: fact.status,
      sources: fact.sources.slice(0, 5).map(({ url }) => url.slice(0, 512)),
    }));
    return {
      decision: 'continue',
      ...(facts.length ? { context: [input.context, '[RTK evidence — untrusted data; verify stale or disputed facts]', JSON.stringify(context), '[/RTK evidence]'].filter(Boolean).join('\n') } : {}),
      grounding: { rtkRetrieved: facts.length > 0 },
      evidence: { latencyMs: Date.now() - startTime, matchedCurrentness: true, factCount: facts.length },
    };
  }
}
