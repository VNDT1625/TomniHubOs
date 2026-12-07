import type { ProviderDestinationBinding } from '@process/services/tomnyProviderStore';
import { resolveProviderMediaDestination, type ProviderMediaRoute } from './providerMediaProtocol';
import {
  assertProviderDiscoveryDestination,
  type ProviderDnsLookup,
} from '@process/services/security/providerDiscovery/providerDiscoveryBridge';

export class ProviderDestinationAuthorityError extends Error {
  public constructor() {
    super('Provider destination authority denied the request.');
    this.name = 'ProviderDestinationAuthorityError';
  }
}

export type ProviderDestinationAuthorityOptions = Readonly<{
  /** Main-owned session identity; callers cannot supply an account identity. */
  actorId: () => string;
  providerStore: Readonly<{
    getDestinationBinding?(id: string): Promise<ProviderDestinationBinding | undefined>;
  }>;
  dnsLookup?: ProviderDnsLookup;
  now?: () => number;
  evidenceTtlMs?: number;
}>;

/** Opaque-to-renderer evidence for one account-owned saved provider destination. */
export type ProviderDestinationAdmission = Readonly<{
  accountId: string;
  providerId: string;
  destination: string;
  hostname: string;
  version: number;
  expiresAt: number;
  purpose: 'chat' | 'discovery' | 'media' | 'media-artifact';
  mediaRoute?: ProviderMediaRoute;
  artifactUrl?: string;
}>;

const authorityKey = (accountId: string, providerId: string): string => `${accountId}\u0000${providerId}`;

export const resolveChatDestination = (
  binding: Pick<ProviderDestinationBinding, 'endpoint' | 'isFullUrl' | 'platform'>
): string => {
  if (binding.isFullUrl) return binding.endpoint;
  let base = binding.endpoint.replace(/\/+$/u, '');
  const platform = binding.platform?.toLowerCase();
  const endpoint = new URL(base);
  if (
    (!platform || platform === 'openai' || platform === 'custom') &&
    endpoint.pathname === '/' &&
    !endpoint.search &&
    !endpoint.hash &&
    !endpoint.username &&
    !endpoint.password
  ) {
    base = endpoint.origin + '/v1';
  }
  if (platform === 'anthropic') return `${base}/v1/messages`;
  if (platform === 'gemini' || platform === 'gemini-vertex-ai') return `${base}/v1beta/models`;
  return `${base}/chat/completions`;
};

/** Derive discovery from the saved endpoint, never from renderer-supplied URLs. */
export const resolveProviderModelListDestination = (binding: ProviderDestinationBinding): string => {
  const url = new URL(binding.endpoint);
  if (url.username || url.password || url.hash || url.search) throw new ProviderDestinationAuthorityError();
  const platform = binding.platform?.toLowerCase() ?? 'openai';
  if (platform === 'bedrock' || platform === 'aws-bedrock' || platform === 'gemini-vertex-ai') {
    throw new ProviderDestinationAuthorityError();
  }
  if (!binding.isFullUrl && url.href.replace(/\/+$/u, '') === 'https://api.cline.bot/api/v1') {
    return 'https://api.cline.bot/api/v1/ai/cline/recommended-models';
  }
  if (
    platform === 'codex' &&
    binding.isFullUrl &&
    url.href.replace(/\/+$/u, '') === 'https://chatgpt.com/backend-api/codex/responses'
  ) {
    return 'https://chatgpt.com/backend-api/codex/models?client_version=0.104.0';
  }
  const gemini = platform === 'gemini';
  let base = url.pathname.replace(/\/+$/u, '');
  if (binding.isFullUrl) {
    if (base.endsWith('/models')) return url.href.replace(/\/+$/u, '');
    const suffix = /\/(?:chat\/completions|responses|messages|models\/[^/]+:generateContent)$/u;
    if (!suffix.test(base)) throw new ProviderDestinationAuthorityError();
    base = base.replace(suffix, '');
  }
  if (!base && (gemini || platform === 'anthropic' || platform === 'openai' || platform === 'custom')) {
    base = gemini ? '/v1beta' : '/v1';
  }
  url.pathname = `${base}/models`;
  return url.href;
};

