import { describe, expect, it } from 'vitest';
import {
  MAX_GLB_ANIMATIONS,
  MAX_GLB_MESHES,
  MAX_GLB_NODES,
  MAX_GLB_TEXTURE_DIMENSION,
  validateGlbSafety,
} from '@/process/scene3d/glbSafety';
import { buildFakeJpeg, buildFakePng, buildMinimalGlb } from './glbHelpers';

describe('validateGlbSafety', () => {
  it('accepts a clean minimal GLB v2 with allowlisted extensions and animations', () => {
    const png = buildFakePng(512, 512);
    const glb = buildMinimalGlb(
      {
        asset: { version: '2.0' },
        extensionsUsed: ['KHR_materials_unlit', 'KHR_materials_clearcoat'],
        nodes: [{ name: 'ball' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        buffers: [{ byteLength: png.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.byteLength }],
        images: [{ mimeType: 'image/png', bufferView: 0 }],
        textures: [{ source: 0 }],
        animations: [{ channels: [{ target: { node: 0, path: 'translation' } }] }],
      },
      png
    );
    expect(validateGlbSafety(glb)).toEqual({
      ok: true,
      nodes: 1,
      meshes: 1,
      textures: 1,
      animations: 1,
    });
  });

  it('rejects non-GLB headers, bad versions, and length mismatches', () => {
    expect(validateGlbSafety(Buffer.from('safe-scene-asset')).ok).toBe(false);

    const valid = buildMinimalGlb();
    const badVersion = Buffer.from(valid);
    badVersion.writeUInt32LE(1, 4);
    expect(validateGlbSafety(badVersion)).toEqual({ ok: false, reason: 'Invalid GLB header magic or version.' });

    const badLength = Buffer.from(valid);
    badLength.writeUInt32LE(valid.byteLength + 4, 8);
    expect(validateGlbSafety(badLength)).toEqual({
      ok: false,
      reason: 'GLB declared length does not match buffer size.',
    });
  });

  it('rejects external buffer/image URIs, unallowlisted extensions, and unsafe extras', () => {
    const extBuf = buildMinimalGlb({
      asset: { version: '2.0' },
      buffers: [{ uri: 'https://evil.example/mesh.bin', byteLength: 16 }],
    });
    expect(validateGlbSafety(extBuf).ok).toBe(false);

    const extImg = buildMinimalGlb({
      asset: { version: '2.0' },
      images: [{ uri: 'data:image/png;base64,AAAA' }],
    });
    expect(validateGlbSafety(extImg).ok).toBe(false);

    const badExt = buildMinimalGlb({
      asset: { version: '2.0' },
      extensionsRequired: ['EXT_arbitrary_script'],
    });
    expect(validateGlbSafety(badExt).ok).toBe(false);

    const badExtras = buildMinimalGlb({
      asset: { version: '2.0' },
      extras: { note: '<script>alert(1)</script>' },
    });
    expect(validateGlbSafety(badExtras).ok).toBe(false);
  });

  it('rejects oversized PNG/JPEG textures and enforces node/mesh/animation bounds', () => {
    const bigPng = buildFakePng(MAX_GLB_TEXTURE_DIMENSION + 1, 256);
    const glbBigPng = buildMinimalGlb(
      {
        asset: { version: '2.0' },
        buffers: [{ byteLength: bigPng.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bigPng.byteLength }],
        images: [{ mimeType: 'image/png', bufferView: 0 }],
      },
      bigPng
    );
    expect(validateGlbSafety(glbBigPng).ok).toBe(false);

    const bigJpg = buildFakeJpeg(128, MAX_GLB_TEXTURE_DIMENSION + 10);
    const glbBigJpg = buildMinimalGlb(
      {
        asset: { version: '2.0' },
        buffers: [{ byteLength: bigJpg.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bigJpg.byteLength }],
        images: [{ mimeType: 'image/jpeg', bufferView: 0 }],
      },
      bigJpg
    );
    expect(validateGlbSafety(glbBigJpg).ok).toBe(false);

    const tooManyNodes = buildMinimalGlb({
      asset: { version: '2.0' },
      nodes: Array.from({ length: MAX_GLB_NODES + 1 }, () => ({})),
    });
    expect(validateGlbSafety(tooManyNodes).ok).toBe(false);

    const tooManyMeshes = buildMinimalGlb({
      asset: { version: '2.0' },
      meshes: Array.from({ length: MAX_GLB_MESHES + 1 }, () => ({ primitives: [] })),
    });
    expect(validateGlbSafety(tooManyMeshes).ok).toBe(false);

    const tooManyAnims = buildMinimalGlb({
      asset: { version: '2.0' },
      animations: Array.from({ length: MAX_GLB_ANIMATIONS + 1 }, () => ({ channels: [] })),
    });
    expect(validateGlbSafety(tooManyAnims).ok).toBe(false);

    const badAnimPath = buildMinimalGlb({
      asset: { version: '2.0' },
      animations: [{ channels: [{ target: { node: 0, path: 'pointer/url' } }] }],
    });
    expect(validateGlbSafety(badAnimPath).ok).toBe(false);
  });
});
