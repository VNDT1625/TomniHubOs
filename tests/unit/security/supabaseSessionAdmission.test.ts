import { describe, expect, it, vi } from 'vitest';

import { createSupabaseSessionAdmission } from '@process/services/security/accountSession/supabaseSessionAdmission';
import type { AuthenticatedAccountSession } from '@process/services/security/accountSession/types';

const b64url = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');
const jwt = (exp: number): string => `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ exp, sub: 'subject-1' }))}.signature`;

const session: AuthenticatedAccountSession = {
  schemaVersion: 1,
  accountId: 'subject-1',
  subjectId: 'subject-1',
  issuer: 'https://proj.supabase.co',
  clientId: 'tomni-supabase',
  accessToken: jwt(1787184000),
  refreshToken: 'refresh-token-1',
  idToken: jwt(1787184000),
  expiresAt: '2026-08-20T08:00:00.000Z',
  verifiedAt: '2026-08-20T07:00:00.000Z',
};

const admission = (fetchImpl: typeof fetch) =>
  createSupabaseSessionAdmission({
    configuration: { origin: 'https://proj.supabase.co', anonKey: 'anon-key', onlineValidationMaxAgeMs: 300000 },
    accountSession: { recordVerifiedSession: async () => ({ phase: 'authenticated' as const }) } as never,
    fetch: fetchImpl,
    egressAuthority: { authorize: () => ({ decision: 'allow' }) } as never,
    now: () => new Date('2026-08-20T09:00:00.000Z'),
  });

describe('supabase session refresh', () => {
  it('exchanges the refresh token and returns the rotated session', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('auth/v1/token?grant_type=refresh_token');
      expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'refresh-token-1' });
      return new Response(
        JSON.stringify({
          access_token: jwt(1787227200),
          refresh_token: 'refresh-token-2',
          expires_in: 3600,
          user: { id: 'subject-1', email: 'user@example.com' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const result = await admission(fetchImpl as never).refreshSession(session, new AbortController().signal);
    expect(result.status).toBe('refreshed');
    if (result.status === 'refreshed') {
      expect(result.session.refreshToken).toBe('refresh-token-2');
      expect(result.session.expiresAt).toBe('2026-08-20T12:00:00.000Z');
      expect(result.session.displayName).toBe('user@example.com');
    }
  });

  it('reports revoked when the refresh grant is rejected', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    const result = await admission(fetchImpl as never).refreshSession(session, new AbortController().signal);
    expect(result).toEqual({ status: 'revoked' });
  });

  it('reports revoked when the refreshed subject does not match', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ access_token: jwt(1787227200), refresh_token: 'refresh-token-2', user: { id: 'someone-else' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const result = await admission(fetchImpl as never).refreshSession(session, new AbortController().signal);
    expect(result).toEqual({ status: 'revoked' });
  });
});