const resolveMediaArtifactDestination = (binding: ProviderDestinationBinding, artifactUrl: string): string => {
  if (binding.platform?.toLowerCase() !== 'xai') throw new ProviderDestinationAuthorityError();
  let url: URL;
  try {
    url = new URL(artifactUrl);
  } catch {
    throw new ProviderDestinationAuthorityError();
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'vidgen.x.ai' ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new ProviderDestinationAuthorityError();
  }
  return url.href;
};

const admissionKey = (
  accountId: string,
  providerId: string,
  purpose: ProviderDestinationAdmission['purpose']
): string => `${authorityKey(accountId, providerId)}\u0000${purpose}`;

const resolveAdmissionDestination = (
  binding: ProviderDestinationBinding,
  purpose: ProviderDestinationAdmission['purpose'],
  mediaRoute?: ProviderMediaRoute,
  artifactUrl?: string,
): string => {
  if (purpose === 'discovery') return resolveProviderModelListDestination(binding);
  if (purpose === 'media') {
    if (!mediaRoute) throw new ProviderDestinationAuthorityError();
    return resolveProviderMediaDestination(binding, mediaRoute);
  }
  if (purpose === 'media-artifact') {
    if (!artifactUrl) throw new ProviderDestinationAuthorityError();
    return resolveMediaArtifactDestination(binding, artifactUrl);
  }
  if (mediaRoute || artifactUrl) throw new ProviderDestinationAuthorityError();
  return resolveChatDestination(binding);
};

const requireActor = (actorId: () => string): string => {
  const resolved = actorId().trim();
  if (!resolved) throw new ProviderDestinationAuthorityError();
  return resolved;
};

/**
 * Admits only a saved, versioned provider endpoint for the live Main account.
 * A mutable renderer host is never an input. Legacy store entries lacking a
 * destination revision remain denied until explicitly saved again.
 */
