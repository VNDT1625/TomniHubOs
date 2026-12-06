import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';

export type InternalCoreModelLease = Readonly<{
  consumerId: string;
  credential: string;
  model: string;
  baseUrl: string;
  release: () => void;
}>;
type CoreLeaseIssuer = (providerId: string, model: string) => Promise<InternalCoreModelLease>;
let issuer: CoreLeaseIssuer | undefined;
export const configureInternalCoreModelLeaseIssuer = (next: CoreLeaseIssuer) => {
  issuer = next;
};
export const acquireInternalCoreModelLease = async (providerId: string, model: string) => {
  if (!issuer) throw new Error('TOMNY_OAUTH_CORE_ROUTE_UNAVAILABLE');
  return issuer(providerId, model);
};
export const isInternalCoreModelConsumer = (id: string) => id.startsWith('tomny-core-model-');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
/** Ephemeral, account-bound leases. No upstream credential or session-admin key
 * leaves Main, and the child is authorized for exactly one provider/model. */
export const createInternalCoreModelLeases = (actorId: () => string, now = Date.now) => {
  const records = new Map<
    string,
    { consumerId: string; actor: string; allowedModels: readonly string[]; expiresAt: number; digest: string }
  >();
  const get = (id: string) => {
    const record = records.get(id);
    if (!record) return undefined;
    if (record.expiresAt <= now()) {
      records.delete(id);
      return undefined;
    }
    if (!record.actor || record.actor !== actorId()) {
      records.delete(id);
      return undefined;
    }
    return { consumerId: record.consumerId, allowedModels: record.allowedModels };
  };
  return {
    issue(providerId: string, model: string, baseUrl: string): InternalCoreModelLease {
      const actor = actorId();
      if (!actor) throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
      const endpoint = new URL(baseUrl);
      if (
        endpoint.protocol !== 'http:' ||
        endpoint.hostname !== '127.0.0.1' ||
        !endpoint.port ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        endpoint.pathname !== '/v1'
      )
        throw new Error('TOMNY_OAUTH_CORE_ROUTE_UNAVAILABLE');
      for (const [id, r] of records) if (r.expiresAt <= now()) records.delete(id);
      if (records.size >= 128) throw new Error('TOMNY_OAUTH_CORE_ROUTE_BUSY');
      const consumerId = 'tomny-core-model-' + randomUUID();
      const credential = randomBytes(32).toString('base64url');
      const exact = formatGatewayModelId(providerId, model);
      records.set(consumerId, {
        consumerId,
        actor,
        allowedModels: [exact],
        expiresAt: now() + 12 * 60 * 60 * 1000,
        digest: digest(credential),
      });
      return {
        consumerId,
        credential,
        model: exact,
        baseUrl,
        release: () => {
          records.delete(consumerId);
        },
      };
    },
    getConsumer: async (id: string) => get(id),
    resolveCredential: async (value: string) => {
      if (typeof value !== 'string' || value.length !== 43) return undefined;
      const hashed = digest(value);
      for (const [id, r] of records) if (r.digest === hashed) return get(id);
      return undefined;
    },
  };
};
