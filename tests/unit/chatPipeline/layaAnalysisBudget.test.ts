/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

import {
  ANALYSIS_MAX_CHARS,
  analyzeForStageDetailed,
  boundAnalysisText,
  createDecisionSession,
} from '@process/services/chatPipeline/decisionSession';
import {
  ChatPipelineExecutor,
  type ChatPipelineExecutorOptions,
} from '@process/services/chatPipeline/pipelineExecutor';
import { ChatStageRegistry } from '@process/services/chatPipeline/stageRegistry';
import { LayaSecurityStage } from '@process/services/chatPipeline/stages/layaSecurityStage';
import type { ChatPipelineDefinition } from '@process/services/chatPipeline/types';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';
import {
  cleanTeencode,
  findVietnameseCredentials,
  normalizeVietnameseSlang,
  redactVietnameseCredentials,
} from '@process/services/security/vietnameseNormalizer';
import { redactSecretText } from '@process/agentRuntime/agentMesh/security';

/** A markdown prompt of at least `minChars`: Windows paths, backtick code spans and bullet lists, no secrets. */
const markdownPrompt = (minChars: number): string => {
  const blocks = [
    '## Sửa lỗi gửi tin nhắn dài',
    '- Đọc file `C:\\NDT\\PJ\\TomniHubOS\\packages\\desktop\\src\\process\\services\\chatPipeline\\stages\\layaSecurityStage.ts`',
    '- Chạy `bunx vitest run tests/unit/chatPipeline/decisionSession.test.ts` và ghi log vào `D:\\logs\\main.log`',
    '  - Kiểm tra `callDeadlineMs = 3000`, `stageTimeout = 2500` và lỗi `DECISION_STAGE_ABORTED`',
    '  - So sánh với `C:\\Users\\MyPC\\AppData\\Local\\Temp\\claude\\scratch\\out.txt`',
    '* Tóm tắt: nhắn ngắn vẫn gửi được, nhắn dài bị chặn (`blocked`) do thời gian chờ.',
    '',
  ];
  let text = '';
  for (let index = 0; text.length < minChars; index += 1) {
    text += `${blocks[index % blocks.length]}\n`;
  }
  return text;
};

const answersFor = (questions: Record<string, unknown>): Record<string, { noul: number }> =>
  Object.fromEntries(Object.keys(questions).map((key) => [key, { noul: 0 }]));

const hangingPredictor: LayaPredictor = () => new Promise(() => undefined);

const executorWith = (predictor: LayaPredictor, options: Partial<ChatPipelineExecutorOptions> = {}) => {
  const registry = new ChatStageRegistry();
  registry.registerBuiltin(new LayaSecurityStage());
  const executor = new ChatPipelineExecutor(registry, { predictor, ...options });
  return { registry, executor, definition: registry.createDefaultDefinition() };
};

