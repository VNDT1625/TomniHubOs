import type { AccountSessionService, SessionRefreshResult } from './accountSessionService';
import { AccountSessionError, type AuthenticatedAccountSession } from './types';
import type { SupabaseAccountConfiguration } from './oidcConfiguration';
import { createSystemEgressAuthority, type SystemEgressAuthority } from '../systemEgressAuthority';

const MAX_TOKEN_LENGTH = 32_768;
const MAX_RESPONSE_BYTES = 128 * 1024;

export type SupabaseSessionAdmission = Readonly<{
  accessToken: string;
  refreshToken?: string;
}>;

type SupabaseSubject = Readonly<{ id: string; email?: string }>;

type SupabaseValidation = Readonly<{ status: 'valid'; subject: SupabaseSubject }> | Readonly<{ status: 'revoked' }>;

const parseBoundedJson = async (response: Response): Promise<unknown> => {
  if (!response.ok) throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user request failed.');
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user response exceeds its size limit.');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user response is invalid.', { cause: error });
  }
};

const parseSubject = (value: unknown): SupabaseSubject => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user response is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 512 || /\p{Cc}/u.test(record.id)) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user subject is invalid.');
  }
  if (
    record.email !== undefined &&
    (typeof record.email !== 'string' || record.email.length > 512 || /\p{Cc}/u.test(record.email))
  ) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user email is invalid.');
  }
  const email = typeof record.email === 'string' ? record.email : undefined;
  return email === undefined ? { id: record.id } : { id: record.id, email };
};

const expiryFromAccessToken = (accessToken: string, now: Date): string => {
  const parts = accessToken.split('.');
  if (parts.length !== 3) throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase access token is invalid.');
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp * 1_000 <= now.getTime()) {
      throw new Error('expired');
    }
    return new Date(claims.exp * 1_000).toISOString();
  } catch (error) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase access token is invalid or expired.', {
      cause: error,
    });
  }
};

const userEndpoint = (configuration: SupabaseAccountConfiguration): string =>
  new URL('auth/v1/user', configuration.origin).toString();

/**
 * Main owns the Supabase destination and validates every token before it enters
 * the encrypted account vault. The renderer cannot select an origin or account.
 */
export const createSupabaseSessionAdmission = (
  options: Readonly<{
    configuration: SupabaseAccountConfiguration;
    accountSession: AccountSessionService;
    fetch?: typeof fetch;
    egressAuthority?: SystemEgressAuthority;
    now?: () => Date;
  }>
): Readonly<{
    admit(session: SupabaseSessionAdmission): Promise<void>;
  validateOnline(session: AuthenticatedAccountSession, signal: AbortSignal): Promise<{ status: 'valid' | 'revoked' }>;
  refreshSession(session: AuthenticatedAccountSession, signal: AbortSignal): Promise<SessionRefreshResult>;
}> => {
  const request = options.fetch ?? fetch;
  const authority = options.egressAuthority ?? createSystemEgressAuthority();
  const now = options.now ?? (() => new Date());

  const validate = async (accessToken: string, signal: AbortSignal): Promise<SupabaseValidation> => {
    const endpoint = userEndpoint(options.configuration);
    const decision = authority.authorize({
      egressClass: 'oidc-auth',
      destination: endpoint,
      oidcIssuer: options.configuration.origin,
    });
    if (decision.decision !== 'allow') {
      throw new AccountSessionError('ACCOUNT_SESSION_INVALID', `Supabase account egress denied: ${decision.code}.`);
    }
    const response = await request(endpoint, {
      headers: {
        apikey: options.configuration.anonKey,
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
      redirect: 'error',
      signal,
    });
    if (response.status === 401 || response.status === 403) return { status: 'revoked' };
    return { status: 'valid', subject: parseSubject(await parseBoundedJson(response)) };
  };

    return {
    refreshSession: async (session, signal) => {
      if (session.issuer !== options.configuration.origin) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase session issuer is invalid.');
      }
      if (session.refreshToken === undefined) return { status: 'revoked' as const };
      const endpoint = new URL('auth/v1/token?grant_type=refresh_token', options.configuration.origin).toString();
      const decision = authority.authorize({
        egressClass: 'oidc-auth',
        destination: endpoint,
        oidcIssuer: options.configuration.origin,
      });
      if (decision.decision !== 'allow') {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', `Supabase account egress denied: ${decision.code}.`);
      }
      const response = await request(endpoint, {
        method: 'POST',
        headers: {
          apikey: options.configuration.anonKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
        redirect: 'error',
        signal,
      });
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        return { status: 'revoked' as const };
      }
      const payload = await parseBoundedJson(response);
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase refresh response is invalid.');
      }
      const record = payload as Record<string, unknown>;
      const accessToken = typeof record.access_token === 'string' ? record.access_token : '';
      const refreshToken = typeof record.refresh_token === 'string' ? record.refresh_token : '';
      if (accessToken.length === 0 || accessToken.length > MAX_TOKEN_LENGTH || refreshToken.length === 0 || refreshToken.length > MAX_TOKEN_LENGTH) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase refresh response is invalid.');
      }
      const subject = parseSubject(record.user);
      if (subject.id !== session.subjectId) return { status: 'revoked' as const };
      const verifiedAt = now();
      return {
        status: 'refreshed' as const,
        session: {
          schemaVersion: 1 as const,
          accountId: session.accountId,
          subjectId: session.subjectId,
          issuer: session.issuer,
          clientId: session.clientId,
          ...(subject.email === undefined ? (session.displayName === undefined ? {} : { displayName: session.displayName }) : { displayName: subject.email }),
          accessToken,
          refreshToken,
          idToken: accessToken,
          expiresAt: expiryFromAccessToken(accessToken, verifiedAt),
          verifiedAt: verifiedAt.toISOString(),
        },
      };
    },
    validateOnline: async (session, signal) => {
      if (session.issuer !== options.configuration.origin) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase session issuer is invalid.');
      }
      const result = await validate(session.accessToken, signal);
      if (result.status === 'revoked') return result;
      if (result.subject.id !== session.subjectId) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase user subject does not match the session.');
      }
      return { status: 'valid' };
    },
    admit: async (session) => {
      if (
        typeof session.accessToken !== 'string' ||
        session.accessToken.length === 0 ||
        session.accessToken.length > MAX_TOKEN_LENGTH
      ) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase access token is invalid.');
      }
      if (
        session.refreshToken !== undefined &&
        (typeof session.refreshToken !== 'string' ||
          session.refreshToken.length === 0 ||
          session.refreshToken.length > MAX_TOKEN_LENGTH)
      ) {
        throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Supabase refresh token is invalid.');
      }
      const verifiedAt = now();
      const result = await validate(session.accessToken, new AbortController().signal);
      if (result.status === 'revoked') {
        throw new AccountSessionError('ACCOUNT_SESSION_UNAUTHENTICATED', 'Supabase session is not valid.');
      }
      await options.accountSession.recordVerifiedSession({
        schemaVersion: 1,
        accountId: result.subject.id,
        subjectId: result.subject.id,
        issuer: options.configuration.origin,
        clientId: 'tomni-supabase',
        ...(result.subject.email === undefined ? {} : { displayName: result.subject.email }),
        accessToken: session.accessToken,
        ...(session.refreshToken === undefined ? {} : { refreshToken: session.refreshToken }),
        idToken: session.accessToken,
        expiresAt: expiryFromAccessToken(session.accessToken, verifiedAt),
        verifiedAt: verifiedAt.toISOString(),
      });
    },
  };
};
