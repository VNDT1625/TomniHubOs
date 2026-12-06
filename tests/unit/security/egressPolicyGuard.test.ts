/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import { resolveEgressPolicy, type EgressPolicy } from '@/common/security/egressPolicy';
import { createChatTemporarySecretStore, protectChatData } from '@process/services/security/chatDataProtection';
import { createKeyedSecretIndex } from '@process/services/security/keyedSecretIndex';
import { createSemanticEgressGuard } from '@process/services/security/semanticEgressGuard';

const policy = (patch: Partial<EgressPolicy> = {}): EgressPolicy => resolveEgressPolicy({ ...patch });

const guardInput = (serializedPayload: string, destination?: string) => ({
  serializedPayload,
  origin: 'tomny://provider-execution',
  policyVersion: 'policy-1',
  modelVersion: 'laya-1',
  ...(destination === undefined ? {} : { destination }),
});

describe('semantic egress guard with user policy', () => {
  it('blocks non-allowlisted destinations in strict mode', async () => {
    const guard = createSemanticEgressGuard({ egressPolicy: policy() });
    await expect(guard.inspect(guardInput('public text', 'https://unknown.example.net/api'))).resolves.toMatchObject({
      decision: 'block',
      audit: { reasonCode: 'egress_domain_not_allowlisted' },
    });
  });

  it('allows allowlisted and one-level wildcard destinations in strict mode', async () => {
    const guard = createSemanticEgressGuard({ egressPolicy: policy() });
    await expect(guard.inspect(guardInput('public text', 'https://api.openai.com/v1'))).resolves.toMatchObject({
      decision: 'allow',
      audit: { reasonCode: 'deterministic_low_risk' },
    });
    await expect(guard.inspect(guardInput('public text', 'https://abc.supabase.co/rest'))).resolves.toMatchObject({
      decision: 'allow',
    });
    await expect(guard.inspect(guardInput('public text', 'https://a.b.supabase.co/rest'))).resolves.toMatchObject({
      decision: 'block',
      audit: { reasonCode: 'egress_domain_not_allowlisted' },
    });
  });

  it('always allows loopback destinations, even with an empty allowlist', async () => {
    const guard = createSemanticEgressGuard({ egressPolicy: policy({ egressAllowedDomains: [] }) });
    await expect(guard.inspect(guardInput('public text', 'http://127.0.0.1:11434/api'))).resolves.toMatchObject({
      decision: 'allow',
    });
    await expect(guard.inspect(guardInput('public text', 'https://api.openai.com/v1'))).resolves.toMatchObject({
      decision: 'block',
      audit: { reasonCode: 'egress_domain_not_allowlisted' },
    });
  });

  it('allows non-allowlisted destinations with an audit reason when strict mode is off', async () => {
    const guard = createSemanticEgressGuard({ egressPolicy: policy({ egressStrict: false }) });
    await expect(guard.inspect(guardInput('public text', 'https://unknown.example.net/api'))).resolves.toMatchObject({
      decision: 'allow',
      audit: { reasonCode: 'egress_domain_not_allowlisted_audit' },
    });
  });

  it('reads the policy fresh through a reader function', async () => {
    let current = policy();
    const guard = createSemanticEgressGuard({ egressPolicy: () => current });
    await expect(guard.inspect(guardInput('public text', 'https://unknown.example.net'))).resolves.toMatchObject({
      decision: 'block',
    });
    current = policy({ egressAllowedDomains: ['unknown.example.net'] });
    await expect(guard.inspect(guardInput('public text', 'https://unknown.example.net'))).resolves.toMatchObject({
      decision: 'allow',
    });
  });

  it('rewrites secret findings when masking is on and allows them audited when masking is off', async () => {
    const payload = 'authorization: Bearer fixture-value-123';
    const masked = await createSemanticEgressGuard({ egressPolicy: policy() }).inspect(
      guardInput(payload, 'https://api.openai.com/v1')
    );
    expect(masked.decision).toBe('rewrite');
    expect(masked.serializedPayload).not.toContain('fixture-value-123');

    const unmasked = await createSemanticEgressGuard({ egressPolicy: policy({ secretMasking: false }) }).inspect(
      guardInput(payload, 'https://api.openai.com/v1')
    );
    expect(unmasked).toMatchObject({
      decision: 'allow',
      serializedPayload: payload,
      audit: { reasonCode: 'secret_masking_disabled_audit' },
    });
  });

  it('still blocks vault-registered secrets when masking is off', async () => {
    const index = createKeyedSecretIndex('vault-1', Buffer.alloc(32, 7));
    index.add('sk-live-123');
    const guard = createSemanticEgressGuard({ egressPolicy: policy({ secretMasking: false }), keyedSecretIndex: index });
    await expect(
      guard.inspect({
        ...guardInput('prefix sk-live-123 suffix', 'https://api.openai.com/v1'),
        cacheScope: {
          accountId: 'a',
          workspaceId: 'w',
          vaultRevision: 'vault-1',
          destination: 'https://api.openai.com/v1',
        },
      })
    ).resolves.toMatchObject({ decision: 'block', audit: { reasonCode: 'registered_secret_match' } });
  });

  it('keeps the legacy content-only behaviour when no policy is configured', async () => {
    const guard = createSemanticEgressGuard();
    await expect(guard.inspect(guardInput('public text', 'https://unknown.example.net'))).resolves.toMatchObject({
      decision: 'allow',
      audit: { reasonCode: 'deterministic_low_risk' },
    });
  });
});

