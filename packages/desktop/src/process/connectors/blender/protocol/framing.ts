/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Length-prefixed framing (design 3.4): a 4 byte big-endian length, then that many bytes of UTF-8 JSON. The previous
 * add-on read until EOF; this one never does. The decoder refuses an oversized frame from the length alone, before any
 * of its body is buffered, so a hostile peer cannot make the bridge allocate more than one limit.
 */

import { FRAME_HEADER_BYTES } from './constants';
import { makeBridgeError, type BridgeError } from './errors';

/** Thrown only by {@link encodeFrame}; the decoder reports failures as values. */
export class FrameError extends Error {
  readonly code: 'FRAME_TOO_LARGE' | 'BAD_REQUEST';
  constructor(code: 'FRAME_TOO_LARGE' | 'BAD_REQUEST', message: string) {
    super(message);
    this.name = 'FrameError';
    this.code = code;
  }
}

/** Serialises one JSON value into a frame no larger than `maxBodyBytes`. */
export const encodeFrame = (value: unknown, maxBodyBytes: number): Buffer => {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new FrameError('BAD_REQUEST', 'value is not JSON');
  }
  if (typeof json !== 'string') throw new FrameError('BAD_REQUEST', 'value is not JSON');
  const body = Buffer.from(json, 'utf8');
  if (body.length > maxBodyBytes) throw new FrameError('FRAME_TOO_LARGE', 'frame exceeds the limit');
  const header = Buffer.allocUnsafe(FRAME_HEADER_BYTES);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
};

export type FrameDecodeResult = { ok: true; value: unknown } | { ok: false; error: BridgeError };

// `ignoreBOM: true` keeps a byte order mark in the text so `JSON.parse` rejects it, as Python's `json.loads` does.
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Incremental decoder for one connection. After the first failure it is finished: the caller must report the error
 * and close the socket, and further input is ignored.
 */
export class FrameDecoder {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private limit: number;
  private dead = false;

  constructor(maxBodyBytes: number) {
    this.limit = maxBodyBytes;
  }

  /** The limit changes once, when the handshake ends and the larger post-authentication limit applies. */
  setMaxBodyBytes(maxBodyBytes: number): void {
    this.limit = maxBodyBytes;
  }

  get failed(): boolean {
    return this.dead;
  }

  get bufferedBytes(): number {
    return this.buffered;
  }

  /** Adds received bytes and returns every frame they completed, in order, ending with at most one failure. */
  push(chunk: Uint8Array): FrameDecodeResult[] {
    const results: FrameDecodeResult[] = [];
    if (this.dead || chunk.length === 0) return results;
    this.chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    this.buffered += chunk.byteLength;
    while (!this.dead && this.buffered >= FRAME_HEADER_BYTES) {
      const length = this.peekLength();
      if (length === 0) {
        results.push(this.fail('BAD_REQUEST', 'empty frame'));
        break;
      }
      if (length > this.limit) {
        results.push(this.fail('FRAME_TOO_LARGE', 'frame exceeds the limit'));
        break;
      }
      if (this.buffered < FRAME_HEADER_BYTES + length) break;
      const body = this.take(FRAME_HEADER_BYTES + length).subarray(FRAME_HEADER_BYTES);
      let value: unknown;
      try {
        value = JSON.parse(strictUtf8.decode(body));
      } catch {
        results.push(this.fail('BAD_REQUEST', 'frame is not valid UTF-8 JSON'));
        break;
      }
      results.push({ ok: true, value });
    }
    return results;
  }

  private peekLength(): number {
    const first = this.chunks[0];
    if (first !== undefined && first.length >= FRAME_HEADER_BYTES) return first.readUInt32BE(0);
    const header = Buffer.allocUnsafe(FRAME_HEADER_BYTES);
    let copied = 0;
    for (const chunk of this.chunks) {
      copied += chunk.copy(header, copied, 0, Math.min(chunk.length, FRAME_HEADER_BYTES - copied));
      if (copied === FRAME_HEADER_BYTES) break;
    }
    return header.readUInt32BE(0);
  }

  /** Removes and returns exactly `count` buffered bytes. */
  private take(count: number): Buffer {
    const out = Buffer.allocUnsafe(count);
    let copied = 0;
    while (copied < count) {
      const head = this.chunks[0];
      if (head === undefined) break;
      const want = count - copied;
      if (head.length <= want) {
        head.copy(out, copied);
        copied += head.length;
        this.chunks.shift();
      } else {
        head.copy(out, copied, 0, want);
        this.chunks[0] = head.subarray(want);
        copied += want;
      }
    }
    this.buffered -= count;
    return out;
  }

  private fail(code: 'FRAME_TOO_LARGE' | 'BAD_REQUEST', message: string): FrameDecodeResult {
    this.dead = true;
    this.chunks = [];
    this.buffered = 0;
    return { ok: false, error: makeBridgeError(code, message) };
  }
}
