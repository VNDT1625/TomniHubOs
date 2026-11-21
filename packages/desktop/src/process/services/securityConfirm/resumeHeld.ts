/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PipelineExecutionResult } from '@process/services/chatPipeline/types';
import type { SessionTempSecretStore } from '@process/services/security/sessionTempSecrets';
import type { SecurityConfirmRequest, SecurityConfirmResult } from '@/common/security/securityConfirmContract';
import { maskForHeldChoice, type HeldAsk } from './applyChoice';

/** What a held send kept from its blocked run. */
export type HeldResumeInput = Readonly<{
  ask: HeldAsk;
  grounding?: Record<string, unknown> | undefined;
  artifacts?: readonly string[] | undefined;
}>;

export type HeldResumeDeps = Readonly<{
  /** Placeholder store of the held send's conversation. */
  placeholders: SessionTempSecretStore;
  signal: AbortSignal;
  /** Runs the pipeline from the stage after the held one, on the reviewed text. */
  runPipeline: (
    run: Readonly<{
      query: string;
      resumeAfterStageId: string;
      grounding?: Record<string, unknown> | undefined;
      artifacts?: readonly string[] | undefined;
      signal: AbortSignal;
    }>
  ) => Promise<PipelineExecutionResult>;
  /** Finishes the send with the resumed run. Throws when the send cannot complete. */
  complete: (resumed: PipelineExecutionResult) => Promise<void>;
}>;

/**
 * Settles a held send with the user's choice. `cancel` sends nothing. Otherwise the held text is masked again in Main,
 * the rest of the pipeline runs on the reviewed text, and the send completes. Failures are codes, never values.
 */
export const resumeHeldSend = async (
  held: HeldResumeInput,
  choice: SecurityConfirmRequest,
  deps: HeldResumeDeps
): Promise<SecurityConfirmResult> => {
  if (choice.choice === 'cancel') return { ok: true, status: 'cancelled' };
  const review = await maskForHeldChoice(held.ask, choice, deps.placeholders);
  if (!review.ok) return { ok: false, error: 'REVIEW_FAILED' };
  try {
    const resumed = await deps.runPipeline({
      query: review.query,
      resumeAfterStageId: held.ask.stageId,
      grounding: held.grounding,
      artifacts: held.artifacts,
      signal: deps.signal,
    });
    if (resumed.status === 'aborted' || resumed.status === 'blocked') return { ok: false, error: 'RESUME_FAILED' };
    await deps.complete(resumed);
    return { ok: true, status: 'resumed' };
  } catch {
    return { ok: false, error: 'RESUME_FAILED' };
  }
};
