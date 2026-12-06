/** Build-time account settings are public client credentials, never server secrets. */
export type PublicSupabaseBuildConfig = Readonly<{ url: string; anonKey: string }>;
type Environment = Readonly<Record<string, string | undefined>>;

export function resolvePublicSupabaseBuildConfig(env: Environment): PublicSupabaseBuildConfig | null {
  const url = (env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!url && !key) return null;
  if (!url || !key) throw new Error('Incomplete public Supabase build configuration');
  const origin = new URL(url);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' ||
      origin.search || origin.hash || origin.port) throw new Error('Invalid public Supabase project origin');
  // Refuse secret keys, including legacy service_role JWTs, even if misnamed as ANON_KEY.
  let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
  if (!publicKey && key.split('.').length === 3) {
    try {
      const claims = JSON.parse(Buffer.from(key.split('.')[1]!, 'base64url').toString('utf8'));
      publicKey = claims.role === 'anon';
    } catch { /* invalid key */ }
  }
  if (!publicKey) throw new Error('Supabase build requires a publishable or legacy anon key, not a server secret');
  return { url: origin.origin, anonKey: key };
}
