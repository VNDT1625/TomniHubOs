/** A release-owned HTTPS origin baked into Main, never supplied by a renderer. */
declare const __TOMNY_CLOUD_UPDATE_ORIGIN__: string | null;
declare const __TOMNY_CLOUD_SERVICE_ORIGIN__: string | null;

export function resolveCloudUpdateOrigin(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const url = new URL(raw.trim());
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host) ||
      host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.test')) {
    throw new Error('Invalid official Cloud update origin');
  }
  return url.origin;
}
export function packagedCloudUpdateOrigin(): string | null {
  return typeof __TOMNY_CLOUD_UPDATE_ORIGIN__ === 'undefined' ? null : resolveCloudUpdateOrigin(__TOMNY_CLOUD_UPDATE_ORIGIN__);
}
export function packagedCloudServiceOrigin(): string | null {
  return typeof __TOMNY_CLOUD_SERVICE_ORIGIN__ === 'undefined' ? null : resolveCloudUpdateOrigin(__TOMNY_CLOUD_SERVICE_ORIGIN__);
}
export function isCloudDeviceDestination(url: URL): boolean {
  const origin=packagedCloudServiceOrigin();
    if(origin&&url.origin===origin&&!url.username&&!url.password&&!url.hash&&url.pathname==='/v1/workspace/records'){
    const keys=[...url.searchParams.keys()];
    return !keys.length||(keys.length===1&&keys[0]==='kind'&&['note','memory','knowledge','chat','settings','harness','skill'].includes(url.searchParams.get('kind')??''));
  }
  return Boolean(origin&&url.origin===origin&&!url.username&&!url.password&&!url.search&&!url.hash&&(
    url.pathname==='/v1/account'||url.pathname==='/v1/headless/status'||/^\/v1\/headless\/jobs\/[0-9a-f-]{36}$/i.test(url.pathname)||url.pathname==='/v1/cloud-jobs'||/^\/v1\/cloud-jobs\/[0-9a-f-]{36}\/cancel$/i.test(url.pathname)||url.pathname==='/v1/agent-connect/devices'||/^\/v1\/agent-connect\/devices\/[0-9a-f-]{36}(?:\/heartbeat|\/inbox(?:\/[0-9a-f-]{36}\/(?:accept|decline|complete))?)?$/i.test(url.pathname)
  ));
}
export function isCloudFishingDestination(url: URL): boolean {
  const origin=packagedCloudServiceOrigin();
  if(!origin||url.origin!==origin||url.username||url.password||url.hash)return false;
  if(url.pathname==='/v1/fishing/rank'){
    const keys=[...url.searchParams.keys()];
    return keys.length===new Set(keys).size&&keys.every(k=>['type','page','seasonId','species'].includes(k))&&['season','collection','record'].includes(url.searchParams.get('type')??'')&&/^[0-4]$/.test(url.searchParams.get('page')??'');
  }
  return !url.search&&['events','profile','session','claim','collection'].some(route=>url.pathname==='/v1/fishing/'+route);
}
export function isPackagedCloudUpdateFeed(url: URL): boolean {
  const origin = packagedCloudUpdateOrigin();
  return Boolean(origin && url.origin === origin && !url.search && !url.hash && /^\/updates\/(stable|beta|alpha)\/?$/.test(url.pathname));
}
