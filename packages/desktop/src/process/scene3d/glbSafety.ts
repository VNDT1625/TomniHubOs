/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export const MAX_GLB_ASSET_BYTES = 8 * 1024 * 1024;
export const MAX_GLB_TEXTURE_DIMENSION = 2048;
export const MAX_GLB_NODES = 256;
export const MAX_GLB_MESHES = 128;
export const MAX_GLB_PRIMITIVES = 256;
export const MAX_GLB_TEXTURES = 32;
export const MAX_GLB_ANIMATIONS = 16;

const ALLOWED_EXTENSIONS = new Set<string>([
  'KHR_materials_unlit',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_clearcoat',
  'KHR_materials_emissive_strength',
  'KHR_mesh_quantization',
]);

const ALLOWED_IMAGE_MIME_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_ANIMATION_PATHS = new Set<string>(['translation', 'rotation', 'scale', 'weights']);
const UNSAFE_STRING_PATTERN = /(?:https?:\/\/|file:\/\/|data:|javascript:|<script)/iu;

export type GlbSafetyResult =
  | Readonly<{ ok: true; nodes: number; meshes: number; textures: number; animations: number }>
  | Readonly<{ ok: false; reason: string }>;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const hasUnsafeString = (value: unknown, depth = 0): boolean => {
  if (depth > 8) return true;
  if (typeof value === 'string') return UNSAFE_STRING_PATTERN.test(value);
  if (Array.isArray(value)) return value.some((item) => hasUnsafeString(item, depth + 1));
  const obj = asRecord(value);
  if (!obj) return false;
  return Object.values(obj).some((item) => hasUnsafeString(item, depth + 1));
};

const readPngDimensions = (slice: Uint8Array): { width: number; height: number } | null => {
  if (slice.byteLength < 24) return null;
  if (slice[0] !== 0x89 || slice[1] !== 0x50 || slice[2] !== 0x4e || slice[3] !== 0x47) return null;
  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
};

