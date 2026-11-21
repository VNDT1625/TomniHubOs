/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import { ChatPipelineExecutor } from '@process/services/chatPipeline/pipelineExecutor';
import { ChatStageRegistry } from '@process/services/chatPipeline/stageRegistry';
import type { IChatStage } from '@process/services/chatPipeline/types';

/** Stands in for a UserPromptSubmit hook that never answers: a standard (non-guard) pre-query stage. */
const hungHookStage: IChatStage = {
  id: 'builtin:user-hooks',
  displayName: 'User hooks (hung)',
  description: 'Never answers',
  phase: 'pre_query',
  defaultEnabled: true,
  defaultTimeoutMs: 4_500,
  async execute() {
    return new Promise(() => undefined);
  },
};

describe('a slow UserPromptSubmit hook cannot hold the send', () => {
  it('skips the hung hook after its bound and lets the message through', async () => {
    const registry = new ChatStageRegistry();
    registry.registerBuiltin(hungHookStage);

    const started = Date.now();
    const result = await new ChatPipelineExecutor(registry).execute({
      runId: 'slow-hook',
      query: 'hello',
      definition: registry.createDefaultDefinition(),
    });

    expect(result.status).toBe('completed');
    expect(result.blockedReasonCode).toBeUndefined();
    expect(result.executedStages[0]).toMatchObject({ decision: 'skip' });
    expect(result.executedStages[0]?.error).toContain('STAGE_TIMEOUT_');
    expect(Date.now() - started).toBeLessThan(5_500);
  }, 12_000);
});
