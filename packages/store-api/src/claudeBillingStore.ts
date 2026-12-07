import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type pg from 'pg';
import type { ClaudeBillingAttempt, ClaudeBillingConnection, ClaudeBillingStore } from './claudeLinkedBilling.js';

const MAX_SEALED = 131072;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const PROFILE = /^uprof_[A-Za-z0-9]{1,180}$/u;
const statePattern = /^[A-Za-z0-9_-]{43,128}$/u;
const hash = (state: string) => createHash('sha256').update(state).digest('hex');
const bind = (kind: string, owner: string, profile: string, stateHash?: string) =>
  JSON.stringify(['tomny-claude-v1', kind, owner, profile, stateHash ?? '']);
const identity = (owner: string, profile?: string) => {
  if (!UUID.test(owner) || (profile !== undefined && !PROFILE.test(profile)))
    throw new Error('CLAUDE_BILLING_IDENTITY_INVALID');
};
type KeyRing = Readonly<{ current: string; keys: ReadonlyMap<string, Uint8Array> }>;
export const createClaudeBillingCodec = (ring: KeyRing) => {
  if (!/^[A-Za-z0-9._-]{1,64}$/u.test(ring.current) || !ring.keys.has(ring.current))
    throw new Error('CLAUDE_BILLING_KEY_INVALID');
  const keys = new Map<string, Buffer>();
  for (const [id, key] of ring.keys) {
    if (!/^[A-Za-z0-9._-]{1,64}$/u.test(id) || key.byteLength !== 32) throw new Error('CLAUDE_BILLING_KEY_INVALID');
    keys.set(id, Buffer.from(key));
  }
  return {
    seal(value: unknown, aad: string) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keys.get(ring.current)!, nonce);
      cipher.setAAD(Buffer.from(aad));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      const envelope = JSON.stringify({
        v: 1,
        k: ring.current,
        n: nonce.toString('base64url'),
        t: cipher.getAuthTag().toString('base64url'),
        c: ciphertext.toString('base64url'),
      });
      if (Buffer.byteLength(envelope) > MAX_SEALED) throw new Error('CLAUDE_BILLING_STORAGE_LIMIT');
      return envelope;
    },
    open(sealed: string, aad: string): unknown {
      try {
        if (typeof sealed !== 'string' || Buffer.byteLength(sealed) > MAX_SEALED) throw new Error();
        const env = JSON.parse(sealed) as { v?: unknown; k?: unknown; n?: unknown; t?: unknown; c?: unknown };
        if (
          env.v !== 1 ||
          typeof env.k !== 'string' ||
          typeof env.n !== 'string' ||
          typeof env.t !== 'string' ||
          typeof env.c !== 'string'
        )
          throw new Error();
        const key = keys.get(env.k),
          nonce = Buffer.from(env.n, 'base64url'),
          tag = Buffer.from(env.t, 'base64url');
        if (!key || nonce.length !== 12 || tag.length !== 16) throw new Error();
        const decipher = createDecipheriv('aes-256-gcm', key, nonce);
        decipher.setAAD(Buffer.from(aad));
        decipher.setAuthTag(tag);
        return JSON.parse(
          Buffer.concat([decipher.update(Buffer.from(env.c, 'base64url')), decipher.final()]).toString('utf8')
        );
      } catch {
        throw new Error('CLAUDE_BILLING_STORAGE_INVALID');
      }
    },
  };
};
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const token = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 16384 && !/\p{Cc}/u.test(v);
const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const connection = (v: unknown, profile: string): ClaudeBillingConnection => {
  const d = obj(v);
  if (
    d.profileId !== profile ||
    typeof d.connectionId !== 'string' ||
    !/^ocon_[A-Za-z0-9]{1,180}$/u.test(d.connectionId) ||
    !token(d.accessToken) ||
    !time(d.expiresAt) ||
    (d.refreshToken !== undefined && !token(d.refreshToken)) ||
    (d.refreshExpiresAt !== undefined && !time(d.refreshExpiresAt)) ||
    (d.refreshToken === undefined) !== (d.refreshExpiresAt === undefined)
  )
    throw new Error('CLAUDE_BILLING_STORAGE_INVALID');
  return d as ClaudeBillingConnection;
};

/**
 * Requires a dedicated PostgreSQL pool with direct/session-mode connections.
 * Session advisory locks are deliberately not used through transaction poolers.
 * Each save is an autocommitted statement so a failed OAuth refresh cannot
 * roll back a consumed-refresh marker. No transaction spans the network call.
 */
