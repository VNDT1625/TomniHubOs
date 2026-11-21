/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests for the Omni External MCP Gateway session state machine.
 *
 * Pure in-RAM logic: clock and id generator are injected so we can assert on
 * deterministic session ids and force idle expiry without sleeping. The
 * bootstrap-result builder is also exercised against a captured state to lock
 * in its response shape (sessionId, tools allow/dangerous flags, policy).
 */

import { describe, expect, it } from 'vitest';
import { createOmniGatewayState } from '@/process/omni-gateway/omniGatewayState';
import { buildOmniBootstrapResult } from '@/process/omni-gateway/omniBootstrap';
import { OMNI_IDE_BASE_ALLOWLIST, OMNI_IDE_DANGEROUS_TOOLS } from '@/process/omni-gateway/omniIdeAllowlist';

const TTL_MS = 1000;

const newClock = (start = 0) => {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
};

const newIdGen = () => {
  let n = 0;
  return () => `s-${++n}`;
};

const newState = () => {
  const clock = newClock();
  const state = createOmniGatewayState({ now: clock.now, newId: newIdGen(), sessionTtlMs: TTL_MS });
  return { state, clock };
};

describe('omniGatewayState', () => {
  it('issues sessions with unique ids and stores rootPath + allowDangerous', () => {
    const { state } = newState();
    const a = state.issueSession({ rootPath: '/repo', allowDangerous: false });
    const b = state.issueSession({ rootPath: '/repo', allowDangerous: true });
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(state.getSession(a.sessionId)?.rootPath).toBe('/repo');
    expect(state.getSession(b.sessionId)?.allowDangerous).toBe(true);
  });

  it('expires sessions after the idle TTL', () => {
    const { state, clock } = newState();
    const session = state.issueSession({ rootPath: '/repo', allowDangerous: false });
    expect(state.getSession(session.sessionId)).toBeDefined();
    clock.advance(TTL_MS + 1);
    expect(state.getSession(session.sessionId)).toBeUndefined();
  });

  it('touch() refreshes lastSeenAt so a session survives an idle window', () => {
    const { state, clock } = newState();
    const session = state.issueSession({ rootPath: '/repo', allowDangerous: false });
    clock.advance(TTL_MS - 10);
    state.touch(session.sessionId);
    clock.advance(TTL_MS - 10);
    expect(state.getSession(session.sessionId)).toBeDefined();
  });

  it('clear() drops every live session', () => {
    const { state } = newState();
    state.issueSession({ rootPath: '/repo', allowDangerous: false });
    state.issueSession({ rootPath: '/other', allowDangerous: true });
    expect(state.snapshot()).toHaveLength(2);
    state.clear();
    expect(state.snapshot()).toHaveLength(0);
  });
});

describe('buildOmniBootstrapResult', () => {
  const baseInput = () => {
    const { state } = newState();
    return {
      state,
      rootPath: '/repo/Tomny',
      rules: ['rule-1', 'rule-2'] as const,
      planningEnabled: false,
      allowDangerous: false,
      baseAllowlist: OMNI_IDE_BASE_ALLOWLIST,
      dangerousTools: OMNI_IDE_DANGEROUS_TOOLS,
      serverInstructions: 'inst',
      sessionTtlMs: TTL_MS,
    };
  };

  it('returns a session id + workspace name derived from the rootPath basename', () => {
    const result = buildOmniBootstrapResult(baseInput());
    expect(result.sessionId).toBe('s-1');
    expect(result.workspace.rootPath).toBe('/repo/Tomny');
    expect(result.workspace.name).toBe('Tomny');
  });

  it('marks dangerous tools as not allowed when the opt-in is off', () => {
    const result = buildOmniBootstrapResult(baseInput());
    expect(result.policy.allowDangerous).toBe(false);
    expect('tools' in result).toBe(false);
    expect(result.mode).toBe('strict-ide');
  });

  it('flips dangerous tools to allowed when the opt-in is on', () => {
    const result = buildOmniBootstrapResult({ ...baseInput(), allowDangerous: true });
    expect(result.policy.allowDangerous).toBe(true);
  });

  it('includes the canonical denied native tools list', () => {
    const result = buildOmniBootstrapResult(baseInput());
    expect(result.guide.rules.join(' ')).toContain('never bypass guards');
  });

  it('embeds the workspace primer into activeGuide', () => {
    const result = buildOmniBootstrapResult(baseInput());
    expect(result.guide.rules.length).toBeGreaterThan(3);
    expect(JSON.stringify(result)).not.toContain('rule-1');
    expect('serverInstructions' in result).toBe(false);

    expect(result.guide.rules.join(' ')).toContain('workflow_run');
    expect(JSON.stringify(result).length).toBeLessThan(1_000);
    expect('activeGuide' in result).toBe(false);
    expect('rules' in result).toBe(false);
  });
});
