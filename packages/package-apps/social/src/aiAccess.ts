/** Package-local policy only. The trusted host must supply freshly verified state on every call. */
export const SOCIAL_AI_OPERATIONS = {
  'feed.read': 'social.feed.read',
  'messages.read': 'social.messages.read',
  'messages.send': 'social.messages.send',
} as const;

export type SocialAiOperation = keyof typeof SOCIAL_AI_OPERATIONS;

export type SocialAiAccessDeclaration = {
  schemaVersion: 1;
  operations: Array<{
    id: SocialAiOperation;
    capability: string;
    inputSchemaVersion: 1;
    dataClasses: Array<'personal' | 'conversation'>;
    destinationIds: string[];
  }>;
};

export const SOCIAL_AI_ACCESS_DECLARATION: SocialAiAccessDeclaration = {
  schemaVersion: 1,
  operations: [
    {
      id: 'feed.read',
      capability: SOCIAL_AI_OPERATIONS['feed.read'],
      inputSchemaVersion: 1,
      dataClasses: ['personal'],
      destinationIds: [],
    },
    {
      id: 'messages.read',
      capability: SOCIAL_AI_OPERATIONS['messages.read'],
      inputSchemaVersion: 1,
      dataClasses: ['personal', 'conversation'],
      destinationIds: [],
    },
    {
      id: 'messages.send',
      capability: SOCIAL_AI_OPERATIONS['messages.send'],
      inputSchemaVersion: 1,
      dataClasses: ['personal', 'conversation'],
      destinationIds: [],
    },
  ],
};

export type SocialAiState = {
  installed: boolean;
  enabled: boolean;
  revoked: boolean;
  trust: string;
  permissions: readonly string[];
};

export type VerifiedDevEvidence = {
  localArtifacts: boolean;
  unpackaged: boolean;
  publisherId: string;
  keyId: string;
  provenanceVerified: boolean;
};

export function authorizeSocialAiOperation(
  operation: SocialAiOperation,
  state: SocialAiState,
  evidence?: VerifiedDevEvidence
): { visible: boolean; allowed: boolean; reason: string } {
  const deny = (reason: string) => ({ visible: false, allowed: false, reason });
  if (!state.installed) return deny('STORE_PROMPT');
  if (!state.enabled || state.revoked) return deny('PACKAGE_INACTIVE');
  if (state.trust === 'dev-signed') {
    if (
      !evidence?.localArtifacts ||
      !evidence.unpackaged ||
      evidence.publisherId !== 'com.tomni' ||
      evidence.keyId !== 'tomni-store-dev-local' ||
      !evidence.provenanceVerified
    ) {
      return deny('PROVENANCE_REQUIRED');
    }
  } else if (state.trust !== 'signed-first-party') {
    return deny('PACKAGE_INACTIVE');
  }

  const permission = SOCIAL_AI_OPERATIONS[operation];
  if (
    !Object.prototype.hasOwnProperty.call(SOCIAL_AI_OPERATIONS, operation) ||
    !state.permissions.includes(permission)
  ) {
    return deny('PERMISSION_DENIED');
  }
  return { visible: true, allowed: true, reason: 'ALLOWED' };
}
