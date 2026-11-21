/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hook budgets on the send path (2026-10-16). A PreToolUse hook is waited on by the tool call, so it is capped at
 * 5 s; PostToolUse keeps its requested timeout because it is not waited on. At most two hook processes run at once.
 */
import { describe, expect, it } from 'vitest';
import { PRE_TOOL_USE_BUDGET_SEC, effectiveTimeoutSec } from '@/common/integrations/hooks';
import { DEFAULT_MAX_CONCURRENT_HOOKS } from '@process/integrations/hooks/hookLimiter';

describe('hook budgets', () => {
  it('caps a blocking PreToolUse hook at five seconds', () => {
    expect(PRE_TOOL_USE_BUDGET_SEC).toBe(5);
    expect(effectiveTimeoutSec('PreToolUse', 30)).toBe(5);
    expect(effectiveTimeoutSec('PreToolUse', 2)).toBe(2);
  });

  it('keeps the requested timeout for PostToolUse, which is fire-and-forget', () => {
    expect(effectiveTimeoutSec('PostToolUse', 120)).toBe(120);
  });

  it('allows two concurrent hook processes', () => {
    expect(DEFAULT_MAX_CONCURRENT_HOOKS).toBe(2);
  });
});
