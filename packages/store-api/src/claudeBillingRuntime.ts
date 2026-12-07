import pg from 'pg';
import { createClaudeBillingStore } from './claudeBillingStore.js';
import { createClaudeLinkedBillingService } from './claudeLinkedBilling.js';
import { createClaudeBillingInference } from './claudeBillingInference.js';

const metadata = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';
const required = (env: Readonly<Record<string, string | undefined>>, key: string) => {
  const value = env[key]?.trim();
  if (!value || value.length > 32768) throw new Error('CLAUDE_BILLING_CONFIG_MISSING:' + key);
  return value;
};

/** GCP's metadata service issues the assertion; never use a static assertion or self-sign it. */
export const createClaudeBillingGcpAssertion = (options: {
  audience: string;
  subject: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) => {
  if (!options.audience || options.audience.length > 2048 || !/^\d{1,64}$/u.test(options.subject))
    throw new Error('CLAUDE_BILLING_ASSERTION_CONFIG_INVALID');
  return async () => {
    const url = new URL(metadata);
    url.searchParams.set('audience', options.audience);
    url.searchParams.set('format', 'full');
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(url, {
        headers: { 'Metadata-Flavor': 'Google' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error('CLAUDE_BILLING_ASSERTION_UNAVAILABLE');
    }
    if (!response.ok || response.headers.get('Metadata-Flavor') !== 'Google' || !response.body)
      throw new Error('CLAUDE_BILLING_ASSERTION_UNAVAILABLE');
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 32768) {
          await reader.cancel();
          throw new Error('CLAUDE_BILLING_ASSERTION_INVALID');
        }
        parts.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    const assertion = Buffer.concat(parts).toString('utf8').trim();
    try {
      const segments = assertion.split('.');
      if (segments.length !== 3 || segments.some((s) => !/^[a-zA-Z0-9_-]+$/u.test(s))) throw new Error();
      const header = JSON.parse(Buffer.from(segments[0], 'base64url').toString('utf8'));
      const claim = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
      const now = Math.floor((options.now ?? Date.now)() / 1000);
      if (
        header.alg !== 'RS256' ||
        typeof header.kid !== 'string' ||
        !header.kid ||
        claim.iss !== 'https://accounts.google.com' ||
        claim.sub !== options.subject ||
        claim.aud !== options.audience ||
        !Number.isSafeInteger(claim.iat) ||
        !Number.isSafeInteger(claim.exp) ||
        claim.iat > now + 60 ||
        claim.exp <= now + 30 ||
        claim.exp - claim.iat > 3600 ||
        claim.exp <= claim.iat
      )
        throw new Error();
    } catch {
      throw new Error('CLAUDE_BILLING_ASSERTION_INVALID');
    }
    // Anthropic verifies the assertion signature against the registered issuer.
    return assertion;
  };
};

export const createClaudeBillingRuntime = (env: Readonly<Record<string, string | undefined>>) => {
  if (env.TOMNY_CLAUDE_LINKED_BILLING_ENABLED !== '1') return undefined;
  // Require an operator-provisioned registration and explicit direct/session pool.
  const clientId = required(env, 'TOMNY_CLAUDE_BILLING_CLIENT_ID');
  const redirectUri = required(env, 'TOMNY_CLAUDE_BILLING_REDIRECT_URI');
  const mode = required(env, 'TOMNY_CLAUDE_BILLING_DB_MODE');
  if (mode !== 'direct' && mode !== 'session') throw new Error('CLAUDE_BILLING_SESSION_POOL_REQUIRED');
  const databaseUrl = required(env, 'TOMNY_CLAUDE_BILLING_DATABASE_URL');
  let db: URL;
  try {
    db = new URL(databaseUrl);
  } catch {
    throw new Error('CLAUDE_BILLING_DATABASE_INVALID');
  }
  if (
    !['postgres:', 'postgresql:'].includes(db.protocol) ||
    !db.hostname ||
    !db.username ||
    ['postgres', 'supabase_admin'].includes(decodeURIComponent(db.username).toLowerCase()) ||
    db.port === '6543' ||
    db.searchParams.get('pgbouncer') === 'true'
  )
    throw new Error('CLAUDE_BILLING_DATABASE_INVALID');
  const current = required(env, 'TOMNY_CLAUDE_BILLING_KEY_ID');
  const keyring = new Map<string, Uint8Array>();
  try {
    const raw = JSON.parse(required(env, 'TOMNY_CLAUDE_BILLING_KEYS_JSON'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 8) throw new Error();
    for (const [id, key] of Object.entries(raw)) {
      if (typeof key !== 'string') throw new Error();
      const bytes = Buffer.from(key, 'base64');
      if (bytes.length !== 32 || bytes.toString('base64') !== key) throw new Error();
      keyring.set(id, bytes);
    }
  } catch {
    throw new Error('CLAUDE_BILLING_KEY_INVALID');
  }
  const assertion = createClaudeBillingGcpAssertion({
    audience: required(env, 'TOMNY_CLAUDE_BILLING_WIF_AUDIENCE'),
    subject: required(env, 'TOMNY_CLAUDE_BILLING_WIF_SUBJECT'),
  });
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
  });
  const storage = createClaudeBillingStore({ pool, keyRing: { current, keys: keyring }, connectionMode: mode });
  const billing = createClaudeLinkedBillingService({
    clientId,
    redirectUri,
    assertion,
    resolveProfile: storage.resolveProfile,
    store: storage.store,
  });
  const inference = createClaudeBillingInference({ billing });
  return { billing, inference, close: () => pool.end() };
};
export type ClaudeBillingRuntime = NonNullable<ReturnType<typeof createClaudeBillingRuntime>>;