export const createClaudeBillingStore = (options: {
  pool: Pick<pg.Pool, 'query' | 'connect'>;
  keyRing: KeyRing;
  connectionMode: 'direct' | 'session';
  now?: () => number;
  lockWaitMs?: number;
}) => {
  if (!['direct', 'session'].includes(options.connectionMode)) throw new Error('CLAUDE_BILLING_SESSION_POOL_REQUIRED');
  const codec = createClaudeBillingCodec(options.keyRing),
    pool = options.pool,
    now = options.now ?? Date.now;
  const wait = Math.min(Math.max(options.lockWaitMs ?? 5000, 0), 30000);
  const resolveProfile = async (owner: string) => {
    identity(owner);
    const q = await pool.query<{ profile_id: string }>(
      'SELECT profile_id FROM claude_billing_profiles WHERE owner_id=$1',
      [owner]
    );
    const profile = q.rows[0]?.profile_id;
    if (!profile || !PROFILE.test(profile)) throw new Error('CLAUDE_BILLING_PROFILE_REQUIRED');
    return profile;
  };
  const withOwner = async <T>(owner: string, work: (client: pg.PoolClient) => Promise<T>): Promise<T> => {
    // One lock per owner serializes attempts, profile binding and refresh.
    const key = createHash('sha256')
      .update('tomny-claude-billing:' + owner)
      .digest()
      .readBigInt64BE(0)
      .toString();
    const client = await pool.connect();
    let locked = false,
      broken = false;
    try {
      const stop = Date.now() + wait;
      for (;;) {
        const result = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS locked', [
          key,
        ]);
        if (result.rows[0]?.locked === true) {
          locked = true;
          break;
        }
        if (Date.now() >= stop) throw new Error('CLAUDE_BILLING_BUSY');
        await delay(Math.min(100, Math.max(1, stop - Date.now())));
      }
      return await work(client);
    } catch (e) {
      // A failed transport can leave lock ownership uncertain.
      if (!locked) broken = true;
      throw e;
    } finally {
      try {
        if (locked) {
          const result = await client.query<{ unlocked: boolean }>(
            'SELECT pg_advisory_unlock($1::bigint) AS unlocked',
            [key]
          );
          if (result.rows[0]?.unlocked !== true) broken = true;
        }
      } catch {
        broken = true;
      }
      client.release(broken);
    }
  };
  const store: ClaudeBillingStore = {
    async putAttempt(a: ClaudeBillingAttempt) {
      identity(a.owner, a.profileId);
      if (
        !statePattern.test(a.state) ||
        !statePattern.test(a.verifier) ||
        !time(a.expiresAt) ||
        a.expiresAt <= now() ||
        a.expiresAt > now() + 600000
      )
        throw new Error('CLAUDE_BILLING_ATTEMPT_INVALID');
      await withOwner(a.owner, async (client) => {
        // Retain at most the latest unconsumed attempt per owner.
        await client.query('DELETE FROM claude_billing_attempts WHERE owner_id=$1', [a.owner]);
        const h = hash(a.state);
        await client.query(
          'INSERT INTO claude_billing_attempts(state_hash,owner_id,profile_id,expires_at,sealed) VALUES($1,$2,$3,to_timestamp($4::double precision/1000),$5)',
          [h, a.owner, a.profileId, a.expiresAt, codec.seal(a, bind('attempt', a.owner, a.profileId, h))]
        );
      });
    },
    async consumeAttempt(owner, state) {
      identity(owner);
      if (!statePattern.test(state)) return undefined;
      const h = hash(state);
      return withOwner(owner, async (client) => {
        const q = await client.query<{ profile_id: string; sealed: string }>(
          'DELETE FROM claude_billing_attempts WHERE owner_id=$1 AND state_hash=$2 RETURNING profile_id,sealed',
          [owner, h]
        );
        const row = q.rows[0];
        if (!row) return undefined;
        const a = obj(codec.open(row.sealed, bind('attempt', owner, row.profile_id, h)));
        if (
          a.owner !== owner ||
          a.profileId !== row.profile_id ||
          a.state !== state ||
          typeof a.verifier !== 'string' ||
          !statePattern.test(a.verifier) ||
          !time(a.expiresAt)
        )
          throw new Error('CLAUDE_BILLING_STORAGE_INVALID');
        if (a.expiresAt <= now()) return undefined;
        return a as ClaudeBillingAttempt;
      });
    },
    async withConnection(owner, profileId, operation) {
      identity(owner, profileId);
      return withOwner(owner, async (client) => {
        const mapping = await client.query<{ profile_id: string }>(
          'SELECT profile_id FROM claude_billing_profiles WHERE owner_id=$1',
          [owner]
        );
        if (mapping.rows[0]?.profile_id !== profileId) throw new Error('CLAUDE_BILLING_PROFILE_REQUIRED');
        const q = await client.query<{ sealed: string }>(
          'SELECT sealed FROM claude_billing_connections WHERE owner_id=$1 AND profile_id=$2',
          [owner, profileId]
        );
        const row = q.rows[0],
          aad = bind('connection', owner, profileId);
        const current = row ? connection(codec.open(row.sealed, aad), profileId) : undefined;
        let live = true;
        const assertLive = () => {
          if (!live) throw new Error('CLAUDE_BILLING_LOCK_RELEASED');
        };
        try {
          return await operation({
            current,
            async save(value) {
              assertLive();
              const sealed = codec.seal(connection(value, profileId), aad);
              const result = await client.query(
                'INSERT INTO claude_billing_connections(owner_id,profile_id,sealed) VALUES($1,$2,$3) ON CONFLICT(owner_id) DO UPDATE SET sealed=EXCLUDED.sealed,updated_at=now() WHERE claude_billing_connections.profile_id=EXCLUDED.profile_id',
                [owner, profileId, sealed]
              );
              if (result.rowCount !== 1) throw new Error('CLAUDE_BILLING_PROFILE_REQUIRED');
            },
            async remove() {
              assertLive();
              await client.query('DELETE FROM claude_billing_connections WHERE owner_id=$1 AND profile_id=$2', [
                owner,
                profileId,
              ]);
            },
          });
        } finally {
          live = false;
        }
      });
    },
  };
  // Operator-controlled bounded cleanup; no periodic job is started implicitly.
  const pruneExpiredAttempts = async () => {
    const q = await pool.query(
      'DELETE FROM claude_billing_attempts WHERE state_hash IN (SELECT state_hash FROM claude_billing_attempts WHERE expires_at<=now() ORDER BY expires_at LIMIT 1000)'
    );
    return q.rowCount ?? 0;
  };
  return { store, resolveProfile, pruneExpiredAttempts };
};
