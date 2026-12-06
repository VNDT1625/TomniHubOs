import { app, safeStorage } from 'electron';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  isCopilotSdkAccountId,
  isGoogleProjectId,
  isOAuthProviderKind,
  type OAuthProviderKind,
} from '@/common/models/providerOAuthCatalog';
import type { ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';

const FILE_NAME = 'provider-oauth.v1.json';
// Keep backwards-compatible v1 storage, but allow many accounts per provider.
const MAX_RECORD_BYTES = 16 * 1024 * 1024;
const MAX_PROVIDERS = 1024;

type OAuthRecord = Readonly<{
  providerId: string;
  actorId: string;
  tokens: ProviderOAuthTokenSet;
}>;
type EncryptedDocument = Readonly<{ schemaVersion: 1; ciphertext: string }>;

export type ProviderOAuthVaultCodec = Readonly<{
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(value: string): string;
}>;

export type ProviderOAuthVaultOptions = Readonly<{
  filePath?: string;
  rootDir?: string;
  actorId: () => string;
  codec?: ProviderOAuthVaultCodec;
}>;

const defaultCodec: ProviderOAuthVaultCodec = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (value) => safeStorage.encryptString(value).toString('base64'),
  decrypt: (value) => safeStorage.decryptString(Buffer.from(value, 'base64')),
};

const boundedId = (value: string, label: string): string => {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || /\p{Cc}/u.test(trimmed)) throw new Error(`Invalid OAuth ${label}.`);
  return trimmed;
};

const resolvePath = (options: ProviderOAuthVaultOptions): string => {
  if (options.filePath !== undefined && options.rootDir !== undefined) {
    throw new Error('Provider OAuth vault path options are mutually exclusive.');
  }
  const filePath = options.filePath ?? path.join(options.rootDir ?? app.getPath('userData'), FILE_NAME);
  if (!path.isAbsolute(filePath)) throw new Error('Provider OAuth vault path must be absolute.');
  return filePath;
};

const requireProtectedStorage = (codec: ProviderOAuthVaultCodec): void => {
  if (!codec.isAvailable()) throw new Error('Secure credential storage is unavailable.');
};

const isDocument = (value: unknown): value is EncryptedDocument => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 2 &&
    record.schemaVersion === 1 &&
    typeof record.ciphertext === 'string' &&
    record.ciphertext.length > 0 &&
    record.ciphertext.length <= MAX_RECORD_BYTES
  );
};

const validRegistration = (v: unknown): boolean => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  const bounded = (x: unknown, n: number) => typeof x === 'string' && x.length > 0 && x.length <= n;
  return (
    bounded(r.clientId, 512) &&
    bounded(r.hostId, 128) &&
    bounded(r.subject, 512) &&
    (r.email === undefined || bounded(r.email, 512)) &&
    (r.idToken === undefined || bounded(r.idToken, 64 * 1024)) &&
    (r.signedOut === undefined || typeof r.signedOut === 'boolean')
  );
};
const isTokenSet = (value: unknown): value is ProviderOAuthTokenSet => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.sdkBinding !== undefined) {
    const b = record.sdkBinding as Record<string, unknown> | null;
    return (
      typeof record.providerId === 'string' &&
      isCopilotSdkAccountId(record.providerId) &&
      !!b &&
      typeof b === 'object' &&
      Object.keys(b).length === 3 &&
      b.provider === 'github-copilot' &&
      b.host === 'github.com' &&
      typeof b.login === 'string' &&
      /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u.test(b.login) &&
      record.accessToken === '' &&
      record.refreshToken === undefined &&
      record.registration === undefined &&
      record.accountId === undefined &&
      record.scope === 'sdk:local-account' &&
      record.expiresAt === Number.MAX_SAFE_INTEGER
    );
  }
  if (typeof record.providerId === 'string' && isCopilotSdkAccountId(record.providerId)) return false;
  return (
    typeof record.providerId === 'string' &&
    typeof record.accessToken === 'string' &&
    (record.accessToken.length > 0 ||
      (record.registration as { signedOut?: boolean } | undefined)?.signedOut === true) &&
    record.accessToken.length <= 16 * 1024 &&
    typeof record.expiresAt === 'number' &&
    Number.isSafeInteger(record.expiresAt) &&
    record.expiresAt > 0 &&
    typeof record.scope === 'string' &&
    record.scope.length <= 2_048 &&
    (record.refreshToken === undefined ||
      (typeof record.refreshToken === 'string' && record.refreshToken.length <= 16 * 1024)) &&
    (record.accountId === undefined || (typeof record.accountId === 'string' && record.accountId.length <= 512)) &&
    (record.registration === undefined || validRegistration(record.registration))
  );
};

