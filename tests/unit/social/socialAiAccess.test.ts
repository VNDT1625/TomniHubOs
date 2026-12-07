import { describe, expect, it } from 'vitest';
import {
  authorizeSocialAiOperation as authorize,
  SOCIAL_AI_ACCESS_DECLARATION,
  SOCIAL_AI_OPERATIONS,
  type SocialAiState,
  type VerifiedDevEvidence,
} from '../../../packages/package-apps/social/src/aiAccess';

const evidence: VerifiedDevEvidence = {
  localArtifacts: true,
  unpackaged: true,
  publisherId: 'com.tomni',
  keyId: 'tomni-store-dev-local',
  provenanceVerified: true,
};

describe('Social AI access manifest declaration', () => {
  it('declares exactly the three reviewed operations with their required permissions', () => {
    expect(SOCIAL_AI_ACCESS_DECLARATION).toEqual({
      schemaVersion: 1,
      operations: [
        {
          id: 'feed.read',
          capability: 'social.feed.read',
          inputSchemaVersion: 1,
          dataClasses: ['personal'],
          destinationIds: [],
        },
        {
          id: 'messages.read',
          capability: 'social.messages.read',
          inputSchemaVersion: 1,
          dataClasses: ['personal', 'conversation'],
          destinationIds: [],
        },
        {
          id: 'messages.send',
          capability: 'social.messages.send',
          inputSchemaVersion: 1,
          dataClasses: ['personal', 'conversation'],
          destinationIds: [],
        },
      ],
    });
  });
});

describe.each(Object.entries(SOCIAL_AI_OPERATIONS))('Social AI operation %s', (name, permission) => {
  const operation = name as keyof typeof SOCIAL_AI_OPERATIONS;
  const state: SocialAiState = {
    installed: true,
    enabled: true,
    revoked: false,
    trust: 'signed-first-party',
    permissions: [permission],
  };

  it('permits only with its granted permission', () => {
    expect(authorize(operation, state)).toEqual({ visible: true, allowed: true, reason: 'ALLOWED' });
  });

  it.each([
    [{ installed: false }, 'STORE_PROMPT'],
    [{ enabled: false }, 'PACKAGE_INACTIVE'],
    [{ revoked: true }, 'PACKAGE_INACTIVE'],
    [{ trust: 'unsigned-revoked' }, 'PACKAGE_INACTIVE'],
    [{ permissions: [] }, 'PERMISSION_DENIED'],
    [{ trust: 'dev-signed' }, 'PROVENANCE_REQUIRED'],
  ] as const)('rejects %j', (patch, reason) => {
    expect(authorize(operation, { ...state, ...patch })).toEqual({
      visible: false,
      allowed: false,
      reason,
    });
  });

  it('allows a verified local dev build', () => {
    expect(authorize(operation, { ...state, trust: 'dev-signed' }, evidence).allowed).toBe(true);
  });

  it.each([
    { localArtifacts: false },
    { unpackaged: false },
    { publisherId: 'other' },
    { keyId: 'other' },
    { provenanceVerified: false },
  ])('rejects invalid dev evidence %j', (patch) => {
    expect(authorize(operation, { ...state, trust: 'dev-signed' }, { ...evidence, ...patch }).reason).toBe(
      'PROVENANCE_REQUIRED'
    );
  });

  it('rechecks stale operation references after disable or permission removal', () => {
    const invoke = (current: SocialAiState) => authorize(operation, current);
    expect(invoke(state).allowed).toBe(true);
    expect(invoke({ ...state, enabled: false }).allowed).toBe(false);
    expect(invoke({ ...state, permissions: [] }).allowed).toBe(false);
  });
});
