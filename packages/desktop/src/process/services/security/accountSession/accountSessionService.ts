import {
  AccountSessionError,
  assertAuthenticatedAccountSession,
  toAccountSessionSnapshot,
  type AccountSessionChange,
  type AccountSessionSnapshot,
  type AuthenticatedAccountSession,
} from './types';
import type { AccountSessionVault } from './accountSessionVault';

export type OnlineSessionValidation = Readonly<{ status: 'valid' | 'revoked' }>;

/** Result of exchanging a refresh token for a fresh access token. */
export type SessionRefreshResult =
  | Readonly<{ status: 'refreshed'; session: AuthenticatedAccountSession }>
  | Readonly<{ status: 'revoked' }>;

/** Trusted Main-only adapter that rotates an expiring session via its refresh token. */
export type SessionRefresher = (
  session: AuthenticatedAccountSession,
  signal: AbortSignal
) => Promise<SessionRefreshResult>;

/** Trusted Main-only adapter for the future OIDC refresh/introspection endpoint. */
export type OnlineSessionValidator = (
  session: AuthenticatedAccountSession,
  signal: AbortSignal
) => Promise<OnlineSessionValidation>;

export type AccountSessionServiceOptions = Readonly<{
  vault: AccountSessionVault;
    validateOnline: OnlineSessionValidator;
  /** Optional refresh-token rotation; without it a session ends at access-token expiry. */
  refreshSession?: SessionRefresher;
  now?: () => Date;
  /** Maximum age of a successful online validation before protected actions revalidate. */
    onlineValidationMaxAgeMs?: number;
  /** Keep the verified session fresh while its actual access token is valid. */
  autoRevalidate?: boolean;
}>;

export type AccountSessionService = Readonly<{
  restore(signal?: AbortSignal): Promise<AccountSessionSnapshot>;
  recordVerifiedSession(session: AuthenticatedAccountSession): Promise<AccountSessionSnapshot>;
  signOut(): Promise<void>;
  snapshot(): AccountSessionSnapshot;
  requireOnlineSession(): AuthenticatedAccountSession;
  /** Observe secret-free Main-process session changes. */
  subscribe?(listener: (change: AccountSessionChange) => void): () => void;
  /** Earliest exact timestamp at which online execution must be re-evaluated. */
  onlineExecutionDeadline?(): string | undefined;
}>;

const isFuture = (isoDate: string, now: Date): boolean => Date.parse(isoDate) > now.getTime();

const isOnlineValidationFresh = (verifiedAt: string, now: Date, maximumAgeMs: number | undefined): boolean => {
  if (maximumAgeMs === undefined) return true;
  const verifiedAtMs = Date.parse(verifiedAt);
  return Number.isFinite(verifiedAtMs) && verifiedAtMs <= now.getTime() && now.getTime() - verifiedAtMs < maximumAgeMs;
};

const onlineValidationDeadline = (verifiedAt: string, maximumAgeMs: number | undefined): number | undefined => {
  if (maximumAgeMs === undefined) return undefined;
  const verifiedAtMs = Date.parse(verifiedAt);
  return Number.isFinite(verifiedAtMs) ? verifiedAtMs + maximumAgeMs : undefined;
};

/** Legacy synthetic sessions are never eligible for restoration or online validation. */
const isLegacySyntheticSession = (session: AuthenticatedAccountSession): boolean =>
  session.issuer === 'tomny://local-account' ||
  session.clientId === 'tomny-desktop-local' ||
  /^(?:local|sovereign-local)-/.test(session.accountId) ||
  /^(?:local|sovereign-local)-/.test(session.subjectId);

/**
 * Main-owned account authority. A saved session does not become trusted merely
 * by loading it: it must be online-validated, except for its strictly local
 * grace mode. Callers may never provide an account ID to this service.
 */
