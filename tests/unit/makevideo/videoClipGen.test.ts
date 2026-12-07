/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 *
 * MakeVideo image-to-video tests: frame bytes only cross to a Main-owned authority.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateVideoClip } from '@/process/makevideo/videoClipGen';
import type {
  VideoClipEgressAuthority,
  VideoClipEgressRequest,
  VideoClipEgressResult,
} from '@/process/makevideo/videoClipGen';
import type { VideoClipConfig } from '@/process/makevideo/makeVideoTypes';

let frameDir: string;
let framePath: string;

beforeAll(async () => {
  frameDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mkv-clip-'));
  framePath = path.join(frameDir, 'frame.png');
  await fs.promises.writeFile(framePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
});

afterAll(async () => {
  await fs.promises.rm(frameDir, { recursive: true, force: true });
});

const CONFIG: VideoClipConfig = { duration: 5 };

const outFs = () => {
  const writes: Array<{ path: string; bytes: number }> = [];
  return {
    writes,
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async (filePath: string, data: Buffer) => {
      writes.push({ path: filePath, bytes: data.byteLength });
    }),
  };
};

const createAuthority = (result: VideoClipEgressResult = {
  videoBytes: new Uint8Array([9, 9, 9]),
  contentType: 'video/mp4',
}) => {
  const generateVideoClip = vi.fn(async (_request: VideoClipEgressRequest) => result);
  return {
    authority: { generateVideoClip } satisfies VideoClipEgressAuthority,
    generateVideoClip,
  };
};

describe('generateVideoClip — Main-only broker egress', () => {
  it('fails closed before source reads, authority invocation, or artifact writes when no authority exists', async () => {
    const fsOut = outFs();

    await expect(
      generateVideoClip('/does-not-exist.png', null, 'pan left', CONFIG, 'p1', 's1', {
        fs: fsOut,
        clipsDir: '/clips',
      }),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_EGRESS_AUTHORITY_REQUIRED');

    expect(fsOut.mkdir).not.toHaveBeenCalled();
    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });

  it('passes only bounded frame bytes and non-secret preferences to Main, then persists its MP4 bytes', async () => {
    const fsOut = outFs();
    const videoBytes = new Uint8Array([1, 2, 3]);
    const { authority, generateVideoClip: authorityGenerate } = createAuthority({
      videoBytes,
      contentType: 'video/mp4',
    });

    const outputPath = await generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's1', {
      fs: fsOut,
      clipsDir: '/clips',
      egressAuthority: authority,
      timeoutMs: 10_000,
      maxOutputBytes: 32,
    });

    expect(outputPath).toMatch(/clip-p1-s1\.mp4$/);
    expect(fsOut.writes).toEqual([{ path: outputPath, bytes: 3 }]);
    expect(authorityGenerate).toHaveBeenCalledOnce();

    const request = authorityGenerate.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      imageMimeType: 'image/png',
      prompt: 'pan left',
      duration: 5,
      timeoutMs: 10_000,
      maxOutputBytes: 32,
    });
        expect(request?.imageBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(request!.imageBytes)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(JSON.stringify(request)).not.toContain('api_key');
    expect(request).not.toHaveProperty('modelId');
    expect(request).not.toHaveProperty('providerUrl');
  });

  it('sends an optional end frame as bytes with its own validated media type', async () => {
    const endFrame = path.join(frameDir, 'end.webp');
    await fs.promises.writeFile(endFrame, Buffer.from([0x52, 0x49, 0x46, 0x46]));
    const { authority, generateVideoClip: authorityGenerate } = createAuthority();

    await generateVideoClip(framePath, endFrame, 'zoom out', CONFIG, 'p2', 's2', {
      fs: outFs(),
      clipsDir: '/clips',
      egressAuthority: authority,
    });

    expect(authorityGenerate.mock.calls[0]?.[0]).toMatchObject({
      imageMimeType: 'image/png',
      endImageMimeType: 'image/webp',
      prompt: 'zoom out',
    });
        const endBytes = authorityGenerate.mock.calls[0]?.[0].endImageBytes;
    expect(endBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(endBytes!)).toEqual([0x52, 0x49, 0x46, 0x46]);
  });

  it('returns a stable redacted error and leaves no artifact when the authority fails', async () => {
    const fsOut = outFs();
    const authority: VideoClipEgressAuthority = {
      generateVideoClip: vi.fn(async () => {
        throw new Error('provider replied with secret fal-key-must-not-reach-authority');
      }),
    };

    await expect(
      generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's2', {
        fs: fsOut,
        clipsDir: '/clips',
        egressAuthority: authority,
      }),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_EGRESS_FAILED');

    expect(fsOut.mkdir).not.toHaveBeenCalled();
    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });

  it('does not write an oversized authority result', async () => {
    const fsOut = outFs();
    const { authority } = createAuthority({
      videoBytes: new Uint8Array([1, 2, 3]),
      contentType: 'video/mp4',
    });

    await expect(
      generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's3', {
        fs: fsOut,
        clipsDir: '/clips',
        egressAuthority: authority,
        maxOutputBytes: 2,
      }),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_OUTPUT_TOO_LARGE');

    expect(fsOut.mkdir).not.toHaveBeenCalled();
    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });

  it('rejects non-MP4 responses before writing an artifact', async () => {
    const fsOut = outFs();
    const { authority } = createAuthority({
      videoBytes: new Uint8Array([1, 2, 3]),
      contentType: 'text/html',
    });

    await expect(
      generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's4', {
        fs: fsOut,
        clipsDir: '/clips',
        egressAuthority: authority,
      }),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_INVALID_RESPONSE');

    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });

  it('cancels before any authority call or artifact write', async () => {
    const fsOut = outFs();
    const { authority, generateVideoClip: authorityGenerate } = createAuthority();
    const controller = new AbortController();
    controller.abort();

    await expect(
      generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's5', {
        fs: fsOut,
        clipsDir: '/clips',
        egressAuthority: authority,
      }, controller.signal),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_ABORTED');

    expect(authorityGenerate).not.toHaveBeenCalled();
    expect(fsOut.mkdir).not.toHaveBeenCalled();
    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });

  it('aborts an authority that exceeds the bounded deadline and writes no artifact', async () => {
    const fsOut = outFs();
    let authoritySignal: AbortSignal | undefined;
    const authority: VideoClipEgressAuthority = {
      generateVideoClip: vi.fn(
        (request: VideoClipEgressRequest) =>
          new Promise<VideoClipEgressResult>(() => {
            authoritySignal = request.signal;
          }),
      ),
    };

    await expect(
      generateVideoClip(framePath, null, 'pan left', CONFIG, 'p1', 's6', {
        fs: fsOut,
        clipsDir: '/clips',
        egressAuthority: authority,
        timeoutMs: 1,
      }),
    ).rejects.toThrow('MAKEVIDEO_VIDEO_CLIP_TIMED_OUT');

    expect(authoritySignal?.aborted).toBe(true);
    expect(fsOut.mkdir).not.toHaveBeenCalled();
    expect(fsOut.writeFile).not.toHaveBeenCalled();
  });
});
