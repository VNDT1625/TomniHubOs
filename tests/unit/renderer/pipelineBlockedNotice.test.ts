/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import { pipelineBlockedNotice } from '@/renderer/services/i18n/pipelineBlockedNotice';

describe('pipelineBlockedNotice', () => {
  it('maps each blocked reason to its own notice', () => {
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_SECURITY_STAGE_ERROR'))).toBe(
      'common.pipelineBlocked.security'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_CONTEXT_CREDENTIAL_EXPOSURE_BLOCKED'))).toBe(
      'common.pipelineBlocked.credential'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_PROMPT_INJECTION_BLOCKED'))).toBe(
      'common.pipelineBlocked.injection'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_PIPELINE_BUDGET_EXHAUSTED'))).toBe(
      'common.pipelineBlocked.budget'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_PIPELINE_OUTPUT_TOO_LARGE'))).toBe(
      'common.pipelineBlocked.tooLarge'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_STAGE_PHASE_MISMATCH'))).toBe(
      'common.pipelineBlocked.config'
    );
  });

  it('reads the reason from a wrapped IPC error message', () => {
    const wrapped = new Error(
      "Error invoking remote method 'conversation.sendMessage': Error: CHAT_PIPELINE_BLOCKED_CREDENTIAL_EXPOSURE_BLOCKED"
    );
    expect(pipelineBlockedNotice(wrapped)).toBe('common.pipelineBlocked.credential');
  });

  it('falls back to the generic notice so a raw or unknown reason code never reaches the person', () => {
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_USER_HOOK_BLOCKED'))).toBe(
      'common.pipelineBlocked.generic'
    );
    expect(pipelineBlockedNotice(new Error('CHAT_PIPELINE_BLOCKED_REJECTED'))).toBe('common.pipelineBlocked.generic');
  });

  it('returns undefined for errors that are not a pipeline block', () => {
    expect(pipelineBlockedNotice(new Error('Network down'))).toBeUndefined();
    expect(pipelineBlockedNotice('CHAT_PIPELINE_CANCELLED')).toBeUndefined();
  });
});
