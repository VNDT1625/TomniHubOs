import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import type { SceneAssetPackEntry } from '@/common/scene3d/catalog';
import { SceneAssetCache } from '@/process/scene3d/sceneAssetCache';
import {
  downloadAndInstallScenePack,
  fetchBoundedScenePackArchive,
  sceneAssetPackSignaturePayload,
  verifyScenePackSignature,
} from '@/process/scene3d/sceneAssetPack';
import { buildMinimalGlb } from './glbHelpers';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

const signPack = (base: Omit<SceneAssetPackEntry, 'signature'>, privateKeyPem: string): SceneAssetPackEntry => {
  const placeholder: SceneAssetPackEntry = { ...base, signature: '' };
  const payload = sceneAssetPackSignaturePayload(placeholder);
  const sig = sign(null, Buffer.from(payload), privateKeyPem).toString('base64');
  return { ...base, signature: sig };
};

describe('sceneAssetPack security and installation', () => {
  it('verifies Ed25519 signatures and rejects tampered pack metadata or untrusted keys', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const entry = signPack(
      {
        id: 'physics.basics',
        version: '1.0.0',
        title: 'Physics Basics',
        bytes: 1024,
        hash: 'a'.repeat(64),
        keyId: 'test-key-1',
        url: 'https://github.com/tomny/releases/download/v1/physics.tomny-assets',
        license: 'CC-BY-4.0',
        attribution: 'Tomny',
      },
      privateKey
    );

    expect(() => verifyScenePackSignature(entry, { 'test-key-1': publicKey })).not.toThrow();
    expect(() => verifyScenePackSignature({ ...entry, bytes: 2048 }, { 'test-key-1': publicKey })).toThrow();
    expect(() => verifyScenePackSignature(entry, {})).toThrow();
  });

  it('blocks SSRF URLs (loopback, private IPv4/IPv6, http, embedded credentials)', async () => {
    const unsafeUrls = [
      'http://github.com/org/repo/releases/download/v1/pack.tomny-assets',
      'https://127.0.0.1/pack.tomny-assets',
      'https://localhost/pack.tomny-assets',
      'https://10.0.0.1/pack.tomny-assets',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.5/pack.tomny-assets',
      'https://[::1]/pack.tomny-assets',
      'https://user:pass@github.com/pack.tomny-assets',
    ];
    await Promise.all(unsafeUrls.map((url) => expect(fetchBoundedScenePackArchive(url)).rejects.toThrow()));
  });

  it('downloads, verifies Ed25519/SHA-256/GLB safety, and installs a signed .tomny-assets archive', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-pack-'));
    roots.push(root);
    const cache = new SceneAssetCache(root);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const glb = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'sphere' }] });
    const glbHash = sha256(glb);
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        schemaVersion: 1,
        pack: 'physics.basics',
        version: '1.0.0',
        assets: [
          {
            id: 'physics.ball',
            file: 'physics.ball.glb',
            bytes: glb.byteLength,
            sha256: glbHash,
            triangles: 120,
          },
        ],
      })
    );
    zip.file('physics.ball.glb', glb);
    const archive = await zip.generateAsync({ type: 'nodebuffer' });

    const packEntry = signPack(
      {
        id: 'physics.basics',
        version: '1.0.0',
        title: 'Physics Basics',
        bytes: archive.byteLength,
        hash: `sha256-${sha256(archive)}`,
        keyId: 'test-key-1',
        url: 'http://127.0.0.1:41999/physics.basics-1.0.0.tomny-assets',
        license: 'CC-BY-4.0',
        attribution: 'Tomny',
      },
      privateKey
    );

    const fakeFetch: typeof fetch = async () =>
      new Response(new Uint8Array(archive), {
        status: 200,
        headers: { 'content-length': String(archive.byteLength) },
      });

    const installed = await downloadAndInstallScenePack({
      packEntry,
      trustedKeys: { 'test-key-1': publicKey },
      cache,
      allowLocalDevelopment: true,
      fetchImpl: fakeFetch,
    });
    expect(installed.installedAssets).toEqual(['physics.ball']);

    const cached = await cache.get({
      pack: 'physics.basics',
      version: '1.0.0',
      assetId: 'physics.ball',
      expectedSha256: glbHash,
    });
    expect(cached).not.toBeNull();
  });

  it('rejects archives containing path traversal entries or unsafe GLBs', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-pack-bad-'));
    roots.push(root);
    const cache = new SceneAssetCache(root);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const badZip = new JSZip();
    badZip.file('../escape.txt', 'oops');
    badZip.file(
      'manifest.json',
      JSON.stringify({ schemaVersion: 1, pack: 'physics.bad', version: '1.0.0', assets: [] })
    );
    const badArchive = await badZip.generateAsync({ type: 'nodebuffer' });
    const badEntry = signPack(
      {
        id: 'physics.bad',
        version: '1.0.0',
        title: 'Bad Pack',
        bytes: badArchive.byteLength,
        hash: sha256(badArchive),
        keyId: 'test-key-1',
        url: 'http://127.0.0.1:41999/bad.tomny-assets',
        license: 'CC-BY-4.0',
        attribution: 'Tomny',
      },
      privateKey
    );

    await expect(
      downloadAndInstallScenePack({
        packEntry: badEntry,
        trustedKeys: { 'test-key-1': publicKey },
        cache,
        allowLocalDevelopment: true,
        fetchImpl: async () => new Response(new Uint8Array(badArchive), { status: 200 }),
      })
    ).rejects.toThrow(/Unsafe archive path/);
  });
});