export const createAccountSessionService = (options: AccountSessionServiceOptions): AccountSessionService => {
  const now = options.now ?? (() => new Date());
  if (
    options.onlineValidationMaxAgeMs !== undefined &&
    (!Number.isSafeInteger(options.onlineValidationMaxAgeMs) || options.onlineValidationMaxAgeMs <= 0)
  ) {
    throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Online validation maximum age is invalid.');
  }
    let current: AuthenticatedAccountSession | undefined;
  let sessionEpoch = 0;
  let vaultQueue: Promise<unknown> = Promise.resolve();
  const serializeVault = <T>(operation: () => Promise<T>): Promise<T> => {
        const next = vaultQueue.catch((): undefined => undefined).then(operation);
    vaultQueue = next;
    return next;
  };
    let onlineValidated = false;
  let renewalTimer:ReturnType<typeof setTimeout>|undefined;
  let renewalController:AbortController|undefined;
  const cancelRenewal=()=>{if(renewalTimer!==undefined)clearTimeout(renewalTimer);renewalTimer=undefined;renewalController?.abort();renewalController=undefined;};
  const listeners = new Set<(change: AccountSessionChange) => void>();

  const snapshot = (): AccountSessionSnapshot => {
    const base = toAccountSessionSnapshot(current, now().getTime());
    if (base.phase === 'unauthenticated') return base;
    return onlineValidated ? { ...base, offlineLocalOnly: false } : base;
  };

  const onlineExecutionDeadline = (): string | undefined => {
    if (current === undefined || !onlineValidated) return undefined;
    const clock = now();
    const expiresAtMs = Date.parse(current.expiresAt);
    const validationDeadlineMs = onlineValidationDeadline(current.verifiedAt, options.onlineValidationMaxAgeMs);
    const deadlineMs = validationDeadlineMs === undefined ? expiresAtMs : Math.min(expiresAtMs, validationDeadlineMs);
    if (!Number.isFinite(deadlineMs) || deadlineMs <= clock.getTime()) return undefined;
    return new Date(deadlineMs).toISOString();
  };

  const notify = (reason: AccountSessionChange['reason']): void => {
    const deadline = onlineExecutionDeadline();
    const change: AccountSessionChange = {
      reason,
      snapshot: snapshot(),
      ...(deadline === undefined ? {} : { onlineExecutionDeadline: deadline }),
    };
    for (const listener of listeners) {
      try {
        listener(change);
      } catch {
        // An observer must never alter Main-owned authentication state.
      }
    }
  };

    const invalidateCurrent = (): void => {
        sessionEpoch++;
    cancelRenewal();
    current = undefined;
    onlineValidated = false;
    notify('invalidated');
  };

  const clearInvalidPersistedSession = async (): Promise<void> => {
    invalidateCurrent();
        await serializeVault(() => options.vault.clear());
  };

    const signOut = async (): Promise<void> => {
        sessionEpoch++;
    cancelRenewal();
    current = undefined;
    onlineValidated = false;
    notify('signed_out');
        await serializeVault(() => options.vault.clear());
  };

        const REFRESH_LEAD_MS=60_000;
    const attemptRefresh=async(captured:AuthenticatedAccountSession):Promise<boolean>=>{
      if(options.refreshSession===undefined||captured.refreshToken===undefined)return false;
      const controller=new AbortController();renewalController=controller;
      const timer=setTimeout(()=>controller.abort(),15_000);
      try{
        const result=await options.refreshSession(captured,controller.signal);
        if(current!==captured||controller.signal.aborted)return true;
        if(result.status==='revoked'){await clearInvalidPersistedSession();return true;}
        await recordVerifiedSession(result.session,'restored');
        return true;
      }catch{
        if(current!==captured)return true;
        if(!isFuture(captured.expiresAt,now())||!isOnlineValidationFresh(captured.verifiedAt,now(),options.onlineValidationMaxAgeMs)){onlineValidated=false;notify('invalidated');}
        scheduleRenewal(30_000);
        return true;
      }finally{clearTimeout(timer);if(renewalController===controller)renewalController=undefined;}
    };
    const scheduleRenewal = (retryDelay?:number):void=>{
    if(!options.autoRevalidate||!current||options.onlineValidationMaxAgeMs===undefined)return;
    if(renewalTimer!==undefined)clearTimeout(renewalTimer);
    const captured=current,remaining=Date.parse(captured.expiresAt)-now().getTime();
        if(remaining<=0&&!(options.refreshSession!==undefined&&captured.refreshToken!==undefined))return;
    const lead=Math.min(30_000,Math.max(1,Math.floor(options.onlineValidationMaxAgeMs/5)));
    const due=Date.parse(captured.verifiedAt)+options.onlineValidationMaxAgeMs-lead-now().getTime();
        const delay=Math.max(1,Math.min(Math.max(remaining,1),Math.max(1,retryDelay??due),2_147_483_647));
    renewalTimer=setTimeout(()=>{
      renewalTimer=undefined;
            if(current!==captured)return;
      if(Date.parse(captured.expiresAt)-now().getTime()<=REFRESH_LEAD_MS&&options.refreshSession!==undefined&&captured.refreshToken!==undefined){void attemptRefresh(captured);return;}
      if(!isFuture(captured.expiresAt,now())){invalidateCurrent();return;}
      const controller=new AbortController();renewalController=controller;
      const timer=setTimeout(()=>controller.abort(),15_000);
      void (async()=>{
        try{
          const result=await options.validateOnline(captured,controller.signal);
          if(current!==captured||controller.signal.aborted)return;
                    if(result.status==='revoked'){if(await attemptRefresh(captured))return;await clearInvalidPersistedSession();return;}
          if(!isFuture(captured.expiresAt,now())){invalidateCurrent();return;}
          // The stored token is unchanged. Restore always validates it online.
          // Avoid a late disk write resurrecting a signed-out session.
          current={...captured,verifiedAt:now().toISOString()};
          onlineValidated=true;
          notify('restored');
          scheduleRenewal();
        }catch{
          if(current!==captured)return;
          if(!isOnlineValidationFresh(captured.verifiedAt,now(),options.onlineValidationMaxAgeMs)){
            onlineValidated=false;notify('invalidated');
          }
          scheduleRenewal(15_000);
        }finally{
          clearTimeout(timer);
          if(renewalController===controller)renewalController=undefined;
          if(controller.signal.aborted&&current===captured&&renewalTimer===undefined)scheduleRenewal(15_000);
        }
      })();
    },delay);
    renewalTimer.unref?.();
  };

  const recordVerifiedSession = async (
    session: AuthenticatedAccountSession,
        reason: 'recorded' | 'restored' = 'recorded',
    epoch = ++sessionEpoch
  ): Promise<AccountSessionSnapshot> => {
    assertAuthenticatedAccountSession(session);
    const clock = now();
    if (!isFuture(session.expiresAt, clock)) {
      throw new AccountSessionError('ACCOUNT_SESSION_INVALID', 'Verified account session is expired.');
    }
    const persisted: AuthenticatedAccountSession = {
      ...session,
      verifiedAt: clock.toISOString(),
      ...(session.offlineLocalOnlyUntil === undefined ? {} : { offlineLocalOnlyUntil: session.offlineLocalOnlyUntil }),
    };
        await serializeVault(async () => {
      if (epoch === sessionEpoch) await options.vault.save(persisted);
    });
    if (epoch !== sessionEpoch) return snapshot();
                    cancelRenewal();



    current = persisted;
    onlineValidated = true;
    notify(reason);
    scheduleRenewal();
    return snapshot();
  };

  const restore = async (signal?: AbortSignal): Promise<AccountSessionSnapshot> => {
                    cancelRenewal();



        const epoch = ++sessionEpoch;
    const loaded = await serializeVault(() => options.vault.load());
    if (epoch !== sessionEpoch) return snapshot();
    current = loaded;
    onlineValidated = false;
    if (current === undefined) {
      notify('restored');
      return snapshot();
    }
    if (isLegacySyntheticSession(current)) {
      await clearInvalidPersistedSession();
      return snapshot();
    }
    const clock = now();
        if (!isFuture(current.expiresAt, clock)) {
      if (options.refreshSession !== undefined && current.refreshToken !== undefined) {
        try {
          const refreshed = await options.refreshSession(current, signal ?? new AbortController().signal);
          if (epoch !== sessionEpoch) return snapshot();
          if (refreshed.status === 'refreshed') return recordVerifiedSession(refreshed.session, 'restored', epoch);
        } catch (error) {
          if (epoch !== sessionEpoch) return snapshot();
          if (signal?.aborted) throw error;
          if (current.offlineLocalOnlyUntil !== undefined && isFuture(current.offlineLocalOnlyUntil, clock)) {
            notify('restored');
            scheduleRenewal(15_000);
            return snapshot();
          }
          onlineValidated = false;
          notify('invalidated');
          scheduleRenewal(15_000);
          return snapshot();
        }
      }
      await clearInvalidPersistedSession();
      return snapshot();
    }
    try {
            const result = await options.validateOnline(current, signal ?? new AbortController().signal);
      if (epoch !== sessionEpoch) return snapshot();
            if (result.status === 'revoked') {
        if (options.refreshSession !== undefined && current.refreshToken !== undefined) {
          const refreshed = await options.refreshSession(current, signal ?? new AbortController().signal);
          if (epoch !== sessionEpoch) return snapshot();
          if (refreshed.status === 'refreshed') return recordVerifiedSession(refreshed.session, 'restored', epoch);
        }
        await clearInvalidPersistedSession();
        return snapshot();
      }
            return recordVerifiedSession(current, 'restored', epoch);
    } catch (error) {
      if (epoch !== sessionEpoch) return snapshot();
          if (signal?.aborted) throw error;
      if (current.offlineLocalOnlyUntil !== undefined && isFuture(current.offlineLocalOnlyUntil, clock)) {
                notify('restored');
        scheduleRenewal(15_000);
        return snapshot();
      }
            if (options.refreshSession !== undefined && current.refreshToken !== undefined) {
        onlineValidated = false;
        notify('invalidated');
        scheduleRenewal(15_000);
        return snapshot();
      }
      current = undefined;
      notify('invalidated');
      return snapshot();
    }
  };

  const requireOnlineSession = (): AuthenticatedAccountSession => {
    if (current === undefined) {
      throw new AccountSessionError('ACCOUNT_SESSION_UNAUTHENTICATED', 'A verified account session is required.');
    }
    const clock = now();
    if (!isFuture(current.expiresAt, clock)) {
      invalidateCurrent();
      throw new AccountSessionError('ACCOUNT_SESSION_UNAUTHENTICATED', 'The verified account session has expired.');
    }
    if (!onlineValidated) {
      throw new AccountSessionError('ACCOUNT_SESSION_ONLINE_REQUIRED', 'Online account validation is required.');
    }
    if (!isOnlineValidationFresh(current.verifiedAt, clock, options.onlineValidationMaxAgeMs)) {
      onlineValidated = false;
      notify('invalidated');
      throw new AccountSessionError('ACCOUNT_SESSION_ONLINE_REQUIRED', 'Online account validation has expired.');
    }
    return current;
  };

  const subscribe = (listener: (change: AccountSessionChange) => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return {
    restore,
    recordVerifiedSession,
    signOut,
    snapshot,
    requireOnlineSession,
    subscribe,
    onlineExecutionDeadline,
  };
};
