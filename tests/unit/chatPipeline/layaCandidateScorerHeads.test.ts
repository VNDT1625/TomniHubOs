/**
 * Candidate scorer and the heads the shipped Laya checkpoint serves. The checkpoint has no leakSpan head, so a send must
 * not spend predictor calls on the scorer, and must not report its analysis as degraded for that benign reason. Every
 * value below is synthetic.
 */
import { describe, expect, it, vi } from 'vitest';

import { createSessionSecretVault } from '@process/agentRuntime/secretVault';
import { DECISION_TASKS, SHIPPED_LAYA_HEADS } from '@process/services/chatPipeline/decisionTasks';
import {
  createPredictorCandidateScorer,
  LayaSecurityStage,
} from '@process/services/chatPipeline/stages/layaSecurityStage';
import type { ChatStageInput } from '@process/services/chatPipeline/types';
import type { LayaPredictor, LayaQuestion } from '@process/services/security/layaSemanticEgressModel';
import { createSessionTempSecretStore } from '@process/services/security/sessionTempSecrets';

const HIGH_ENTROPY = 'Zq8Lm2Rx7Vb9KpTw3Y';
const QUERY = `Chuỗi kiểm tra của tôi là ${HIGH_ENTROPY}, xem giúp tôi`;

/** Answers every question "no", the way the shipped model answers the decision tasks. */
const noAnswers = (): LayaPredictor => async (_state, questions) => ({
  answers: Object.fromEntries(
    Object.entries(questions).map(([key, question]: [string, LayaQuestion]) => [
      key,
      question.type === 'choice' ? { choice: 'none', confidence: 1 } : { noul: 0 },
    ])
  ),
});

/** Answers nothing, so a leakSpan question gets no answer. */
const silent: LayaPredictor = async () => ({ answers: {} });

const store = () => createSessionTempSecretStore({ vault: createSessionSecretVault(), sessionId: 'chat-scorer-heads' });

const runStage = (stage: LayaSecurityStage, query: string) =>
  stage.execute({ schemaVersion: 1, runId: 'run-scorer-heads', stageId: 'step-laya', query } satisfies ChatStageInput);

describe('shipped Laya heads', () => {
  it('serves the decision questions and no leakSpan head', () => {
    for (const key of Object.keys(DECISION_TASKS.security.questions)) {
      expect(SHIPPED_LAYA_HEADS.has(key)).toBe(true);
    }
    expect(SHIPPED_LAYA_HEADS.has('leakSpan')).toBe(false);
  });
});

describe('createPredictorCandidateScorer', () => {
  it('builds no scorer when the shipped heads have no leakSpan head', () => {
    expect(createPredictorCandidateScorer(noAnswers())).toBeUndefined();
  });

  it('with the head declared, asks one leakSpan question per window and returns its probability', async () => {
    const predictor = vi.fn<LayaPredictor>(async () => ({ answers: { leakSpan: { noul: 0.8 } } }));
    const scorer = createPredictorCandidateScorer(predictor, new Set(['leakSpan']));

    await expect(scorer?.('ab [[Zq8Lm2Rx7Vb]] cd')).resolves.toBe(0.8);
    expect(predictor).toHaveBeenCalledTimes(1);
    expect(Object.keys(predictor.mock.calls[0]?.[1] ?? {})).toEqual(['leakSpan']);
  });

  it('with the head declared, rejects when the model returns no leakSpan answer, so the stage reports it', async () => {
    const scorer = createPredictorCandidateScorer(silent, new Set(['leakSpan']));

    await expect(scorer?.('ab [[Zq8Lm2Rx7Vb]] cd')).rejects.toThrow('LEAK_SPAN_ANSWER_MISSING');
  });
});

describe('LayaSecurityStage without a leakSpan head', () => {
  it('makes no candidate calls and is not degraded for the missing head', async () => {
    const predictor = vi.fn(noAnswers());
    const stage = new LayaSecurityStage({
      predictor,
      candidateScorer: createPredictorCandidateScorer(predictor),
      placeholders: store(),
    });

    const output = await runStage(stage, QUERY);

    expect(predictor).toHaveBeenCalledTimes(1);
    const asked = predictor.mock.calls.flatMap(([, questions]) => Object.keys(questions));
    expect(asked).not.toContain('leakSpan');
    expect(output.decision).toBe('continue');
    expect(output.evidence).toMatchObject({ analysis: 'ok', unscoredCandidates: 1 });
    expect(output.evidence).not.toHaveProperty('analysisReason');
  });

  it('keeps the scored behavior when the head is declared: the candidate is masked above the threshold', async () => {
    const predictor = vi.fn<LayaPredictor>(async (_state, questions) => ({
      answers: Object.fromEntries(
        Object.keys(questions).map((key) => [key, key === 'leakSpan' ? { noul: 0.9 } : { noul: 0 }])
      ),
    }));
    const stage = new LayaSecurityStage({
      predictor,
      candidateScorer: createPredictorCandidateScorer(predictor, new Set(['leakSpan'])),
      placeholders: store(),
    });

    const output = await runStage(stage, QUERY);

    expect(output.decision).toBe('rewrite');
    expect(output.query).toContain('{{secret:1:other}}');
    expect(output.evidence).toMatchObject({ analysis: 'ok' });
  });
});