const isRecord = (value: unknown): value is OAuthRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 3 &&
    typeof record.providerId === 'string' &&
    typeof record.actorId === 'string' &&
    isTokenSet(record.tokens) &&
    record.tokens.providerId === record.providerId
  );
};

const parseRecords = (plain: string): OAuthRecord[] => {
  let value: unknown;
  try {
    value = JSON.parse(plain);
  } catch {
    throw new Error('Provider OAuth vault is malformed.');
  }
  if (!Array.isArray(value) || value.length > MAX_PROVIDERS || value.some((item) => !isRecord(item))) {
    throw new Error('Provider OAuth vault format is invalid.');
  }
  return value;
};

/** Main-only, OS-encrypted OAuth token storage bound to the active account. */
export const createProviderOAuthVault = (options: ProviderOAuthVaultOptions): ProviderOAuthVault => {
  const filePath = resolvePath(options);
  const codec = options.codec ?? defaultCodec;
  let mutation = Promise.resolve();
  const mutate = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = mutation.then(operation, operation);
    mutation = result.then(
      (): void => undefined,
      (): void => undefined
    );
    return result;
  };
  const actor = (): string => boundedId(options.actorId(), 'account');

  const read = async (): Promise<OAuthRecord[]> => {
    requireProtectedStorage(codec);
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Provider OAuth vault cannot be read safely.', { cause: error });
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_RECORD_BYTES)
      throw new Error('Provider OAuth vault exceeds its size limit.');
    let document: unknown;
    try {
      document = JSON.parse(raw);
    } catch (error) {
      throw new Error('Provider OAuth vault is malformed.', { cause: error });
    }
    if (!isDocument(document)) throw new Error('Provider OAuth vault format is invalid.');
    try {
      return parseRecords(codec.decrypt(document.ciphertext));
    } catch (error) {
      throw new Error('Provider OAuth vault cannot be decrypted.', { cause: error });
    }
  };

  const write = async (records: OAuthRecord[]): Promise<void> => {
    requireProtectedStorage(codec);
    if (records.length > MAX_PROVIDERS) throw new Error('Provider OAuth vault capacity has been reached.');
    const output = JSON.stringify({ schemaVersion: 1, ciphertext: codec.encrypt(JSON.stringify(records)) });
    if (Buffer.byteLength(output, 'utf8') > MAX_RECORD_BYTES)
      throw new Error('Provider OAuth vault exceeds its size limit.');
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    try {
      await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
      await writeFile(temporaryPath, output, { encoding: 'utf8', mode: 0o600 });
      await rename(temporaryPath, filePath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch((): undefined => undefined);
      throw new Error('Provider OAuth vault cannot be saved safely.', { cause: error });
    }
  };

  return {
    load: async (providerId) => {
      const id = boundedId(providerId, 'provider');
      const currentActor = actor();
      const records = await read();
      if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return records.find((record) => record.providerId === id && record.actorId === currentActor)?.tokens;
    },
    save: async (tokens) => {
      const currentActor = actor();
      return mutate(async () => {
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        if (!isTokenSet(tokens)) throw new Error('Provider OAuth token set is invalid.');
        const providerId = boundedId(tokens.providerId, 'provider');
        const records = (await read()).filter(
          (record) => !(record.providerId === providerId && record.actorId === currentActor)
        );
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        await write([...records, { providerId, actorId: currentActor, tokens }]);
      });
    },
    remove: async (providerId) => {
      const currentActor = actor();
      return mutate(async () => {
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        const id = boundedId(providerId, 'provider');
        const records = await read();
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        const next = records.filter((record) => !(record.providerId === id && record.actorId === currentActor));
        if (next.length === 0) {
          await rm(filePath, { force: true });
          return;
        }
        if (next.length !== records.length) await write(next);
      });
    },
  };
};


const CLIENT_CONFIG_FILE_NAME = 'provider-oauth-clients.v1.json';
const MAX_CLIENT_CONFIGS = 256;

export type ProviderOAuthUserClientConfig = Readonly<{
  kind: OAuthProviderKind;
  clientId: string;
  clientSecret?: string;
  quotaProject?: string;
  scope?: string;
}>;

type ClientConfigRecord = Readonly<{
  actorId: string;
  config: ProviderOAuthUserClientConfig;
}>;

export type ProviderOAuthClientConfigVault = Readonly<{
  list(): Promise<readonly ProviderOAuthUserClientConfig[]>;
  save(config: ProviderOAuthUserClientConfig): Promise<void>;
  remove(kind: OAuthProviderKind): Promise<void>;
}>;

const boundedField = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/\p{Cc}/u.test(value);

