import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolvePublicSupabaseBuildConfig } from '@/common/config/publicSupabaseBuildConfig';
import { readSupabaseAccountConfigurationFromEnvironment } from '@process/services/security/accountSession/oidcConfiguration';

const url = 'https://example.supabase.co';
const jwt = (role: string) => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({role})).toString('base64url') + '.test-signature';
afterEach(() => vi.unstubAllGlobals());
describe('public Supabase deployment configuration', () => {
  it('matches the renderer precedence and accepts only public keys', () => {
    expect(resolvePublicSupabaseBuildConfig({
      VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: jwt('anon'),
      NEXT_PUBLIC_SUPABASE_URL: 'https://other.example.com', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    })).toEqual({url, anonKey: jwt('anon')});
    expect(resolvePublicSupabaseBuildConfig({
      NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    })).toEqual({url, anonKey: 'sb_publishable_test'});
  });
  it('rejects server secrets, incomplete settings and unsafe origins', () => {
    for(const key of [jwt('service_role'), 'sb_secret_example', 'invalid']){
      expect(() => resolvePublicSupabaseBuildConfig({VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:key})).toThrow();
    }
    expect(() => resolvePublicSupabaseBuildConfig({VITE_SUPABASE_URL:url})).toThrow();
    expect(() => resolvePublicSupabaseBuildConfig({VITE_SUPABASE_URL:'http://example.com',VITE_SUPABASE_ANON_KEY:jwt('anon')})).toThrow();
    expect(resolvePublicSupabaseBuildConfig({})).toBeNull();
  });
  it('uses bundled deployment settings in Main even when the system has no Supabase env', () => {
    vi.stubGlobal('__TOMNY_PUBLIC_SUPABASE__', {url, anonKey: 'sb_publishable_test'});
    expect(readSupabaseAccountConfigurationFromEnvironment()).toMatchObject({origin:url+'/',anonKey:'sb_publishable_test'});
    expect(readSupabaseAccountConfigurationFromEnvironment({})).toBeUndefined();
  });
  it('supports explicitly injected configuration for tests and existing deployments', () => {
    expect(readSupabaseAccountConfigurationFromEnvironment({
      NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'
    })).toMatchObject({origin:url+'/',anonKey:'sb_publishable_test'});
  });
});
