/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseError } from '@/common/utils';

/** i18n keys (common namespace) shown when the chat pipeline blocks a send. */
export type PipelineBlockedNotice =
  | 'common.pipelineBlocked.budget'
  | 'common.pipelineBlocked.config'
  | 'common.pipelineBlocked.credential'
  | 'common.pipelineBlocked.generic'
  | 'common.pipelineBlocked.injection'
  | 'common.pipelineBlocked.security'
  | 'common.pipelineBlocked.tooLarge';

const BLOCKED_PREFIX = 'CHAT_PIPELINE_BLOCKED_';

/** Main reports a blocked send as CHAT_PIPELINE_BLOCKED_<reason>; each reason maps to one notice. */
const NOTICE_BY_REASON: Readonly<Record<string, PipelineBlockedNotice>> = {
  SECURITY_STAGE_ERROR: 'common.pipelineBlocked.security',
  CREDENTIAL_EXPOSURE_BLOCKED: 'common.pipelineBlocked.credential',
  CONTEXT_CREDENTIAL_EXPOSURE_BLOCKED: 'common.pipelineBlocked.credential',
  PROMPT_INJECTION_BLOCKED: 'common.pipelineBlocked.injection',
  CONTEXT_PROMPT_INJECTION_BLOCKED: 'common.pipelineBlocked.injection',
  PIPELINE_BUDGET_EXHAUSTED: 'common.pipelineBlocked.budget',
  PIPELINE_INPUT_TOO_LARGE: 'common.pipelineBlocked.tooLarge',
  PIPELINE_OUTPUT_TOO_LARGE: 'common.pipelineBlocked.tooLarge',
  STAGE_NOT_FOUND: 'common.pipelineBlocked.config',
  STAGE_PHASE_MISMATCH: 'common.pipelineBlocked.config',
};

/**
 * The notice for a send the chat pipeline blocked, or `undefined` for any other error. An unknown reason gets the
 * generic notice, so a raw reason code never reaches the person.
 */
export const pipelineBlockedNotice = (error: unknown): PipelineBlockedNotice | undefined => {
  const message = parseError(error);
  const index = message.indexOf(BLOCKED_PREFIX);
  if (index < 0) return undefined;
  const reason =
    message
      .slice(index + BLOCKED_PREFIX.length)
      .trim()
      .split(/\s/u)[0] ?? '';
  return NOTICE_BY_REASON[reason] ?? 'common.pipelineBlocked.generic';
};
