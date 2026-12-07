import { describe, expect, it, vi } from 'vitest';

import { createAccountSessionService } from '@process/services/security/accountSession/accountSessionService';

import type { AccountSessionVault } from '@process/services/security/accountSession/accountSessionVault';
import type { AuthenticatedAccountSession } from '@process/services/security/accountSession/types';

const session = (expiresAt = '2026-08-20T10:00:00.000Z'): AuthenticatedAccountSession => ({
  schemaVersion: 1,
  accountId: 'account-1',
  subjectId: 'subject-1',
  issuer: 'https://accounts.tomni.example/',
  clientId: 'tomni-desktop',
  accessToken: 'access-token-secret',
  idToken: 'id-token-secret',
  expiresAt,
  verifiedAt: '2026-08-20T09:00:00.000Z',
});

const vault = (): AccountSessionVault => {
  let saved: AuthenticatedAccountSession | undefined;
  return {
    load: async () => saved,
    save: async (value) => {
      saved = value;
    },
    clear: async () => {
      saved = undefined;
    },
  };
};

describe('account session execution state', () => {
  it('renews online validation before the five-minute deadline without requiring another login',async()=>{
    vi.useFakeTimers();
    try{
      vi.setSystemTime(new Date('2026-08-20T09:00:00Z'));
      const validateOnline=vi.fn(async()=>({status:'valid' as const}));
      const service=createAccountSessionService({vault:vault(),autoRevalidate:true,onlineValidationMaxAgeMs:300000,validateOnline});
      await service.recordVerifiedSession(session());
      await vi.advanceTimersByTimeAsync(301000);
      expect(validateOnline).toHaveBeenCalledTimes(1);
      expect(service.requireOnlineSession().accountId).toBe('account-1');
      await service.signOut();
      await vi.advanceTimersByTimeAsync(300000);
      expect(validateOnline).toHaveBeenCalledTimes(1);
      expect(()=>service.requireOnlineSession()).toThrow();
    }finally{vi.useRealTimers();}
  });
  it('does not extend a revoked or unverified session',async()=>{
    vi.useFakeTimers();
    try{
      vi.setSystemTime(new Date('2026-08-20T09:00:00Z'));
      const service=createAccountSessionService({vault:vault(),autoRevalidate:true,onlineValidationMaxAgeMs:300000,validateOnline:async()=>({status:'revoked'})});
      await service.recordVerifiedSession(session());
      await vi.advanceTimersByTimeAsync(270000);
      expect(()=>service.requireOnlineSession()).toThrow();
      expect(service.snapshot().phase).toBe('unauthenticated');
    }finally{vi.useRealTimers();}
  });
  it('notifies when a restored session becomes online-valid and when it signs out', async () => {
    const persistedVault = vault();
    await persistedVault.save(session());
    const service = createAccountSessionService({
      vault: persistedVault,
      now: () => new Date('2026-08-20T09:00:00.000Z'),
      validateOnline: async () => ({ status: 'valid' }),
    });
    const reasons: string[] = [];
    service.subscribe?.((change) => reasons.push(change.reason));

    await service.restore();
    await service.signOut();

    expect(reasons).toEqual(['restored', 'signed_out']);
  });

  it('clears legacy synthetic sessions before online validation', async () => {
    const persistedVault = vault();
    await persistedVault.save({
      ...session(),
      accountId: 'sovereign-local-account-42',
      subjectId: 'sovereign-local-account-42',
      issuer: 'tomny://local-account',
      clientId: 'tomny-desktop-local',
    });
    const validateOnline = vi.fn(async () => ({ status: 'valid' as const }));
    const service = createAccountSessionService({
      vault: persistedVault,
      now: () => new Date('2026-08-20T09:00:00.000Z'),
      validateOnline,
    });

    await expect(service.restore()).resolves.toEqual({ phase: 'unauthenticated' });
    await expect(persistedVault.load()).resolves.toBeUndefined();
    expect(validateOnline).not.toHaveBeenCalled();
  });

  it('emits a secret-free deadline and invalidates it once online validation is stale', async () => {
    let time = new Date('2026-08-20T09:00:00.000Z');
    const service = createAccountSessionService({
      vault: vault(),
      now: () => time,
      onlineValidationMaxAgeMs: 60_000,
      validateOnline: async () => ({ status: 'valid' }),
    });
    const changes: unknown[] = [];
    service.subscribe?.((change) => changes.push(change));

    await service.recordVerifiedSession(session());
    expect(service.onlineExecutionDeadline?.()).toBe('2026-08-20T09:01:00.000Z');
    expect(changes).toEqual([
      expect.objectContaining({
        reason: 'recorded',
        onlineExecutionDeadline: '2026-08-20T09:01:00.000Z',
      }),
    ]);

    time = new Date('2026-08-20T09:01:00.000Z');
    expect(() => service.requireOnlineSession()).toThrow('Online account validation has expired');
    expect(service.onlineExecutionDeadline?.()).toBeUndefined();
    expect(changes).toEqual([
      expect.anything(),
      expect.objectContaining({
        reason: 'invalidated',
        snapshot: expect.objectContaining({ phase: 'authenticated' }),
      }),
        ]);
  });

  it('refreshes the access token before expiry and persists the rotated refresh token', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-08-20T09:00:00Z'));
      const persistedVault = vault();
      const refreshedSession = {
        ...session('2026-08-20T11:00:00.000Z'),
        accessToken: 'access-token-2',
        refreshToken: 'refresh-token-2',
        idToken: 'access-token-2',
      };
      const refreshSession = vi.fn(async () => ({ status: 'refreshed' as const, session: refreshedSession }));
      const service = createAccountSessionService({
        vault: persistedVault,
        autoRevalidate: true,
        onlineValidationMaxAgeMs: 300000,
        validateOnline: async () => ({ status: 'valid' as const }),
        refreshSession,
      });
      await service.recordVerifiedSession({ ...session('2026-08-20T09:10:00.000Z'), refreshToken: 'refresh-token-1' });
      await vi.advanceTimersByTimeAsync(600000);
      expect(refreshSession).toHaveBeenCalled();
      expect(service.requireOnlineSession().accessToken).toBe('access-token-2');
      await expect(persistedVault.load()).resolves.toMatchObject({ refreshToken: 'refresh-token-2' });
      await service.signOut();
    } finally {
      vi.useRealTimers();
    }
  });

    it('does not resurrect a session when logout races a refresh response during restore', async () => {
    const persistedVault = vault();
    await persistedVault.save({ ...session('2026-08-20T08:00:00.000Z'), refreshToken: 'fixture-old' });
    let resolveRefresh!: (value: {status:'refreshed';session:AuthenticatedAccountSession})=>void;
    const refreshSession = vi.fn(()=>new Promise<{status:'refreshed';session:AuthenticatedAccountSession}>(resolve=>{resolveRefresh=resolve;}));
    const service = createAccountSessionService({vault:persistedVault,now:()=>new Date('2026-08-20T09:00:00Z'),validateOnline:async()=>({status:'valid'}),refreshSession});
    const restoring=service.restore();
    await vi.waitFor(()=>expect(refreshSession).toHaveBeenCalledOnce());
    await service.signOut();
    resolveRefresh({status:'refreshed',session:session('2026-08-20T11:00:00Z')});
    await restoring;
    expect(service.snapshot()).toEqual({phase:'unauthenticated'});
    expect(await persistedVault.load()).toBeUndefined();
  });
  it('does not resurrect a session when logout races a pending vault save', async () => {
    const persistedVault = vault();
    const originalSave = persistedVault.save;
    let finishSave!:()=>void;
    const save = vi.spyOn(persistedVault,'save').mockImplementation(async value=>{
      await new Promise<void>(resolve=>{finishSave=resolve;});
      await originalSave(value);
    });
    const service=createAccountSessionService({vault:persistedVault,now:()=>new Date('2026-08-20T09:00:00Z'),validateOnline:async()=>({status:'valid'})});
    const recording=service.recordVerifiedSession(session());
    await vi.waitFor(()=>expect(save).toHaveBeenCalledOnce());
    const logout=service.signOut();
    finishSave();
    await Promise.all([recording,logout]);
    expect(service.snapshot()).toEqual({phase:'unauthenticated'});
    expect(await persistedVault.load()).toBeUndefined();
  });

  it('restores an expired session by refreshing instead of clearing it', async () => {
    const persistedVault = vault();
    await persistedVault.save({ ...session('2026-08-20T08:00:00.000Z'), refreshToken: 'refresh-token-1' });
    const refreshSession = vi.fn(async () => ({
      status: 'refreshed' as const,
      session: {
        ...session('2026-08-20T11:00:00.000Z'),
        accessToken: 'access-token-2',
        refreshToken: 'refresh-token-2',
        idToken: 'access-token-2',
      },
    }));
    const service = createAccountSessionService({
      vault: persistedVault,
      now: () => new Date('2026-08-20T09:00:00.000Z'),
      validateOnline: async () => ({ status: 'valid' as const }),
      refreshSession,
    });
    await expect(service.restore()).resolves.toMatchObject({ phase: 'authenticated', accountId: 'account-1' });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    await expect(persistedVault.load()).resolves.toMatchObject({ refreshToken: 'refresh-token-2' });
  });

  it('clears the persisted session when refresh is revoked', async () => {
    const persistedVault = vault();
    await persistedVault.save({ ...session('2026-08-20T08:00:00.000Z'), refreshToken: 'refresh-token-1' });
    const service = createAccountSessionService({
      vault: persistedVault,
      now: () => new Date('2026-08-20T09:00:00.000Z'),
      validateOnline: async () => ({ status: 'valid' as const }),
      refreshSession: async () => ({ status: 'revoked' as const }),
    });
    await expect(service.restore()).resolves.toEqual({ phase: 'unauthenticated' });
    await expect(persistedVault.load()).resolves.toBeUndefined();
  });

  it('retries after a transient refresh failure and recovers without sign-in', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-08-20T09:00:00Z'));
      let attempts = 0;
      const refreshSession = vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('network down');
        return {
          status: 'refreshed' as const,
          session: {
            ...session('2026-08-20T11:00:00.000Z'),
            accessToken: 'access-token-2',
            refreshToken: 'refresh-token-2',
            idToken: 'access-token-2',
          },
        };
      });
      const service = createAccountSessionService({
        vault: vault(),
        autoRevalidate: true,
        onlineValidationMaxAgeMs: 300000,
        validateOnline: async () => ({ status: 'valid' as const }),
        refreshSession,
      });
      await service.recordVerifiedSession({ ...session('2026-08-20T09:10:00.000Z'), refreshToken: 'refresh-token-1' });
      await vi.advanceTimersByTimeAsync(700000);
      expect(attempts).toBeGreaterThanOrEqual(2);
      expect(service.requireOnlineSession().accessToken).toBe('access-token-2');
      await service.signOut();
    } finally {
      vi.useRealTimers();
    }
  });
});