describe('deterministic guards on a long markdown prompt', () => {
  it('scans a 3,000-character prompt with paths, backticks and bullets well inside the stage budget', () => {
    const prompt = markdownPrompt(3_000);
    expect(prompt.length).toBeGreaterThanOrEqual(3_000);

    const started = performance.now();
    const sanitized = normalizeVietnameseSlang(cleanTeencode(prompt));
    expect(findVietnameseCredentials(sanitized)).toEqual([]);
    expect(redactVietnameseCredentials(sanitized)).toBe(sanitized);
    expect(redactSecretText(prompt).redacted).toBe(false);
    const elapsedMs = performance.now() - started;

    expect(elapsedMs).toBeLessThan(250);
  });

  it('stays fast on one 3,000-character line of abbreviations, quotes and digits', () => {
    const line = 'stk 0123456789 cccd = '.repeat(130) + ['"', '`', "'", ':', '='].join('').repeat(60);
    expect(line.length).toBeGreaterThanOrEqual(3_000);
    const started = performance.now();
    findVietnameseCredentials(line);
    redactSecretText(line);
    normalizeVietnameseSlang(cleanTeencode(line));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('stays near-linear: ten times the prompt costs far less than a quadratic scan would', () => {
    const small = markdownPrompt(3_000);
    const large = markdownPrompt(30_000);
    const time = (text: string): number => {
      const started = performance.now();
      redactSecretText(text);
      findVietnameseCredentials(text);
      normalizeVietnameseSlang(cleanTeencode(text));
      return performance.now() - started;
    };
    time(small);
    expect(time(large)).toBeLessThan(1_000);
  });
});

describe('model analysis of a long prompt', () => {
  it('caps the text the shared model sees, so the call cost does not grow with the prompt', () => {
    const long = markdownPrompt(3_000);
    expect(boundAnalysisText(long).length).toBeLessThanOrEqual(ANALYSIS_MAX_CHARS + 2);
    expect(boundAnalysisText('hello')).toBe('hello');
  });

  it('sends the bounded text to the model and still completes the send', async () => {
    const predictor = vi.fn(async (_state: Record<string, string>, questions: Record<string, unknown>) => ({
      answers: answersFor(questions) as never,
    }));
    const { executor, definition } = executorWith(predictor as unknown as LayaPredictor);

    const result = await executor.execute({ runId: 'long-prompt', query: markdownPrompt(3_000), definition });

    expect(result.status).toBe('completed');
    const sent = predictor.mock.calls[0]?.[0]?.body ?? '';
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(ANALYSIS_MAX_CHARS + 2);
  });

  it('allows a 3,000-character prompt when the analysis never answers in time (analysis-degraded)', async () => {
    const { executor, definition } = executorWith(hangingPredictor, { analysisDeadlineMs: () => 30 });

    const started = Date.now();
    const result = await executor.execute({ runId: 'degraded', query: markdownPrompt(3_000), definition });

    expect(result.status).toBe('completed');
    expect(result.blockedReasonCode).toBeUndefined();
    expect(result.analysisDegraded).toBe(true);
    expect(result.executedStages[0]?.decision).toBe('continue');
    expect(result.executedStages[0]?.evidence).toMatchObject({ analysis: 'degraded' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('allows a short prompt when the analysis is unavailable (analysis-degraded)', async () => {
    const { executor, definition } = executorWith(hangingPredictor, { analysisDeadlineMs: () => 30 });
    const result = await executor.execute({ runId: 'short', query: 'hello', definition });
    expect(result.status).toBe('completed');
    expect(result.analysisDegraded).toBe(true);
  });

  it('still blocks a deterministic credential hit when the analysis is degraded', async () => {
    const registry = new ChatStageRegistry();
    registry.registerBuiltin(new LayaSecurityStage());
    const base = registry.createDefaultDefinition();
    const blockMode: ChatPipelineDefinition = {
      ...base,
      stages: base.stages.map((ref) => ({ ...ref, config: { mode: 'block' } })),
    };
    const executor = new ChatPipelineExecutor(registry, {
      predictor: hangingPredictor,
      analysisDeadlineMs: () => 30,
    });

    const result = await executor.execute({
      runId: 'credential-hit',
      query: `${markdownPrompt(3_000)}\nmật khẩu là Hunter2Secret99`,
      definition: blockMode,
    });

    expect(result.status).toBe('blocked');
    expect(result.blockedReasonCode).toBe('CREDENTIAL_EXPOSURE_BLOCKED');
  });
});

describe('analysis retry and timeout', () => {
  it('retries once after a quick failure, then uses the answer', async () => {
    let calls = 0;
    const predictor = vi.fn(async (_state: Record<string, string>, questions: Record<string, unknown>) => {
      calls += 1;
      if (calls === 1) throw new Error('sidecar rejected the request');
      return { answers: answersFor(questions) as never };
    });
    const result = await analyzeForStageDetailed(
      { stageId: 'guard' },
      predictor as unknown as LayaPredictor,
      'security',
      'hello'
    );
    expect(result.answers).toBeDefined();
    expect(predictor).toHaveBeenCalledTimes(2);
  });

  it('does not retry a timeout, so no second request queues behind a stuck one', async () => {
    const predictor = vi.fn(() => new Promise<never>(() => undefined));
    const decision = createDecisionSession({
      predictor: predictor as unknown as LayaPredictor,
      plannedTasks: ['security'],
      callDeadlineMs: 30,
    });
    const result = await analyzeForStageDetailed({ decision, stageId: 'guard' }, undefined, 'security', 'hello');
    expect(result).toMatchObject({ degraded: 'timeout' });
    expect(predictor).toHaveBeenCalledTimes(1);
  });

  it('reports an unavailable model instead of throwing', async () => {
    const result = await analyzeForStageDetailed({ stageId: 'guard' }, undefined, 'security', 'hello');
    expect(result).toMatchObject({ degraded: 'unavailable' });
  });
});