describe('chat data protection with user policy', () => {
  const codec = {
    available: () => true,
    encrypt: (value: string) => Buffer.from(value, 'utf8').toString('base64'),
    decrypt: (value: string) => Buffer.from(value, 'base64').toString('utf8'),
  };
  const createStore = () =>
    createChatTemporarySecretStore(codec, { now: () => 1_700_000_000_000, newHandle: () => 'temp://chat/test' });
  const classifier = {
    execution: 'local' as const,
    classify: async () => ({
      findings: [{ start: 30, end: 38, category: 'unclassified', confidence: 0.95, label: 'private code' }],
    }),
  };
  const text = 'Thông tin riêng của tôi là mã 7A-91-XY.';

  it('protects findings when masking is on', async () => {
    const store = createStore();
    const result = await protectChatData(
      { sessionId: 'chat-policy-1', source: 'text', text, destination: 'https://api.openai.com/v1' },
      { store, classifier, egressPolicy: policy() }
    );
    expect(result.decision).toBe('protected');
    expect(store.list('chat-policy-1')).toHaveLength(1);
  });

  it('allows findings unmasked with an egress audit entry when masking is off', async () => {
    const store = createStore();
    const result = await protectChatData(
      { sessionId: 'chat-policy-2', source: 'text', text, destination: 'https://api.openai.com/v1' },
      { store, classifier, egressPolicy: policy({ secretMasking: false }) }
    );
    expect(result).toMatchObject({ decision: 'allow', rewrittenText: text, secrets: [] });
    expect(store.list('chat-policy-2')).toEqual([]);
    expect(store.audit('chat-policy-2')).toEqual([
      expect.objectContaining({ event: 'egress', destination: 'https://api.openai.com/v1', decision: 'allow' }),
    ]);
    expect(JSON.stringify(store.audit('chat-policy-2'))).not.toContain('7A-91-XY');
  });

  it('blocks non-allowlisted destinations in strict mode before classification', async () => {
    const store = createStore();
    const result = await protectChatData(
      { sessionId: 'chat-policy-3', source: 'text', text, destination: 'https://unknown.example.net/hook' },
      { store, classifier, egressPolicy: policy() }
    );
    expect(result).toMatchObject({ decision: 'block', reason: 'egress_domain_not_allowlisted' });
    expect(store.audit('chat-policy-3')).toEqual([
      expect.objectContaining({ event: 'egress', decision: 'block' }),
    ]);
  });

  it('audits non-allowlisted destinations and still protects findings when strict mode is off', async () => {
    const store = createStore();
    const result = await protectChatData(
      { sessionId: 'chat-policy-4', source: 'text', text, destination: 'https://unknown.example.net/hook' },
      { store, classifier, egressPolicy: policy({ egressStrict: false }) }
    );
    expect(result.decision).toBe('protected');
    expect(store.audit('chat-policy-4')).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 'egress', decision: 'allow' })])
    );
  });

  it('still fails closed when the classifier is unavailable, even with masking off', async () => {
    const result = await protectChatData(
      { sessionId: 'chat-policy-5', source: 'text', text, destination: 'https://api.openai.com/v1' },
      { store: createStore(), egressPolicy: policy({ secretMasking: false }) }
    );
    expect(result).toMatchObject({ decision: 'block', reason: 'semantic_classifier_unavailable' });
  });
});
