/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/* oxlint-disable no-await-in-loop -- archive validation and redirect checks are sequential security boundaries. */

import { createHash, createPublicKey, verify } from 'node:crypto';
import path from 'node:path';
import JSZip from 'jszip';

import type { SceneAssetPackEntry } from '@/common/scene3d/catalog';
import { systemEgressAuthority } from '@/process/services/security/systemEgressAuthority';
import { validateGlbSafety } from './glbSafety';
import type { SceneAssetCache } from './sceneAssetCache';

export const MAX_SCENE_PACK_ARCHIVE_BYTES = 64 * 1024 * 1024;
export const MAX_SCENE_PACK_FILES = 128;
const MAX_SCENE_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;
const FILE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/u;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const SAFE_ARCHIVE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\:]+$/u;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type SceneAssetManifestEntry = Readonly<{
  id: string;
  file: string;
  bytes: number;
  sha256: string;
  triangles: number;
}>;

export type SceneAssetManifest = Readonly<{
  schemaVersion: 1;
  pack: string;
  version: string;
  assets: readonly SceneAssetManifestEntry[];
}>;

type ZipEntryWithMeta = JSZip.JSZipObject & {
  _data?: { uncompressedSize?: unknown };
  unixPermissions?: number;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;

const positiveInt = (value: unknown, max: number): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max ? value : undefined;

export const normalizeSceneSha256 = (value: string): string | null => {
  const trimmed = value.trim().toLowerCase();
  const hex = trimmed.startsWith('sha256-') ? trimmed.slice(7) : trimmed;
  return HASH_PATTERN.test(hex) ? hex : null;
};

export const parseSceneAssetManifest = (raw: unknown): SceneAssetManifest | null => {
  const item = record(raw);
  if (!item || item.schemaVersion !== 1) return null;
  const pack = text(item.pack, 64);
  const version = text(item.version, 32);
  if (!pack || !version || !Array.isArray(item.assets) || item.assets.length > 64) return null;
  const assets: SceneAssetManifestEntry[] = [];
  const ids = new Set<string>();
  for (const rawEntry of item.assets) {
    const entry = record(rawEntry);
    const id = text(entry?.id, 64);
    const file = text(entry?.file, 96);
    const bytes = positiveInt(entry?.bytes, MAX_SCENE_ASSET_BYTES);
    const sha256 = text(entry?.sha256, 64);
    const triangles = positiveInt(entry?.triangles, 5_000_000);
    if (
      !id ||
      !ID_PATTERN.test(id) ||
      ids.has(id) ||
      !file ||
      !FILE_PATTERN.test(file) ||
      bytes === undefined ||
      !sha256 ||
      !HASH_PATTERN.test(sha256) ||
      triangles === undefined
    ) {
      return null;
    }
    ids.add(id);
    assets.push({ id, file, bytes, sha256, triangles });
  }
  return { schemaVersion: 1, pack, version, assets };
};

export const sceneAssetPackSignaturePayload = (pack: SceneAssetPackEntry): string => {
  const hash = normalizeSceneSha256(pack.hash) ?? pack.hash;
  return JSON.stringify({
    attribution: pack.attribution,
    bytes: pack.bytes,
    hash,
    id: pack.id,
    keyId: pack.keyId,
    license: pack.license,
    title: pack.title,
    url: pack.url,
    version: pack.version,
  });
};

export const verifyScenePackSignature = (
  pack: SceneAssetPackEntry,
  trustedKeys: Readonly<Record<string, string>>
): void => {
  if (!normalizeSceneSha256(pack.hash)) {
    throw new Error(`Scene pack ${pack.id} has an invalid SHA-256 digest.`);
  }
  const key = trustedKeys[pack.keyId];
  if (!key) {
    throw new Error(`Scene pack signing key is not trusted: ${pack.keyId}`);
  }
  if (!/^[A-Za-z0-9+/]{86}==$/u.test(pack.signature)) {
    throw new Error(`Scene pack ${pack.id} signature is not valid Ed25519 base64.`);
  }
  const signature = Buffer.from(pack.signature, 'base64');
  if (signature.byteLength !== 64) {
    throw new Error(`Scene pack ${pack.id} signature must be 64 bytes.`);
  }
  const ok = verify(null, Buffer.from(sceneAssetPackSignaturePayload(pack)), createPublicKey(key), signature);
  if (!ok) {
    throw new Error(`Scene pack signature verification failed for ${pack.id}.`);
  }
};

const normalizedHostname = (hostname: string): string =>
  hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');

const isBlockedIpv4 = (hostname: string): boolean => {
  const octets = hostname.split('.').map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
};

const isBlockedIpv6 = (hostname: string): boolean => {
  if (!hostname.includes(':')) return false;
  if (hostname === '::' || hostname === '::1' || hostname.startsWith('::ffff:')) return true;
  const first = Number.parseInt(hostname.split(':', 1)[0] ?? '', 16);
  return (
    !Number.isFinite(first) || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00
  );
};

const isPrivateOrLoopback = (hostname: string): boolean => {
  const host = normalizedHostname(hostname);
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    isBlockedIpv4(host) ||
    isBlockedIpv6(host)
  );
};