const readJpegDimensions = (slice: Uint8Array): { width: number; height: number } | null => {
  if (slice.byteLength < 4 || slice[0] !== 0xff || slice[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= slice.byteLength) {
    if (slice[offset] !== 0xff) break;
    const marker = slice[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const segmentLength = (slice[offset + 2] << 8) | slice[offset + 3];
    if (segmentLength < 2 || offset + 2 + segmentLength > slice.byteLength) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segmentLength >= 7) {
      const height = (slice[offset + 5] << 8) | slice[offset + 6];
      const width = (slice[offset + 7] << 8) | slice[offset + 8];
      return { width, height };
    }
    offset += 2 + segmentLength;
  }
  return null;
};

const readWebpDimensions = (slice: Uint8Array): { width: number; height: number } | null => {
  if (slice.byteLength < 30) return null;
  const riff = String.fromCharCode(slice[0], slice[1], slice[2], slice[3]);
  const webp = String.fromCharCode(slice[8], slice[9], slice[10], slice[11]);
  if (riff !== 'RIFF' || webp !== 'WEBP') return null;
  const chunk = String.fromCharCode(slice[12], slice[13], slice[14], slice[15]);
  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  if (chunk === 'VP8X' && slice.byteLength >= 30) {
    const width = 1 + (slice[24] | (slice[25] << 8) | (slice[26] << 16));
    const height = 1 + (slice[27] | (slice[28] << 8) | (slice[29] << 16));
    return { width, height };
  }
  if (chunk === 'VP8 ' && slice.byteLength >= 30) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (chunk === 'VP8L' && slice.byteLength >= 25) {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
};

const readImageDimensions = (mimeType: string, slice: Uint8Array): { width: number; height: number } | null => {
  if (mimeType === 'image/png') return readPngDimensions(slice);
  if (mimeType === 'image/jpeg') return readJpegDimensions(slice);
  if (mimeType === 'image/webp') return readWebpDimensions(slice);
  return null;
};

/**
 * Validates a binary glTF (.glb) buffer against host safety limits:
 * valid GLB v2 framing, no external URIs, allowlisted extensions/animations,
 * bounded scene complexity, and texture dimensions <= 2048x2048.
 */
export const validateGlbSafety = (
  raw: Uint8Array,
  options: Readonly<{ maxBytes?: number; maxTextureDimension?: number; maxTexturePixels?:number }> = {}
): GlbSafetyResult => {
  const maxBytes = options.maxBytes ?? MAX_GLB_ASSET_BYTES;
  const maxTextureDim = options.maxTextureDimension ?? MAX_GLB_TEXTURE_DIMENSION;

  if (raw.byteLength < 20 || raw.byteLength > maxBytes) {
    return { ok: false, reason: 'GLB byte size is outside allowed bounds.' };
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== GLB_VERSION) {
    return { ok: false, reason: 'Invalid GLB header magic or version.' };
  }
  if (view.getUint32(8, true) !== raw.byteLength) {
    return { ok: false, reason: 'GLB declared length does not match buffer size.' };
  }

  let offset = 12;
  let jsonChunk: Uint8Array | null = null;
  let binChunk: Uint8Array | null = null;

  while (offset < raw.byteLength) {
    if (offset + 8 > raw.byteLength) return { ok: false, reason: 'Truncated GLB chunk header.' };
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (chunkLength % 4 !== 0 || offset + chunkLength > raw.byteLength) {
      return { ok: false, reason: 'Invalid GLB chunk alignment or length.' };
    }
    const chunkData = raw.subarray(offset, offset + chunkLength);
    offset += chunkLength;
    if (chunkType === CHUNK_JSON && jsonChunk === null && binChunk === null) {
      jsonChunk = chunkData;
    } else if (chunkType === CHUNK_BIN && jsonChunk !== null && binChunk === null) {
      binChunk = chunkData;
    } else {
      return { ok: false, reason: 'Unexpected or duplicate GLB chunk type.' };
    }
  }

  if (!jsonChunk) return { ok: false, reason: 'Missing GLB JSON chunk.' };

  let gltf: Record<string, unknown> | null = null;
  try {
    gltf = asRecord(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonChunk)));
  } catch {
    return { ok: false, reason: 'Malformed GLB JSON chunk.' };
  }
  if (!gltf) return { ok: false, reason: 'GLB JSON root must be an object.' };

  for (const key of ['extensionsUsed', 'extensionsRequired'] as const) {
    const extList = gltf[key];
    if (extList === undefined) continue;
    if (!Array.isArray(extList) || extList.some((ext) => typeof ext !== 'string' || !ALLOWED_EXTENSIONS.has(ext))) {
      return { ok: false, reason: `GLB uses unallowlisted extension in ${key}.` };
    }
  }

  const buffers = Array.isArray(gltf.buffers) ? gltf.buffers : [];
  if (buffers.length > 1) return { ok: false, reason: 'GLB may declare at most one embedded buffer.' };
  for (const entry of buffers) {
    const buf = asRecord(entry);
    if (!buf || buf.uri !== undefined) {
      return { ok: false, reason: 'GLB buffer must not specify an external URI.' };
    }
  }

  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  if (nodes.length > MAX_GLB_NODES) return { ok: false, reason: 'GLB node count exceeds limit.' };

  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  if (meshes.length > MAX_GLB_MESHES) return { ok: false, reason: 'GLB mesh count exceeds limit.' };
  let primitiveCount = 0;
  for (const entry of meshes) {
    const mesh = asRecord(entry);
    const primitives = Array.isArray(mesh?.primitives) ? mesh.primitives : [];
    primitiveCount += primitives.length;
    if (primitiveCount > MAX_GLB_PRIMITIVES) return { ok: false, reason: 'GLB primitive count exceeds limit.' };
  }

  const textures = Array.isArray(gltf.textures) ? gltf.textures : [];
  if (textures.length > MAX_GLB_TEXTURES) return { ok: false, reason: 'GLB texture count exceeds limit.' };

  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  const images = Array.isArray(gltf.images) ? gltf.images : [];
  if (images.length > MAX_GLB_TEXTURES) return { ok: false, reason: 'GLB image count exceeds limit.' };
    let texturePixels=0;
  for (const entry of images) {
    const image = asRecord(entry);
    if (!image || image.uri !== undefined) {
      return { ok: false, reason: 'GLB image must not specify an external or data URI.' };
    }
    if (typeof image.mimeType !== 'string' || !ALLOWED_IMAGE_MIME_TYPES.has(image.mimeType)) {
      return { ok: false, reason: 'GLB image mimeType is not allowlisted.' };
    }
    if (typeof image.bufferView !== 'number' || !Number.isInteger(image.bufferView) || !binChunk) {
      return { ok: false, reason: 'GLB image is missing a valid bufferView.' };
    }
    const bv = asRecord(bufferViews[image.bufferView]);
    const byteOffset = typeof bv?.byteOffset === 'number' ? bv.byteOffset : 0;
    const byteLength = typeof bv?.byteLength === 'number' ? bv.byteLength : -1;
    if (byteOffset < 0 || byteLength <= 0 || byteOffset + byteLength > binChunk.byteLength) {
      return { ok: false, reason: 'GLB image bufferView is out of bounds.' };
    }
    const dimensions = readImageDimensions(image.mimeType, binChunk.subarray(byteOffset, byteOffset + byteLength));
    if (!dimensions || dimensions.width > maxTextureDim || dimensions.height > maxTextureDim) {
            return { ok: false, reason: 'GLB embedded texture dimensions exceed safety limit or are unreadable.' };
    }
    texturePixels+=dimensions.width*dimensions.height;
    if(options.maxTexturePixels!==undefined&&texturePixels>options.maxTexturePixels)return {ok:false,reason:'GLB total texture pixel budget exceeded.'};
  }

  const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
  if (animations.length > MAX_GLB_ANIMATIONS) return { ok: false, reason: 'GLB animation count exceeds limit.' };
  for (const entry of animations) {
    const anim = asRecord(entry);
    const channels = Array.isArray(anim?.channels) ? anim.channels : [];
    for (const rawChannel of channels) {
      const channel = asRecord(rawChannel);
      const target = asRecord(channel?.target);
      if (typeof target?.path !== 'string' || !ALLOWED_ANIMATION_PATHS.has(target.path)) {
        return { ok: false, reason: 'GLB animation targets an unallowlisted property.' };
      }
    }
  }

  if (gltf.extras !== undefined && hasUnsafeString(gltf.extras)) {
    return { ok: false, reason: 'GLB extras contains an unsafe reference.' };
  }

  return {
    ok: true,
    nodes: nodes.length,
    meshes: meshes.length,
    textures: textures.length,
    animations: animations.length,
  };
};
