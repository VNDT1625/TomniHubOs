import { describe, expect, it } from 'vitest';
import { createClaudeBillingCodec, createClaudeBillingStore } from '../src/claudeBillingStore.js';
import type { ClaudeBillingAttempt, ClaudeBillingConnection } from '../src/claudeLinkedBilling.js';
const alice = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  bob = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const now = 1800000000000;
const keys = new Map([
  ['v1', Buffer.alloc(32, 1)],
  ['v2', Buffer.alloc(32, 2)],
]);
const keyRing = { current: 'v2', keys };
const binding = (owner: string, profileId: string): ClaudeBillingConnection => ({
  profileId,
  connectionId: 'ocon_' + owner[0],
  accessToken: 'test-access',
  expiresAt: now + 3600000,
  refreshToken: 'test-refresh',
  refreshExpiresAt: now + 86400000,
});
const attempt = (owner = alice, state = 'a'.repeat(43)): ClaudeBillingAttempt => ({
  owner,
  profileId: owner === alice ? 'uprof_alice' : 'uprof_bob',
  state,
  verifier: 'v'.repeat(64),
  expiresAt: now + 300000,
});
const fixture = () => {
  const profiles = new Map([
    [alice, 'uprof_alice'],
    [bob, 'uprof_bob'],
  ]);
  const attempts = new Map<string, { owner: string; profile_id: string; sealed: string }>();
  const connections = new Map<string, { profile_id: string; sealed: string }>();
  const locks = new Set<string>();
  let serial = 0;
  const query = async (sql: string, p: unknown[] = []) => {
    const [a, b, c, d, e] = p.map(String);
    let rows: unknown[] = [],
      rowCount = 0;
    if (sql.includes('pg_try_advisory_lock')) {
      const locked = !locks.has(a);
      if (locked) locks.add(a);
      rows = [{ locked }];
    } else if (sql.includes('pg_advisory_unlock')) rows = [{ unlocked: locks.delete(a) }];
    else if (sql.startsWith('SELECT profile_id')) rows = profiles.has(a) ? [{ profile_id: profiles.get(a) }] : [];
    else if (sql.startsWith('DELETE FROM claude_billing_attempts WHERE owner_id=$1 AND')) {
      const r = attempts.get(b);
      if (r?.owner === a) {
        rows = [r];
        attempts.delete(b);
        rowCount = 1;
      }
    } else if (sql.startsWith('DELETE FROM claude_billing_attempts WHERE owner_id=$1')) {
      for (const [k, r] of attempts) if (r.owner === a) attempts.delete(k);
    } else if (sql.startsWith('INSERT INTO claude_billing_attempts')) {
      attempts.set(a, { owner: b, profile_id: c, sealed: e });
      rowCount = 1;
    } else if (sql.startsWith('SELECT sealed')) {
      const r = connections.get(a);
      if (r?.profile_id === b) rows = [r];
    } else if (sql.startsWith('INSERT INTO claude_billing_connections')) {
      const r = connections.get(a);
      if (!r || r.profile_id === b) {
        connections.set(a, { profile_id: b, sealed: c });
        rowCount = 1;
      }
    } else if (sql.startsWith('DELETE FROM claude_billing_connections')) {
      if (connections.get(a)?.profile_id === b) connections.delete(a);
    } else throw new Error('unexpected SQL');
    return { rows, rowCount };
  };
  const pool = {
    query,
    connect: async () => {
      serial++;
      return {
        query,
        release: () => {
          serial--;
        },
      };
    },
  };
  const build = () =>
    createClaudeBillingStore({
      pool: pool as never,
      keyRing,
      connectionMode: 'direct',
      now: () => now,
      lockWaitMs: 1000,
    });
  return { build, attempts, connections, locks, active: () => serial };
};
describe('Claude linked billing encrypted PostgreSQL adapter (simulated SQL)', () => {
  it('encrypts credentials, binds ciphertext to owner and supports old decryption keys', () => {
    const old = createClaudeBillingCodec({ current: 'v1', keys }),
      current = createClaudeBillingCodec(keyRing);
    const value = { secret: 'example-only' };
    const sealed = old.seal(value, 'owner-a');
    expect(sealed).not.toContain('example-only');
    expect(current.open(sealed, 'owner-a')).toEqual(value);
    expect(() => current.open(sealed, 'owner-b')).toThrow('CLAUDE_BILLING_STORAGE_INVALID');
    expect(() => current.open(sealed.slice(0, -1), 'owner-a')).toThrow('CLAUDE_BILLING_STORAGE_INVALID');
    expect(() => createClaudeBillingCodec({ current: 'missing', keys })).toThrow();
  });
  it('consumes a callback only once for its mapped owner, replacing abandoned attempts', async () => {
    const f = fixture(),
      one = f.build(),
      two = f.build();
    expect(await one.resolveProfile(alice)).toBe('uprof_alice');
    await one.store.putAttempt(attempt());
    await one.store.putAttempt(attempt(alice, 'b'.repeat(43)));
    expect(f.attempts.size).toBe(1);
    expect([...f.attempts.values()][0].sealed).not.toContain('v'.repeat(64));
    expect(await two.store.consumeAttempt(bob, 'b'.repeat(43))).toBeUndefined();
    expect(await two.store.consumeAttempt(alice, 'a'.repeat(43))).toBeUndefined();
    const results = await Promise.all([
      one.store.consumeAttempt(alice, 'b'.repeat(43)),
      two.store.consumeAttempt(alice, 'b'.repeat(43)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(f.attempts.size).toBe(0);
    expect(f.active()).toBe(0);
  });
  it('preserves committed consumed-refresh markers after an error and prevents profile substitution', async () => {
    const f = fixture(),
      one = f.build(),
      two = f.build();
    const record = binding(alice, 'uprof_alice');
    await one.store.withConnection(alice, 'uprof_alice', async (slot) => slot.save(record));
    expect(f.connections.get(alice)?.sealed).not.toContain('test-refresh');
    await expect(two.store.withConnection(bob, 'uprof_alice', async () => undefined)).rejects.toThrow(
      'CLAUDE_BILLING_PROFILE_REQUIRED'
    );
    await expect(
      one.store.withConnection(alice, 'uprof_alice', async (slot) => {
        await slot.save({ ...record, refreshToken: undefined, refreshExpiresAt: undefined, expiresAt: 1 });
        throw new Error('upstream failed');
      })
    ).rejects.toThrow('upstream failed');
    await two.store.withConnection(alice, 'uprof_alice', async (slot) => {
      expect(slot.current?.refreshToken).toBeUndefined();
      expect(slot.current?.expiresAt).toBe(1);
      await slot.remove();
    });
    expect(f.connections.size).toBe(0);
    expect(f.locks.size).toBe(0);
    expect(f.active()).toBe(0);
  });
  it('serializes concurrent operations across two store instances', async () => {
    const f = fixture(),
      one = f.build(),
      two = f.build();
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>((r) => {
        release = r;
      }),
      ready = new Promise<void>((r) => {
        started = r;
      });
    const order: string[] = [];
    const first = one.store.withConnection(alice, 'uprof_alice', async (slot) => {
      order.push('first');
      started();
      await gate;
      await slot.save(binding(alice, 'uprof_alice'));
    });
    await ready;
    const second = two.store.withConnection(alice, 'uprof_alice', async (slot) => {
      order.push('second');
      expect(slot.current?.connectionId).toBe('ocon_a');
    });
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
    expect(f.locks.size).toBe(0);
  });
});