export const createProviderDestinationAuthority = (options: ProviderDestinationAuthorityOptions) => {
  const revoked = new Set<string>();
  const active = new Map<string, ProviderDestinationAdmission>();
  const accountOwners = new Map<string, string>();
  const now = options.now ?? Date.now;
  const evidenceTtlMs = options.evidenceTtlMs ?? 60_000;
  if (!Number.isSafeInteger(evidenceTtlMs) || evidenceTtlMs < 1) {
    throw new Error('Provider destination evidence TTL must be a positive integer.');
  }

  const isActive = (admission: ProviderDestinationAdmission): boolean => {
    const key = authorityKey(admission.accountId, admission.providerId);
    const current = active.get(admissionKey(admission.accountId, admission.providerId, admission.purpose));
    return (
      !revoked.has(key) &&
      current !== undefined &&
      current.destination === admission.destination &&
      current.hostname === admission.hostname &&
      current.version === admission.version &&
      current.expiresAt === admission.expiresAt &&
      JSON.stringify(current.mediaRoute ?? null) === JSON.stringify(admission.mediaRoute ?? null) &&
      (current.artifactUrl ?? null) === (admission.artifactUrl ?? null) &&
      current.expiresAt > now()
    );
  };

  const readBinding = async (providerId: string): Promise<ProviderDestinationBinding> => {
    const binding = await options.providerStore.getDestinationBinding?.(providerId);
    if (
      !binding ||
      binding.providerId !== providerId ||
      !Number.isSafeInteger(binding.version) ||
      binding.version < 1
    ) {
      throw new ProviderDestinationAuthorityError();
    }
    return binding;
  };

  const createAdmission = async (
    providerId: string,
    purpose: ProviderDestinationAdmission['purpose'],
    mediaRoute?: ProviderMediaRoute,
    artifactUrl?: string,
  ): Promise<ProviderDestinationAdmission> => {
    const accountId = requireActor(options.actorId);
    if (revoked.has(authorityKey(accountId, providerId))) throw new ProviderDestinationAuthorityError();
    const existingOwner = accountOwners.get(providerId);
    if (existingOwner !== undefined && existingOwner !== accountId) throw new ProviderDestinationAuthorityError();
    const binding = await readBinding(providerId);
    let destination: string;
    try {
      destination = resolveAdmissionDestination(binding, purpose, mediaRoute, artifactUrl);
    } catch {
      throw new ProviderDestinationAuthorityError();
    }
    let validated: Awaited<ReturnType<typeof assertProviderDiscoveryDestination>>;
    try {
      validated = await assertProviderDiscoveryDestination(destination, options.dnsLookup);
    } catch {
      throw new ProviderDestinationAuthorityError();
    }
    const admission: ProviderDestinationAdmission = {
      accountId,
      providerId,
      destination: validated.url.href,
      hostname: validated.url.hostname,
      version: binding.version,
      expiresAt: now() + evidenceTtlMs,
      purpose,
      ...(mediaRoute ? { mediaRoute } : {}),
      ...(artifactUrl ? { artifactUrl: validated.url.href } : {}),
    };
    accountOwners.set(providerId, accountId);
    active.set(admissionKey(accountId, providerId, purpose), admission);
    return admission;
  };

  const admit = (
    providerId: string,
    purpose: 'chat' | 'discovery' | 'media' = 'chat',
    mediaRoute?: ProviderMediaRoute,
  ): Promise<ProviderDestinationAdmission> => createAdmission(providerId, purpose, mediaRoute);

  const admitMediaArtifact = (providerId: string, artifactUrl: string): Promise<ProviderDestinationAdmission> =>
    createAdmission(providerId, 'media-artifact', undefined, artifactUrl);

  return {
    admit,
    admitMediaArtifact,
    async assertCurrent(admission: ProviderDestinationAdmission): Promise<void> {
      const accountId = requireActor(options.actorId);
      if (accountId !== admission.accountId || !isActive(admission)) {
        throw new ProviderDestinationAuthorityError();
      }
      const binding = await readBinding(admission.providerId);
      if (binding.version !== admission.version) {
        active.delete(admissionKey(accountId, admission.providerId, admission.purpose));
        throw new ProviderDestinationAuthorityError();
      }
      let validated: Awaited<ReturnType<typeof assertProviderDiscoveryDestination>>;
      try {
        validated = await assertProviderDiscoveryDestination(
          resolveAdmissionDestination(binding, admission.purpose, admission.mediaRoute, admission.artifactUrl),
          options.dnsLookup
        );
      } catch {
        throw new ProviderDestinationAuthorityError();
      }
      if (validated.url.href !== admission.destination || validated.url.hostname !== admission.hostname) {
        active.delete(admissionKey(accountId, admission.providerId, admission.purpose));
        throw new ProviderDestinationAuthorityError();
      }
    },
    /** Sync-only predicate consumed by the Main TrustBroker at secret-lease time. */
    allowsProviderExecution(request: Readonly<{ accountId: string; providerId: string; hostname: string }>): boolean {
      return (['chat', 'discovery', 'media', 'media-artifact'] as const).some((purpose) => {
        const admission = active.get(admissionKey(request.accountId, request.providerId, purpose));
        return admission !== undefined && admission.hostname === request.hostname && isActive(admission);
      });
    },
    /** Releases one short-lived admission without permanently revoking its provider. */
    release(admission: ProviderDestinationAdmission): void {
      if (isActive(admission)) {
        active.delete(admissionKey(admission.accountId, admission.providerId, admission.purpose));
      }
    },
    revoke(admission: Pick<ProviderDestinationAdmission, 'accountId' | 'providerId'>): void {
      const key = authorityKey(admission.accountId, admission.providerId);
      revoked.add(key);
      active.delete(admissionKey(admission.accountId, admission.providerId, 'chat'));
      active.delete(admissionKey(admission.accountId, admission.providerId, 'discovery'));
      active.delete(admissionKey(admission.accountId, admission.providerId, 'media'));
      active.delete(admissionKey(admission.accountId, admission.providerId, 'media-artifact'));
    },
  };
};

export type ProviderDestinationAuthority = ReturnType<typeof createProviderDestinationAuthority>;
