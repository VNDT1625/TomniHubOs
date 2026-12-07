/** Existing LAN host/port pairs still work; Internet routes must use TLS. */
export function remoteOrigin(host: string, port: string): string {
  const explicit = /^https?:\/\//i.test(host);
  const u = new URL(explicit ? host : 'http://' + host);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Invalid remote origin');
  if (port) u.port = port;
  if (u.protocol === 'http:' && !isLocalHost(u.hostname)) throw new Error('HTTPS required for remote access');
  return u.origin;
}
function isLocalHost(host: string): boolean {
  if (host === 'localhost' || host === '[::1]') return true;
  const p = host.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return false;
  return p[0] === 127 || p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31);
}
export function remoteSocket(host: string, port: string): string {
  return remoteOrigin(host, port).replace(/^http/, 'ws');
}
export function parseRemoteQr(data: string) {
  try {
    const u = new URL(data);
    if (u.pathname !== '/qr-login' || u.username || u.password || u.hash) return null;
    const qrToken = u.searchParams.get('token');
    if (!qrToken) return null;
    const port = u.port || (u.protocol === 'https:' ? '443' : '25808');
    const host = u.protocol === 'https:' ? 'https://' + u.hostname : u.hostname;
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return { host, port, qrToken, origin: remoteOrigin(host, port) };
  } catch { return null; }
}