const isUserClientConfig = (value: unknown): value is ProviderOAuthUserClientConfig => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    isOAuthProviderKind(r.kind) &&
    boundedField(r.clientId, 512) &&
    (r.clientSecret === undefined || boundedField(r.clientSecret, 4096)) &&
    (r.quotaProject === undefined || (typeof r.quotaProject === 'string' && isGoogleProjectId(r.quotaProject))) &&
    (r.scope === undefined || boundedField(r.scope, 512))
  );
};

const isClientConfigRecord = (value: unknown): value is ClientConfigRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return Object.keys(r).length === 2 && typeof r.actorId === 'string' && isUserClientConfig(r.config);
};

const parseClientConfigRecords = (plain: string): ClientConfigRecord[] => {
  let value: unknown;
  try {
    value = JSON.parse(plain);
  } catch {
    throw new Error('Provider OAuth client vault is malformed.');
  }
  if (!Array.isArray(value) || value.length > MAX_CLIENT_CONFIGS || value.some((item) => !isClientConfigRecord(item))) {
    throw new Error('Provider OAuth client vault format is invalid.');
  }
  return value;
};

/** Main-only, OS-encrypted storage for user-supplied OAuth client IDs bound to the active account. */
export const createProviderOAuthClientConfigVault = (
  options: ProviderOAuthVaultOptions
): ProviderOAuthClientConfigVault => {
  const filePath = options.filePath ?? path.join(options.rootDir ?? app.getPath('userData'), CLIENT_CONFIG_FILE_NAME);
  if (!path.isAbsolute(filePath)) throw new Error('Provider OAuth client vault path must be absolute.');
  const codec = options.codec ?? defaultCodec;
  let mutation = Promise.resolve();
  const mutate = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = mutation.then(operation, operation);
    mutation = result.then(
      (): void => undefined,
      (): void => undefined
    );
    return result;
  };
  const actor = (): string => boundedId(options.actorId(), 'account');

  const read = async (): Promise<ClientConfigRecord[]> => {
    requireProtectedStorage(codec);
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Provider OAuth client vault cannot be read safely.', { cause: error });
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_RECORD_BYTES)
      throw new Error('Provider OAuth client vault exceeds its size limit.');
    let document: unknown;
    try {
      document = JSON.parse(raw);
    } catch (error) {
      throw new Error('Provider OAuth client vault is malformed.', { cause: error });
    }
    if (!isDocument(document)) throw new Error('Provider OAuth client vault format is invalid.');
    try {
      return parseClientConfigRecords(codec.decrypt(document.ciphertext));
    } catch (error) {
      throw new Error('Provider OAuth client vault cannot be decrypted.', { cause: error });
    }
  };

  const write = async (records: ClientConfigRecord[]): Promise<void> => {
    requireProtectedStorage(codec);
    if (records.length > MAX_CLIENT_CONFIGS) throw new Error('Provider OAuth client vault capacity has been reached.');
    const output = JSON.stringify({ schemaVersion: 1, ciphertext: codec.encrypt(JSON.stringify(records)) });
    if (Buffer.byteLength(output, 'utf8') > MAX_RECORD_BYTES)
      throw new Error('Provider OAuth client vault exceeds its size limit.');
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    try {
      await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
      await writeFile(temporaryPath, output, { encoding: 'utf8', mode: 0o600 });
      await rename(temporaryPath, filePath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch((): undefined => undefined);
      throw new Error('Provider OAuth client vault cannot be saved safely.', { cause: error });
    }
  };

  return {
    list: async () => {
      const currentActor = actor();
      const records = await read();
      if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return records.filter((record) => record.actorId === currentActor).map((record) => record.config);
    },
    save: async (config) => {
      const currentActor = actor();
      return mutate(async () => {
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        if (!isUserClientConfig(config)) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_INVALID');
        const normalized: ProviderOAuthUserClientConfig = {
          kind: config.kind,
          clientId: config.clientId.trim(),
          ...(config.clientSecret?.trim() ? { clientSecret: config.clientSecret.trim() } : {}),
          ...(config.quotaProject?.trim() ? { quotaProject: config.quotaProject.trim() } : {}),
          ...(config.scope?.trim() ? { scope: config.scope.trim() } : {}),
        };
        const records = (await read()).filter(
          (record) => !(record.config.kind === normalized.kind && record.actorId === currentActor)
        );
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        await write([...records, { actorId: currentActor, config: normalized }]);
      });
    },
    remove: async (kind) => {
      const currentActor = actor();
      return mutate(async () => {
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        if (!isOAuthProviderKind(kind)) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_INVALID');
        const records = await read();
        if (actor() !== currentActor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        const next = records.filter((record) => !(record.config.kind === kind && record.actorId === currentActor));
        if (next.length === 0) {
          await rm(filePath, { force: true });
          return;
        }
        if (next.length !== records.length) await write(next);
      });
    },
  };
};
