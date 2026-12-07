import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';
import { createProviderOAuthClientConfigVault, createProviderOAuthVault } from '@process/services/security/providerExecution/providerOAuthVault';

const tokenSet = (providerId: string): ProviderOAuthTokenSet => ({
  providerId,
  accessToken: 'access-secret',
  refreshToken: 'refresh-secret',
  expiresAt: Date.now() + 60_000,
  scope: 'models.read',
});

const codec = {
  isAvailable: () => true,
  encrypt: (value: string) => Buffer.from(value, 'utf8').toString('base64'),
  decrypt: (value: string) => Buffer.from(value, 'base64').toString('utf8'),
};

describe('provider OAuth vault', () => {
  it('persists tokens encrypted and scopes reads to the active account', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-'));
    try {
      const first = createProviderOAuthVault({
        filePath: path.join(root, 'oauth.json'),
        actorId: () => 'account-a',
        codec,
      });
      await first.save(tokenSet('provider-a'));
      await expect(first.load('provider-a')).resolves.toMatchObject({ accessToken: 'access-secret' });

      const other = createProviderOAuthVault({
        filePath: path.join(root, 'oauth.json'),
        actorId: () => 'account-b',
        codec,
      });
      await expect(other.load('provider-a')).resolves.toBeUndefined();
      const raw = await import('node:fs/promises').then(({ readFile }) =>
        readFile(path.join(root, 'oauth.json'), 'utf8')
      );
      expect(raw).not.toContain('access-secret');
      expect(raw).not.toContain('refresh-secret');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not bind queued credentials to an account that signs in later', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-'));
    try {
      let actorId = 'account-a';
      const vault = createProviderOAuthVault({
        filePath: path.join(root, 'oauth.json'),
        actorId: () => actorId,
        codec,
      });
      const pending = vault.save(tokenSet('provider-a'));
      actorId = 'account-b';
      await expect(pending).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      await expect(vault.load('provider-a')).resolves.toBeUndefined();
      actorId = 'account-a';
      await expect(vault.load('provider-a')).resolves.toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('stores more than 64 independent provider accounts without changing the v1 file format', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-'));
    try {
      const filePath = path.join(root, 'oauth.json');
      const vault = createProviderOAuthVault({ filePath, actorId: () => 'actor', codec });
      await Promise.all(Array.from({ length: 100 }, (_, i) => vault.save(tokenSet('provider-' + i))));
      const reopened = createProviderOAuthVault({ filePath, actorId: () => 'actor', codec });
      await expect(reopened.load('provider-0')).resolves.toMatchObject({ providerId: 'provider-0' });
      await expect(reopened.load('provider-99')).resolves.toMatchObject({ providerId: 'provider-99' });
      await reopened.remove('provider-99');
      await expect(reopened.load('provider-99')).resolves.toBeUndefined();
      await expect(reopened.load('provider-0')).resolves.toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('serializes concurrent saves and removes only the active account record', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-'));
    try {
      const filePath = path.join(root, 'oauth.json');
      const vault = createProviderOAuthVault({ filePath, actorId: () => 'account-a', codec });
      await Promise.all([vault.save(tokenSet('provider-a')), vault.save(tokenSet('provider-b'))]);
      await expect(vault.load('provider-a')).resolves.toBeDefined();
      await expect(vault.load('provider-b')).resolves.toBeDefined();
      await vault.remove('provider-a');
      await expect(vault.load('provider-a')).resolves.toBeUndefined();
      await expect(vault.load('provider-b')).resolves.toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('provider OAuth client configuration vault', () => {
  it('encrypts user client IDs and secrets, scopes them to the active account, and supports edit/remove', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-client-'));
    const filePath = path.join(root, 'clients.json');
    try {
      let actorId = 'account-a';
      const vault = createProviderOAuthClientConfigVault({ filePath, actorId: () => actorId, codec });
      await vault.save({ kind: 'xai', clientId: 'xai-user-client-123456' });
      await vault.save({
        kind: 'gemini-api',
        clientId: 'google-user-client-123456',
        clientSecret: 'google-client-secret',
        quotaProject: 'tomny-project-123',
      });
      const raw = await import('node:fs/promises').then(({ readFile }) => readFile(filePath, 'utf8'));
      expect(raw).not.toContain('xai-user-client-123456');
      expect(raw).not.toContain('google-user-client-123456');
      expect(raw).not.toContain('google-client-secret');
      await expect(vault.list()).resolves.toEqual([
        { kind: 'xai', clientId: 'xai-user-client-123456' },
        {
          kind: 'gemini-api',
          clientId: 'google-user-client-123456',
          clientSecret: 'google-client-secret',
          quotaProject: 'tomny-project-123',
        },
      ]);

      await vault.save({ kind: 'xai', clientId: 'xai-replaced-client-654321' });
      await expect(vault.list()).resolves.toContainEqual({ kind: 'xai', clientId: 'xai-replaced-client-654321' });
      await expect(vault.list()).resolves.not.toContainEqual({ kind: 'xai', clientId: 'xai-user-client-123456' });

      actorId = 'account-b';
      await expect(vault.list()).resolves.toEqual([]);
      actorId = 'account-a';
      await vault.remove('xai');
      await expect(vault.list()).resolves.not.toContainEqual({ kind: 'xai', clientId: 'xai-replaced-client-654321' });
      await expect(vault.list()).resolves.toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to write client IDs when OS-protected storage is unavailable', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-provider-oauth-client-'));
    try {
      const vault = createProviderOAuthClientConfigVault({
        filePath: path.join(root, 'clients.json'),
        actorId: () => 'account-a',
        codec: { ...codec, isAvailable: () => false },
      });
      await expect(vault.save({ kind: 'xai', clientId: 'client-id' })).rejects.toThrow(
        'Secure credential storage is unavailable.'
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
