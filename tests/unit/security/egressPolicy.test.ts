/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EGRESS_ALLOWED_DOMAINS,
  DEFAULT_EGRESS_POLICY,
  evaluateEgressDestination,
  isEgressDomainAllowed,
  isLoopbackHost,
  MAX_EGRESS_ALLOWED_DOMAINS,
  normalizeEgressAllowedDomains,
  normalizeEgressDomain,
  resolveEgressPolicy,
  resolveNewConversationSessionMode,
} from '@/common/security/egressPolicy';
import { createEgressPolicyReader } from '@process/services/security/egressPolicyReader';

describe('egress policy resolver', () => {
  it('defaults safely when nothing is saved', () => {
    expect(resolveEgressPolicy({})).toEqual(DEFAULT_EGRESS_POLICY);
    expect(DEFAULT_EGRESS_POLICY).toMatchObject({ egressStrict: true, secretMasking: true, yoloMode: false });
    expect([...DEFAULT_EGRESS_POLICY.egressAllowedDomains]).toEqual([...DEFAULT_EGRESS_ALLOWED_DOMAINS]);
  });

  it('falls back per field when saved values have the wrong type', () => {
    const policy = resolveEgressPolicy({
      egressStrict: 'yes',
      egressAllowedDomains: 'api.openai.com',
      secretMasking: 0,
      yoloMode: 'on',
    });
    expect(policy).toEqual(DEFAULT_EGRESS_POLICY);
  });

  it('keeps explicit booleans and an explicit empty allowlist', () => {
    const policy = resolveEgressPolicy({
      egressStrict: false,
      egressAllowedDomains: [],
      secretMasking: false,
      yoloMode: true,
    });
    expect(policy).toEqual({ egressStrict: false, egressAllowedDomains: [], secretMasking: false, yoloMode: true });
  });

  it('normalises domains: trim, lowercase, URL paste, dedupe, invalid entries dropped', () => {
    expect(
      normalizeEgressAllowedDomains([
        '  API.OpenAI.com ',
        'https://api.anthropic.com/v1/messages',
        'api.openai.com',
        'not a domain!',
        '*.Supabase.CO',
        '',
        42,
        null,
        'example.com:8443/path',
      ])
    ).toEqual(['api.openai.com', 'api.anthropic.com', '*.supabase.co', 'example.com']);
  });

  it('rejects malformed patterns and caps the list at 64', () => {
    expect(normalizeEgressDomain('*')).toBeUndefined();
    expect(normalizeEgressDomain('*.com')).toBeUndefined();
    expect(normalizeEgressDomain('-bad.com')).toBeUndefined();
    expect(normalizeEgressDomain('a..b.com')).toBeUndefined();
    expect(normalizeEgressDomain('exa mple.com')).toBeUndefined();
    expect(normalizeEgressDomain('localhost')).toBe('localhost');
    expect(normalizeEgressDomain('[::1]')).toBe('::1');
    const many = Array.from({ length: 80 }, (_, index) => `host-${index}.example.com`);
    expect(normalizeEgressAllowedDomains(many)).toHaveLength(MAX_EGRESS_ALLOWED_DOMAINS);
  });
});

describe('egress domain matcher', () => {
  const allowed = ['api.openai.com', '*.supabase.co', 'github.com'];

  it('matches exact hosts only', () => {
    expect(isEgressDomainAllowed('api.openai.com', allowed)).toBe(true);
    expect(isEgressDomainAllowed('openai.com', allowed)).toBe(false);
    expect(isEgressDomainAllowed('sub.api.openai.com', allowed)).toBe(false);
    expect(isEgressDomainAllowed('api.openai.com.evil.test', allowed)).toBe(false);
  });

  it('matches *.domain for exactly one subdomain level', () => {
    expect(isEgressDomainAllowed('abc.supabase.co', allowed)).toBe(true);
    expect(isEgressDomainAllowed('a.b.supabase.co', allowed)).toBe(false);
    expect(isEgressDomainAllowed('supabase.co', allowed)).toBe(false);
  });

  it('always allows loopback hosts', () => {
    for (const host of ['localhost', 'api.localhost', '127.0.0.1', '127.10.20.30', '::1']) {
      expect(isLoopbackHost(host)).toBe(true);
      expect(isEgressDomainAllowed(host, [])).toBe(true);
    }
    expect(isLoopbackHost('128.0.0.1')).toBe(false);
    expect(isLoopbackHost('localhost.evil.test')).toBe(false);
  });

  it('evaluates destinations against strict and non-strict policy', () => {
    const strict = resolveEgressPolicy({});
    expect(evaluateEgressDestination('https://api.openai.com/v1/chat', strict)).toMatchObject({
      allowed: true,
      reason: 'allowlisted',
    });
    expect(evaluateEgressDestination('https://unknown.example.net/x', strict)).toMatchObject({
      allowed: false,
      reason: 'not_allowlisted_strict',
    });
    expect(evaluateEgressDestination('http://127.0.0.1:11434/api', strict)).toMatchObject({
      allowed: true,
      reason: 'loopback',
    });
    const relaxed = resolveEgressPolicy({ egressStrict: false });
    expect(evaluateEgressDestination('https://unknown.example.net/x', relaxed)).toMatchObject({
      allowed: true,
      reason: 'not_allowlisted_audit',
    });
    expect(evaluateEgressDestination('not a destination', relaxed)).toMatchObject({
      allowed: false,
      reason: 'invalid_destination',
    });
    expect(evaluateEgressDestination(undefined, relaxed).allowed).toBe(false);
  });
});

describe('egress policy reader', () => {
  it('reads and validates saved config through the injected getter', async () => {
    const values: Record<string, unknown> = {
      'security.egressStrict': false,
      'security.egressAllowedDomains': ['Example.COM', 'bad domain', 'example.com'],
      'security.secretMasking': false,
      'security.yoloMode': true,
    };
    const read = createEgressPolicyReader(async (key) => values[key]);
    await expect(read()).resolves.toEqual({
      egressStrict: false,
      egressAllowedDomains: ['example.com'],
      secretMasking: false,
      yoloMode: true,
    });
  });

  it('resolves to the safe default when the config read fails', async () => {
    const read = createEgressPolicyReader(async () => {
      throw new Error('storage unavailable');
    });
    await expect(read()).resolves.toEqual(DEFAULT_EGRESS_POLICY);
  });
});

describe('new conversation session mode', () => {
  const base = {
    fullAutoMode: 'yolo',
    availableModes: ['default', 'plan', 'yolo'],
  };

  it('defaults to full-auto only when YOLO is on and nothing was chosen', () => {
    expect(resolveNewConversationSessionMode({ ...base, yoloMode: true })).toBe('yolo');
    expect(resolveNewConversationSessionMode({ ...base, yoloMode: false })).toBeUndefined();
  });

  it('lets a chosen backend mode win over the global YOLO preference', () => {
    expect(resolveNewConversationSessionMode({ ...base, yoloMode: true, preferredMode: 'plan' })).toBe('plan');
    expect(
      resolveNewConversationSessionMode({
        ...base,
        yoloMode: true,
        legacyYoloMode: true,
        legacyYoloModeValue: 'default',
      })
    ).toBe('default');
  });

  it('ignores modes the backend does not offer', () => {
    expect(
      resolveNewConversationSessionMode({ ...base, yoloMode: true, preferredMode: 'missing', fullAutoMode: 'gone' })
    ).toBeUndefined();
  });
});
