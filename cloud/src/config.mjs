export function httpsOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Expected HTTPS origin');
  return url.origin;
}
export function publicSupabaseKey(value) {
  if (typeof value !== 'string' || !value) throw new Error('Public Supabase key required');
  if (value.startsWith('sb_publishable_')) return value;
  try {
    const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8'));
    if (claims.role === 'anon' && value.split('.').length === 3) return value;
  } catch {}
  throw new Error('Only Supabase anon or publishable keys are accepted');
}
export function config(env = process.env) {
  return {
    supabase: httpsOrigin(env.TOMNY_SUPABASE_URL),
        anonKey: publicSupabaseKey(env.TOMNY_SUPABASE_ANON_KEY),
    database: env.TOMNY_HUB_DATABASE_URL,
    port: Number(env.PORT || 8080),
        store: env.TOMNY_STORE_ORIGIN ? httpsOrigin(env.TOMNY_STORE_ORIGIN) : null,
    checkoutOrigins: (env.TOMNY_STORE_CHECKOUT_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean).map(httpsOrigin),
        distribution: env.TOMNY_DISTRIBUTION_ORIGIN ? httpsOrigin(env.TOMNY_DISTRIBUTION_ORIGIN) : null,
    publicOrigin: env.TOMNY_CLOUD_ORIGIN ? httpsOrigin(env.TOMNY_CLOUD_ORIGIN) : null,
    releaseManifest: env.TOMNY_RELEASE_MANIFEST,
    releaseSignature: env.TOMNY_RELEASE_SIGNATURE,
    releasePublicKey: env.TOMNY_RELEASE_PUBLIC_KEY,
    releaseOrigins: (env.TOMNY_RELEASE_ORIGINS || '').split(',').map(x=>x.trim()).filter(Boolean).map(httpsOrigin),
  };
}
export function deviceName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) throw new Error('Invalid device name');
  return value.trim();
}
export function deviceStatus(row, now = Date.now()) {
  if (row.revoked_at) return 'revoked';
  return row.last_seen_at && now - new Date(row.last_seen_at).getTime() < 120000 ? 'online' : 'offline';
}
export function publicDevice(row) {
  return { id: row.id, name: row.name, platform: row.platform, status: deviceStatus(row), lastSeenAt: row.last_seen_at, endpoint: null };
}