const validatePackUrl = (rawUrl: string, allowLocalDevelopment: boolean, isRedirect = false): URL => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Scene pack URL is malformed.');
  }
  if (url.username || url.password) {
    throw new Error('Scene pack URL cannot contain credentials.');
  }
  const localDev =
    allowLocalDevelopment &&
    url.protocol === 'http:' &&
    (normalizedHostname(url.hostname) === '127.0.0.1' || normalizedHostname(url.hostname) === 'localhost');
  if (!localDev && url.protocol !== 'https:') {
    throw new Error('Scene pack URL must use HTTPS.');
  }
  if (!localDev && isPrivateOrLoopback(url.hostname)) {
    throw new Error(`Scene pack URL host is blocked by SSRF policy: ${url.hostname}`);
  }
  if (!localDev && !isRedirect) {
    const egress = systemEgressAuthority.authorize({
      egressClass: 'signed-store-artifact',
      destination: url.toString(),
      verifiedStoreArtifactUrl: url.toString(),
    });
    if (egress.decision !== 'allow') {
      throw new Error(`Scene pack URL rejected by system egress policy (${egress.code}).`);
    }
  }
  return url;
};

const readBoundedBody = async (response: Response,maxBytes:number,signal:AbortSignal):Promise<Buffer>=>{
 signal.throwIfAborted();
 const declared=Number(response.headers.get('content-length')??'0');
 if(Number.isFinite(declared)&&declared>maxBytes){await response.body?.cancel().catch(()=>{});throw new Error('Scene pack exceeds maximum allowed size.');}
 if(!response.body){const data=await response.arrayBuffer();signal.throwIfAborted();if(data.byteLength>maxBytes)throw new Error('Scene pack exceeds maximum allowed size.');return Buffer.from(data);}
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 try{
  for(;;){const {done,value}=await reader.read();signal.throwIfAborted();if(done)break;if(value){total+=value.byteLength;if(total>maxBytes)throw new Error('Scene pack exceeds maximum allowed size.');chunks.push(value);}}
  return Buffer.concat(chunks,total);
 }finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});}
};
export const fetchBoundedScenePackArchive=async(rawUrl:string,options:Readonly<{allowLocalDevelopment?:boolean;fetchImpl?:typeof fetch;maxBytes?:number;signal?:AbortSignal}>={}):Promise<Buffer>=>{
 const allowLocal=options.allowLocalDevelopment===true,fetchFn=options.fetchImpl??fetch,maxBytes=options.maxBytes??MAX_SCENE_PACK_ARCHIVE_BYTES;
 let currentUrl=validatePackUrl(rawUrl,allowLocal,false);
 for(let hop=0;hop<=MAX_REDIRECTS;hop++){
  options.signal?.throwIfAborted();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),DOWNLOAD_TIMEOUT_MS);
  const abort=()=>controller.abort();options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted)abort();
  try{
   const response=await fetchFn(currentUrl.toString(),{method:'GET',redirect:'manual',signal:controller.signal});
   controller.signal.throwIfAborted();
   if(REDIRECT_STATUSES.has(response.status)){
    await response.body?.cancel().catch(()=>{});const location=response.headers.get('location');
    if(!location||hop===MAX_REDIRECTS)throw new Error('Scene pack download exceeded redirect limit.');
    currentUrl=validatePackUrl(new URL(location,currentUrl).toString(),allowLocal,true);continue;
   }
   if(!response.ok){await response.body?.cancel().catch(()=>{});throw new Error('Scene pack download failed with HTTP '+response.status+'.');}
   return await readBoundedBody(response,maxBytes,controller.signal);
  }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}
 }
 throw new Error('Scene pack download failed.');
};
export const downloadAndInstallScenePack = async (
  options: Readonly<{
    packEntry: SceneAssetPackEntry;
    trustedKeys: Readonly<Record<string, string>>;
    cache: SceneAssetCache;
    allowLocalDevelopment?: boolean;
    fetchImpl?: typeof fetch;
    pinned?: boolean;
    signal?:AbortSignal;
  }>
): Promise<{ installedAssets: string[]; manifest: SceneAssetManifest }> => {
  const { packEntry, trustedKeys, cache } = options;
  options.signal?.throwIfAborted();
  verifyScenePackSignature(packEntry, trustedKeys);

  const expectedPackHash = normalizeSceneSha256(packEntry.hash);
  if (!expectedPackHash) throw new Error(`Invalid pack hash for ${packEntry.id}.`);
  if (packEntry.bytes <= 0 || packEntry.bytes > MAX_SCENE_PACK_ARCHIVE_BYTES) {
    throw new Error(`Pack size ${packEntry.bytes} is outside allowed bounds.`);
  }

  const archiveBytes = await fetchBoundedScenePackArchive(packEntry.url, {
    allowLocalDevelopment: options.allowLocalDevelopment,
    fetchImpl: options.fetchImpl,
    maxBytes: MAX_SCENE_PACK_ARCHIVE_BYTES,
    signal:options.signal,
  });

  if (archiveBytes.byteLength !== packEntry.bytes) {
    throw new Error(
      `Scene pack byte count mismatch for ${packEntry.id}: expected ${packEntry.bytes}, got ${archiveBytes.byteLength}.`
    );
  }
  const actualArchiveHash = createHash('sha256').update(archiveBytes).digest('hex');
  if (actualArchiveHash !== expectedPackHash) {
    throw new Error(`Scene pack SHA-256 mismatch for ${packEntry.id}.`);
  }

  options.signal?.throwIfAborted();
  const zip = await JSZip.loadAsync(archiveBytes);
  options.signal?.throwIfAborted();
  const allEntries = Object.values(zip.files);
  if (allEntries.length > MAX_SCENE_PACK_FILES) {
    throw new Error(`Scene pack archive exceeds ${MAX_SCENE_PACK_FILES} entries.`);
  }

  let totalUncompressed = 0;
  for (const entry of allEntries) {
    const normalized = entry.name.replaceAll('\\', '/');
    if (!SAFE_ARCHIVE_PATH.test(normalized) || path.posix.isAbsolute(normalized)) {
      throw new Error(`Unsafe archive path in scene pack: ${entry.name}`);
    }
    const meta = entry as ZipEntryWithMeta;
    const isSymlink = typeof meta.unixPermissions === 'number' && (meta.unixPermissions & 0o170000) === 0o120000;
    if (isSymlink) {
      throw new Error(`Symbolic links are forbidden in scene packs: ${entry.name}`);
    }
    const declaredSize = meta._data?.uncompressedSize;
    if (typeof declaredSize === 'number' && Number.isFinite(declaredSize)) {
      totalUncompressed += declaredSize;
      if (totalUncompressed > MAX_SCENE_PACK_ARCHIVE_BYTES) {
        throw new Error('Scene pack uncompressed size exceeds limit.');
      }
    }
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error(`Scene pack ${packEntry.id} is missing manifest.json.`);
  }
  const manifestRaw = await manifestFile.async('string');
  const manifest = parseSceneAssetManifest(JSON.parse(manifestRaw) as unknown);
  if (!manifest || manifest.pack !== packEntry.id || manifest.version !== packEntry.version) {
    throw new Error(`Scene pack manifest mismatch for ${packEntry.id}@${packEntry.version}.`);
  }

  const installedAssets: string[] = [];
  for (const asset of manifest.assets) {
    options.signal?.throwIfAborted();
    const assetEntry = zip.file(asset.file);
    if (!assetEntry || assetEntry.dir) {
      throw new Error(`Missing asset file ${asset.file} in scene pack ${packEntry.id}.`);
    }
    const bytes = await assetEntry.async('nodebuffer');
    options.signal?.throwIfAborted();
    if (bytes.byteLength !== asset.bytes) {
      throw new Error(`Asset byte count mismatch for ${asset.id}.`);
    }
    const assetDigest = createHash('sha256').update(bytes).digest('hex');
    if (assetDigest !== asset.sha256) {
      throw new Error(`Asset SHA-256 mismatch for ${asset.id}.`);
    }
    const safety = validateGlbSafety(bytes);
    if (!safety.ok) {
      const reason = 'reason' in safety ? safety.reason : 'unknown';
      throw new Error(`Unsafe GLB in pack ${packEntry.id} (${asset.id}): ${reason}`);
    }
    await cache.put({
      pack: manifest.pack,
      version: manifest.version,
      assetId: asset.id,
      lodLevel: 0,
      bytes,
      sha256: asset.sha256,
      triangles: asset.triangles,
      pinned: options.pinned,
      signal:options.signal,
    });
    installedAssets.push(asset.id);
  }

  console.info('[SceneAsset] pack_installed', {
    pack: manifest.pack,
    version: manifest.version,
    hash: actualArchiveHash,
    assets: installedAssets.length,
    timestamp: new Date().toISOString(),
  });

  return { installedAssets, manifest };
};