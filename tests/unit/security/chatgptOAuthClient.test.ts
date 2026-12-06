import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import {
  createChatGPTOAuthClient,
  validateChatGPTIdentity,
} from '@process/services/security/providerExecution/chatgptOAuthClient';
import type {
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
} from '@process/services/security/providerExecution/providerOAuthClient';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'RS256', use: 'sig' };
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const jwt = (nonce: string, aud: string | string[], sub = 'user-one', padding = '') => {
  const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const input =
    encode({ alg: 'RS256', kid: 'key-1' }) +
    '.' +
    encode({ iss: 'https://auth.openai.com', aud, nonce, sub, email: 'test@example.test', iat: 1, exp: 999999, padding });
  return input + '.' + sign('RSA-SHA256', Buffer.from(input), keys.privateKey).toString('base64url');
};
const fixture = (
  opts: { callbackClient?: string; wrongNonce?: boolean; noPlan?: boolean; refreshError?: number; omitIdentity?: boolean } = {}
) => {
  let saved: ProviderOAuthTokenSet | undefined;
  let clock = 1000;
  let auth: URL;
  let cb: (v: { code: string; state: string; clientId?: string }) => void;
  const vault = {
    load: vi.fn(async () => saved),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      saved = v;
    }),
    remove: vi.fn(async () => {
      saved = undefined;
    }),
  };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('jwks.json')) return json({ keys: [jwk] });
    if (url.endsWith('/revoke')) return new Response('', { status: 200 });
        const form = new URLSearchParams(String(init?.body));
    if(opts.omitIdentity && form.get('grant_type')==='authorization_code') return json({token_type:'Bearer',scope});
    if (form.get('grant_type') === 'refresh_token' && opts.refreshError)
      return json(
        { error: opts.refreshError === 400 ? 'invalid_grant' : 'temporarily_unavailable' },
        opts.refreshError
      );
    if (form.get('grant_type') === 'refresh_token')
      return json({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        token_type: 'Bearer',
        expires_in: 3600,
        scope,
      });
    return json({
      access_token: 'test-access',
      refresh_token: 'test-refresh',
      id_token: jwt(opts.wrongNonce ? 'wrong' : auth.searchParams.get('nonce')!, form.get('client_id')!),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: opts.noPlan ? 'openid email' : scope,
    });
  });
  const transport: ProviderOAuthTransport = {
    now: () => clock,
    fetch,
    waitForCallback: async ({ onListening, signal }) =>
      new Promise((resolve, reject) => {
        cb = resolve;
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        onListening?.();
      }),
    openExternal: async (url) => {
      auth = new URL(url);
      cb({ code: 'test-code', state: auth.searchParams.get('state')!, clientId: opts.callbackClient ?? 'oaiapp_test' });
    },
  };
  const client = createChatGPTOAuthClient(
    'chatgpt-oauth:one',
    vault,
    transport,
    async () => 'urn:uuid:11111111-1111-4111-8111-111111111111',
    () => 'actor'
  );
  return {
    client,
    vault,
    fetch,
    auth: () => auth,
    advance: () => {
      clock += 3600 * 1000;
    },
    saved: () => saved,
  };
};
describe('Sign in with ChatGPT', () => {
  it('reports a missing identity token from the exchange and never saves an unverified account',async()=>{
    const f=fixture({omitIdentity:true});
    await expect(f.client.beginAuthorization()).rejects.toThrow('CHATGPT_ID_TOKEN_MISSING');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('verifies larger signed identity tokens without relaxing signature, nonce or audience checks',async()=>{
    const fetchKeys=vi.fn(async()=>json({keys:[jwk]})) as unknown as typeof fetch;
    const large=jwt('nonce','oaiapp_test','user-one','x'.repeat(20000));
    expect(large.length).toBeGreaterThan(16384);
    await expect(validateChatGPTIdentity(large,'oaiapp_test','nonce',fetchKeys,1000)).resolves.toMatchObject({subject:'user-one'});
    await expect(validateChatGPTIdentity('invalid','oaiapp_test','nonce',fetchKeys,1000)).rejects.toThrow('CHATGPT_ID_TOKEN_FORMAT_INVALID');
    await expect(validateChatGPTIdentity('x'.repeat(65537),'oaiapp_test','nonce',fetchKeys,1000)).rejects.toThrow('CHATGPT_ID_TOKEN_TOO_LARGE');
  });
  it('accepts a valid OIDC audience array and rejects wrong audience, nonce and signing key', async () => {
    const fetchKeys = vi.fn(async () => json({ keys: [jwk] })) as unknown as typeof fetch;
    await expect(
      validateChatGPTIdentity(jwt('nonce', ['oaiapp_test']), 'oaiapp_test', 'nonce', fetchKeys, 1000)
    ).resolves.toMatchObject({ subject: 'user-one' });
    await expect(
      validateChatGPTIdentity(jwt('nonce', 'another-client'), 'oaiapp_test', 'nonce', fetchKeys, 1000)
    ).rejects.toThrow('CHATGPT_ID_TOKEN_AUDIENCE_INVALID');
    await expect(
      validateChatGPTIdentity(jwt('wrong', 'oaiapp_test'), 'oaiapp_test', 'nonce', fetchKeys, 1000)
    ).rejects.toThrow('CHATGPT_ID_TOKEN_NONCE_INVALID');
    const noKeys = vi.fn(async () => json({}, 503)) as unknown as typeof fetch;
    await expect(
      validateChatGPTIdentity(jwt('nonce', 'oaiapp_test'), 'oaiapp_test', 'nonce', noKeys, 1000)
    ).rejects.toThrow('CHATGPT_ID_TOKEN_KEYS_UNAVAILABLE');
    const wrongKeys = vi.fn(async () => json({ keys: [] })) as unknown as typeof fetch;
    await expect(
      validateChatGPTIdentity(jwt('nonce', 'oaiapp_test'), 'oaiapp_test', 'nonce', wrongKeys, 1000)
    ).rejects.toThrow('CHATGPT_ID_TOKEN_SIGNATURE_INVALID');
  });
  it('registers a new client, validates the signed identity, refreshes and reuses registration after sign-out', async () => {
    const f = fixture();
    await f.client.beginAuthorization();
    expect(f.auth().searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(f.auth().searchParams.get('agent_name_hint')).toBe('Tomny');
    const exchange = new URLSearchParams(String(f.fetch.mock.calls[0][1]?.body));
    expect(exchange.get('client_id')).toBe('oaiapp_test');
    expect(exchange.get('resource')).toBe('https://api.openai.com/v1');
    expect(f.auth().searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url')
    );
    expect(f.saved()?.registration?.subject).toBe('user-one');
    f.advance();
    expect(await f.client.getAccessToken()).toBe('new-access');
    expect(f.saved()?.refreshToken).toBe('new-refresh');
    expect(await f.client.disconnect()).toEqual({ remoteRevoked: true });
    expect(f.saved()?.registration?.clientId).toBe('oaiapp_test');
    expect(f.saved()?.accessToken).toBe('');
    expect(await f.client.status()).toBe('missing');
    await f.client.beginAuthorization();
    expect(f.auth().searchParams.get('client_id')).toBe('oaiapp_test');
    expect(f.auth().searchParams.has('agent_name_hint')).toBe(false);
  });
  it('rejects wrong nonce or an invalid registration before saving', async () => {
    for (const options of [{ wrongNonce: true }, { callbackClient: 'dynamic_agent_client' }]) {
      const f = fixture(options);
      await expect(f.client.beginAuthorization()).rejects.toThrow();
      expect(f.vault.save).not.toHaveBeenCalled();
    }
  });
  it('refreshes expired status and never presents revoked credentials as active', async () => {
    const healthy = fixture();
    await healthy.client.beginAuthorization();
    healthy.advance();
    expect(await healthy.client.status()).toBe('active');
    expect(healthy.saved()?.expiresAt).toBeGreaterThan(3600000);
    const revoked = fixture({ refreshError: 400 });
    await revoked.client.beginAuthorization();
    revoked.advance();
    expect(await revoked.client.status()).toBe('revoked');
    expect(revoked.saved()?.accessToken).toBe('');
    expect(revoked.saved()?.refreshToken).toBeUndefined();
    expect(revoked.saved()?.registration?.clientId).toBe('oaiapp_test');
    const temporary = fixture({ refreshError: 503 });
    await temporary.client.beginAuthorization();
    temporary.advance();
    expect(await temporary.client.status()).toBe('expired');
    expect(temporary.saved()?.refreshToken).toBe('test-refresh');
  });
  it('does not allow inference when plan permission is not granted', async () => {
    const f = fixture({ noPlan: true });
    await f.client.beginAuthorization();
    expect(await f.client.status()).toBe('permission_required');
    await expect(f.client.getAccessToken()).rejects.toThrow('CHATGPT_PLAN_PERMISSION_REQUIRED');
  });
});
