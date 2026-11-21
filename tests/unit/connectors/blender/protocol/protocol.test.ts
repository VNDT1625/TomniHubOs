import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_REQUEST_TYPES,
  AuthLockout,
  BRIDGE_DEFAULT_PORT,
  BRIDGE_ERROR_CODES,
  BRIDGE_ERROR_GROUPS,
  BRIDGE_HOST,
  BRIDGE_LIMITS,
  BRIDGE_PROTOCOL_VERSION,
  ClientHandshake,
  FrameDecoder,
  FrameError,
  MAX_ERROR_MESSAGE_CHARS,
  MIN_BLENDER_VERSION,
  RESERVED_FRAME_TYPES,
  ServerHandshake,
  bridgeErrorGroup,
  cleanErrorMessage,
  deriveRoleKey,
  encodeFrame,
  generatePairingSecret,
  handshakeMac,
  isBridgeErrorCode,
  isRetryableBridgeError,
  isSupportedBlenderVersion,
  macEquals,
  makeBridgeError,
  parseAdminParams,
  parseBridgeFrame,
  parseClientFrame,
  parseHandshakeClientFrame,
  parseHandshakeServerFrame,
  roleMayCall,
  type BridgeRole,
} from '@process/connectors/blender/protocol';

const vectors = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      '../../../../../packages/package-apps/connector-blender/source/contract/protocol-vectors.json'
    ),
    'utf8'
  )
) as {
  protocol: number;
  handshake: {
    pairing_secret_hex: string;
    agent_key_hex: string;
    admin_key_hex: string;
    client_nonce: string;
    server_nonce: string;
    macs: Record<BridgeRole, { server: string; client: string }>;
  };
  frames: { name: string; json: string; hex: string }[];
  limits: { frame_to_bridge_bytes: number; frame_from_bridge_bytes: number; handshake_frame_bytes: number };
};

const SECRET = Buffer.from(vectors.handshake.pairing_secret_hex, 'hex');
const INFO = {
  bridge_version: '1.0.0',
  blender: [4, 2, 3] as [number, number, number],
  python: [3, 11, 7] as [number, number, number],
  has_ui: true,
  caps: { gpu_offscreen: true, geometry_nodes: true },
  ops_hash: 'a'.repeat(64),
};

describe('protocol constants and the shared vectors', () => {
  it('match the numbers the design fixes and the vector file', () => {
    expect(BRIDGE_PROTOCOL_VERSION).toBe(vectors.protocol);
    expect(BRIDGE_HOST).toBe('127.0.0.1');
    expect(BRIDGE_DEFAULT_PORT).toBe(9877);
    expect(MIN_BLENDER_VERSION).toEqual({ major: 3, minor: 6 });
    expect(BRIDGE_LIMITS.frameToBridgeBytes).toBe(vectors.limits.frame_to_bridge_bytes);
    expect(BRIDGE_LIMITS.frameFromBridgeBytes).toBe(vectors.limits.frame_from_bridge_bytes);
    expect(BRIDGE_LIMITS.handshakeFrameBytes).toBe(vectors.limits.handshake_frame_bytes);
    expect(BRIDGE_LIMITS.handshakeTimeoutMs).toBe(3000);
    expect(BRIDGE_LIMITS.authFailuresBeforeLockout).toBe(3);
    expect(BRIDGE_LIMITS.lockoutMs).toBe(30_000);
    expect(BRIDGE_LIMITS.queueCapacity).toBe(64);
    expect(BRIDGE_LIMITS.deadlineMs.hardCap).toBe(900_000);
  });
});

describe('error codes', () => {
  it('list every code of design section 4.8 exactly once, including BLENDER_TOO_OLD', () => {
    expect(BRIDGE_ERROR_CODES).toHaveLength(Object.values(BRIDGE_ERROR_GROUPS).flat().length);
    expect(new Set(BRIDGE_ERROR_CODES).size).toBe(BRIDGE_ERROR_CODES.length);
    for (const code of [
      'POLICY_BLOCKED',
      'POLICY_UNCLASSIFIED',
      'PATH_DENIED',
      'CONSENT_REQUIRED',
      'AUTOMATION_REFUSED',
      'AUTORUN_ENABLED',
      'PROTOCOL_MISMATCH',
      'AUTH_FAILED',
      'ALREADY_PAIRED',
      'FRAME_TOO_LARGE',
      'BAD_REQUEST',
      'UNKNOWN_TOOL',
      'OP_NOT_FOUND',
      'OP_POLL_FAILED',
      'OP_ERROR',
      'MODAL_NOT_SUPPORTED',
      'NO_VIEW3D_AREA',
      'UI_BUSY',
      'BUSY',
      'QUEUE_FULL',
      'TIMEOUT_QUEUED',
      'TIMEOUT_RUNNING',
      'CANCELLED',
      'CANCEL_REQUESTED_NOT_APPLIED',
      'UNKNOWN_SOCKET',
      'UNKNOWN_PROPERTY',
      'READ_ONLY_PROPERTY',
      'OUT_OF_RANGE',
      'SIZE_LIMIT',
      'BRIDGE_DISCONNECTED',
      'BLENDER_NOT_READY',
      'BLENDER_TOO_OLD',
      'INTERNAL',
    ]) {
      expect(isBridgeErrorCode(code)).toBe(true);
    }
    expect(isBridgeErrorCode('NOPE')).toBe(false);
    expect(isBridgeErrorCode(7)).toBe(false);
    expect(bridgeErrorGroup('BLENDER_TOO_OLD')).toBe('system');
    expect(bridgeErrorGroup('PATH_DENIED')).toBe('policy');
    expect(bridgeErrorGroup('FRAME_TOO_LARGE')).toBe('protocol');
  });

  it('clean messages of control characters and bound their length, and mark only transient codes retryable', () => {
    expect(cleanErrorMessage('a\u0000b\nc\u001b[31md\u2028e')).toBe('a b c [31md e');
    expect(cleanErrorMessage('x'.repeat(2000))).toHaveLength(MAX_ERROR_MESSAGE_CHARS);
    expect(makeBridgeError('BUSY', 'wait', { retry_after_ms: 50 })).toEqual({
      code: 'BUSY',
      message: 'wait',
      data: { retry_after_ms: 50 },
    });
    expect(isRetryableBridgeError('BUSY')).toBe(true);
    expect(isRetryableBridgeError('PATH_DENIED')).toBe(false);
    expect(isRetryableBridgeError('BLENDER_TOO_OLD')).toBe(false);
  });
});

const framed = (bytes: Buffer): Buffer => {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([header, bytes]);
};

describe('framing', () => {
  it('encodes to the independent Python vectors, counting bytes and not characters', () => {
    for (const vector of vectors.frames) {
      expect(encodeFrame(JSON.parse(vector.json), 1 << 20).toString('hex')).toBe(vector.hex);
      const decoder = new FrameDecoder(1 << 20);
      expect(decoder.push(Buffer.from(vector.hex, 'hex'))).toEqual([{ ok: true, value: JSON.parse(vector.json) }]);
    }
  });

  it('refuses to encode a value over the limit, a value that is not JSON, and an unserialisable value', () => {
    expect(() => encodeFrame({ text: 'x'.repeat(100) }, 50)).toThrowError(FrameError);
    try {
      encodeFrame({ text: 'x'.repeat(100) }, 50);
    } catch (error) {
      expect((error as FrameError).code).toBe('FRAME_TOO_LARGE');
    }
    expect(() => encodeFrame(undefined, 50)).toThrowError(FrameError);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => encodeFrame(loop, 1000)).toThrowError(FrameError);
    expect(() => encodeFrame({ n: 1n }, 1000)).toThrowError(FrameError);
  });

  it('reassembles frames split at every byte and splits frames glued together', () => {
    const first = encodeFrame({ id: 'a', n: 1 }, 1000);
    const second = encodeFrame({ id: 'b', n: 2 }, 1000);
    const wire = Buffer.concat([first, second]);
    const decoder = new FrameDecoder(1000);
    const seen: unknown[] = [];
    for (const byte of wire) {
      for (const result of decoder.push(Buffer.from([byte]))) {
        expect(result.ok).toBe(true);
        if (result.ok) seen.push(result.value);
      }
    }
    expect(seen).toEqual([
      { id: 'a', n: 1 },
      { id: 'b', n: 2 },
    ]);
    const glued = new FrameDecoder(1000).push(wire);
    expect(glued).toHaveLength(2);
    expect(decoder.bufferedBytes).toBe(0);
  });

  it('rejects an oversized frame from the length alone, before it buffers any of the body', () => {
    const decoder = new FrameDecoder(4 * 1024 * 1024);
    const header = Buffer.alloc(4);
    header.writeUInt32BE(4 * 1024 * 1024 + 1, 0);
    const results = decoder.push(header);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: false, error: { code: 'FRAME_TOO_LARGE' } });
    expect(decoder.failed).toBe(true);
    expect(decoder.bufferedBytes).toBe(0);
    // A decoder that failed ignores everything after: the connection must be closed, not resynchronised.
    expect(decoder.push(encodeFrame({ id: 'x' }, 100))).toEqual([]);
  });

  it('accepts a frame exactly at the limit and splits the 4 MiB in and 8 MiB out limits by direction', () => {
    const body = JSON.stringify({ pad: 'x'.repeat(100) });
    const limit = Buffer.byteLength(body);
    expect(new FrameDecoder(limit).push(encodeFrame(JSON.parse(body), limit))).toHaveLength(1);
    expect(new FrameDecoder(limit - 1).push(encodeFrame(JSON.parse(body), limit))[0]).toMatchObject({
      ok: false,
      error: { code: 'FRAME_TOO_LARGE' },
    });
    const header = Buffer.alloc(4);
    header.writeUInt32BE(BRIDGE_LIMITS.frameFromBridgeBytes, 0);
    // The bridge may send 8 MiB, but it must never accept more than 4 MiB.
    expect(new FrameDecoder(BRIDGE_LIMITS.frameToBridgeBytes).push(header)[0]).toMatchObject({ ok: false });
    expect(new FrameDecoder(BRIDGE_LIMITS.frameFromBridgeBytes).push(header)).toEqual([]);
  });

  it('rejects an empty frame, invalid UTF-8, invalid JSON and a byte order mark', () => {
    expect(new FrameDecoder(100).push(Buffer.alloc(4))[0]).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(new FrameDecoder(100).push(framed(Buffer.from([0x22, 0xff, 0xfe, 0x22])))[0]).toMatchObject({
      ok: false,
      error: { code: 'BAD_REQUEST' },
    });
    expect(new FrameDecoder(100).push(framed(Buffer.from('{nope')))[0]).toMatchObject({
      ok: false,
      error: { code: 'BAD_REQUEST' },
    });
    expect(new FrameDecoder(100).push(framed(Buffer.from('\ufeff{"a":1}', 'utf8')))[0]).toMatchObject({
      ok: false,
      error: { code: 'BAD_REQUEST' },
    });
  });

  it('applies a new limit set after the handshake', () => {
    const decoder = new FrameDecoder(BRIDGE_LIMITS.handshakeFrameBytes);
    const big = encodeFrame({ pad: 'x'.repeat(8000) }, 100_000);
    const after = new FrameDecoder(BRIDGE_LIMITS.handshakeFrameBytes);
    after.setMaxBodyBytes(100_000);
    expect(after.push(big)).toHaveLength(1);
    expect(decoder.push(big)[0]).toMatchObject({ ok: false, error: { code: 'FRAME_TOO_LARGE' } });
  });
});

describe('message parsing', () => {
  const request = {
    id: 'job-1',
    type: 'op_call',
    params: { operator: 'mesh.primitive_cube_add' },
    deadline_ms: 60_000,
  };

  it('accepts a request, a cancel and a pong after the handshake', () => {
    expect(parseClientFrame(request)).toEqual({ ok: true, value: { kind: 'request', value: request } });
    expect(parseClientFrame({ type: 'cancel', target: 'job-1' })).toMatchObject({
      ok: true,
      value: { kind: 'cancel' },
    });
    expect(parseClientFrame({ type: 'pong', ts: 5 })).toMatchObject({ ok: true, value: { kind: 'pong' } });
  });

  it('rejects unknown keys, a bad id, a missing or oversized deadline, and a non-object frame', () => {
    expect(parseClientFrame({ ...request, extra: 1 })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(parseClientFrame({ ...request, id: 'has space' })).toMatchObject({ ok: false });
    expect(parseClientFrame({ ...request, id: 'x'.repeat(65) })).toMatchObject({ ok: false });
    expect(parseClientFrame({ ...request, deadline_ms: 0 })).toMatchObject({ ok: false });
    expect(parseClientFrame({ ...request, deadline_ms: BRIDGE_LIMITS.deadlineMs.hardCap + 1 })).toMatchObject({
      ok: false,
    });
    expect(parseClientFrame({ ...request, deadline_ms: 1.5 })).toMatchObject({ ok: false });
    expect(parseClientFrame({ ...request, params: [] })).toMatchObject({ ok: false });
    expect(parseClientFrame([])).toMatchObject({ ok: false });
    expect(parseClientFrame(null)).toMatchObject({ ok: false });
    expect(parseClientFrame('hello')).toMatchObject({ ok: false });
  });

  it('forbids a tool request from using a protocol frame type', () => {
    for (const type of RESERVED_FRAME_TYPES) {
      if (type === 'cancel' || type === 'pong') continue;
      expect(parseClientFrame({ ...request, type })).toMatchObject({ ok: false });
    }
    expect(parseClientFrame({ ...request, type: 'Op_Call' })).toMatchObject({ ok: false });
    expect(parseClientFrame({ ...request, type: 'a.b.c' })).toMatchObject({ ok: false });
  });

  it('keeps a __proto__ key in params from reaching Object.prototype', () => {
    const hostile = JSON.parse('{"id":"j","type":"op_call","deadline_ms":10,"params":{"__proto__":{"polluted":true}}}');
    const parsed = parseClientFrame(hostile);
    expect(parsed.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    if (parsed.ok && parsed.value.kind === 'request') {
      expect(Object.getPrototypeOf(parsed.value.value.params)).toBe(Object.prototype);
      expect((parsed.value.value.params as Record<string, unknown>).polluted).toBeUndefined();
    }
  });

  it('never reflects the rejected value in the error message', () => {
    const secret = 'S3CR3T-TOKEN-VALUE';
    const outcome = parseClientFrame({ ...request, type: secret });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(JSON.stringify(outcome.error)).not.toContain(secret);
    const hello = parseHandshakeClientFrame({ type: 'hello', protocol: 1, role: secret, client_nonce: 'x' });
    expect(hello.ok).toBe(false);
    if (!hello.ok) expect(JSON.stringify(hello.error)).not.toContain(secret);
  });

  it('only allows hello and proof before the handshake, and challenge, ready or error from the server', () => {
    expect(parseHandshakeClientFrame(request)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(parseHandshakeClientFrame({ type: 'cancel', target: 'x' })).toMatchObject({ ok: false });
    expect(parseHandshakeServerFrame({ id: 'a', ok: true, result: 1 })).toMatchObject({ ok: false });
    expect(parseHandshakeServerFrame({ type: 'ping', ts: 1 })).toMatchObject({ ok: false });
  });

  it('parses responses, progress, ping and error frames from the bridge', () => {
    expect(parseBridgeFrame({ id: 'a', ok: true, result: { n: 1 } })).toMatchObject({
      ok: true,
      value: { kind: 'response' },
    });
    expect(
      parseBridgeFrame({
        id: 'a',
        ok: false,
        error: { code: 'OP_ERROR', message: 'poll failed', data: { mode: 'EDIT' } },
      })
    ).toMatchObject({ ok: true, value: { kind: 'response' } });
    expect(parseBridgeFrame({ id: 'a', progress: { step: 1, total: 4, note: 'bake' } })).toMatchObject({
      ok: true,
      value: { kind: 'progress' },
    });
    expect(parseBridgeFrame({ type: 'ping', ts: 10 })).toMatchObject({ ok: true, value: { kind: 'ping' } });
    expect(parseBridgeFrame({ type: 'error', error: { code: 'AUTH_FAILED', message: 'no' } })).toMatchObject({
      ok: true,
      value: { kind: 'error' },
    });
    // An error code outside the table, a failure without an error object and a success with one are all refused.
    expect(parseBridgeFrame({ id: 'a', ok: false, error: { code: 'MADE_UP', message: 'x' } })).toMatchObject({
      ok: false,
    });
    expect(parseBridgeFrame({ id: 'a', ok: false })).toMatchObject({ ok: false });
    expect(parseBridgeFrame({ id: 'a', ok: true, result: 1, error: { code: 'OP_ERROR', message: 'x' } })).toMatchObject(
      {
        ok: false,
      }
    );
    expect(parseBridgeFrame({ random: true })).toMatchObject({ ok: false });
  });

  it('keeps the admin requests and their parameters separate from the agent tools', () => {
    expect(ADMIN_REQUEST_TYPES).toEqual(['roots.set', 'grant.once', 'revoke']);
    for (const type of ADMIN_REQUEST_TYPES) {
      expect(roleMayCall('admin', type)).toBe(true);
      expect(roleMayCall('agent', type)).toBe(false);
    }
    expect(roleMayCall('agent', 'op_call')).toBe(true);
    expect(roleMayCall('admin', 'op_call')).toBe(false);
    expect(roleMayCall('admin', 'get_info')).toBe(true);
    expect(roleMayCall('agent', 'get_info')).toBe(true);
    expect(
      parseAdminParams('roots.set', { roots: [{ kind: 'data', path: 'C:\\Users\\a\\Documents\\Tomni\\Blender' }] }).ok
    ).toBe(true);
    expect(parseAdminParams('roots.set', { roots: [{ kind: 'anywhere', path: 'C:\\' }] }).ok).toBe(false);
    expect(parseAdminParams('roots.set', { roots: [], extra: 1 }).ok).toBe(false);
    expect(parseAdminParams('grant.once', { job: 'job-1', path: 'D:\\x.png', op: 'image.open' }).ok).toBe(true);
    expect(parseAdminParams('grant.once', { job: 'job-1', path: 'D:\\x.png', op: 'Image Open' }).ok).toBe(false);
    expect(parseAdminParams('revoke', {}).ok).toBe(true);
    expect(parseAdminParams('revoke', { all: true }).ok).toBe(false);
  });
});

describe('handshake key derivation and MACs (independent Python vectors)', () => {
  it('derive the agent key as HMAC(K, "agent") and use K itself for admin', () => {
    expect(deriveRoleKey(SECRET, 'agent').toString('hex')).toBe(vectors.handshake.agent_key_hex);
    expect(deriveRoleKey(SECRET, 'admin').toString('hex')).toBe(vectors.handshake.admin_key_hex);
    expect(() => deriveRoleKey(Buffer.alloc(31), 'agent')).toThrow();
    expect(() => deriveRoleKey(Buffer.alloc(33), 'admin')).toThrow();
    expect(generatePairingSecret()).toHaveLength(32);
    expect(generatePairingSecret().equals(generatePairingSecret())).toBe(false);
  });

  it('reproduce the server and client MAC of every role', () => {
    for (const role of ['agent', 'admin'] as const) {
      const key = deriveRoleKey(SECRET, role);
      const fields = {
        protocol: vectors.protocol,
        role,
        clientNonce: vectors.handshake.client_nonce,
        serverNonce: vectors.handshake.server_nonce,
      };
      expect(handshakeMac(key, 'server', fields)).toBe(vectors.handshake.macs[role].server);
      expect(handshakeMac(key, 'client', fields)).toBe(vectors.handshake.macs[role].client);
      // The labels differ, so a proof captured from one side cannot be replayed as the other.
      expect(vectors.handshake.macs[role].server).not.toBe(vectors.handshake.macs[role].client);
    }
    expect(vectors.handshake.macs.agent.client).not.toBe(vectors.handshake.macs.admin.client);
  });

  it('compare MACs in constant time and treat a different length as unequal', () => {
    const mac = vectors.handshake.macs.agent.client;
    expect(macEquals(mac, mac)).toBe(true);
    expect(macEquals(mac, `${mac.slice(0, -1)}0`)).toBe(mac.endsWith('0'));
    expect(macEquals(mac, mac.slice(1))).toBe(false);
    expect(macEquals(mac, '')).toBe(false);
  });
});

describe('handshake state machines', () => {
  const setup = (overrides: { roleKeys?: Partial<Record<BridgeRole, Uint8Array>>; clock?: { t: number } } = {}) => {
    const clock = overrides.clock ?? { t: 1000 };
    const lockout = new AuthLockout();
    const roleKeys = overrides.roleKeys ?? {
      agent: deriveRoleKey(SECRET, 'agent'),
      admin: deriveRoleKey(SECRET, 'admin'),
    };
    const nonces = [vectors.handshake.server_nonce];
    const server = new ServerHandshake({
      roleKeys,
      info: () => INFO,
      lockout,
      now: () => clock.t,
      nonce: () => nonces[0] ?? 'f'.repeat(64),
    });
    return { server, lockout, clock };
  };
  const client = (role: BridgeRole, key = deriveRoleKey(SECRET, role)) =>
    new ClientHandshake({ role, roleKey: key, nonce: () => vectors.handshake.client_nonce });

  it('completes for both roles, reporting the Blender version and capabilities', () => {
    for (const role of ['agent', 'admin'] as const) {
      const { server } = setup();
      const c = client(role);
      const challenge = server.onFrame(c.hello());
      expect(challenge.reply).toMatchObject({ type: 'challenge', mac: vectors.handshake.macs[role].server });
      const proof = c.onFrame(challenge.reply);
      expect(proof.send).toEqual({ type: 'proof', mac: vectors.handshake.macs[role].client });
      const ready = server.onFrame(proof.send);
      expect(ready).toMatchObject({ close: false, role, reply: { type: 'ready', protocol: BRIDGE_PROTOCOL_VERSION } });
      const done = c.onFrame(ready.reply);
      expect(done.done).toMatchObject({ blender: [4, 2, 3], has_ui: true, caps: { gpu_offscreen: true } });
    }
  });

  it('turns a client away that holds the wrong key, with one message that does not reveal why', () => {
    const { server } = setup();
    const c = client('agent', Buffer.alloc(32, 7));
    const challenge = server.onFrame(c.hello());
    // The client also notices: the bridge proved a different key, so the client never sends its proof.
    expect(c.onFrame(challenge.reply)).toMatchObject({ error: { code: 'AUTH_FAILED' } });
    // A forged proof against the real bridge fails the same way.
    const forged = setup();
    forged.server.onFrame(client('agent').hello());
    const refusal = forged.server.onFrame({ type: 'proof', mac: 'a'.repeat(64) });
    expect(refusal).toMatchObject({ close: true, reply: { type: 'error', error: { code: 'AUTH_FAILED' } } });
    const noRole = setup({ roleKeys: { agent: deriveRoleKey(SECRET, 'agent') } });
    expect(noRole.server.onFrame(client('admin').hello())).toMatchObject({
      close: true,
      reply: { error: { code: 'AUTH_FAILED', message: 'authentication failed' } },
    });
  });

  it('makes a client refuse an impostor that grabbed the port and cannot prove the key', () => {
    const c = client('agent');
    c.hello();
    const impostor = c.onFrame({
      type: 'challenge',
      protocol: BRIDGE_PROTOCOL_VERSION,
      server_nonce: vectors.handshake.server_nonce,
      mac: '0'.repeat(64),
    });
    expect(impostor).toMatchObject({ error: { code: 'AUTH_FAILED' } });
    expect(impostor.send).toBeUndefined();
  });

  it('locks the port for 30 seconds after three failed proofs, even for a valid client, then reopens', () => {
    const clock = { t: 1000 };
    const lockout = new AuthLockout();
    // Each connection is a fresh handshake; the lockout is shared by the port.
    const fresh = () =>
      new ServerHandshake({
        roleKeys: { agent: deriveRoleKey(SECRET, 'agent') },
        info: () => INFO,
        lockout,
        now: () => clock.t,
      });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const connection = fresh();
      connection.onFrame(client('agent').hello());
      expect(connection.onFrame({ type: 'proof', mac: 'b'.repeat(64) })).toMatchObject({
        reply: { error: { code: 'AUTH_FAILED' } },
      });
    }
    const locked = fresh().onFrame(client('agent').hello());
    expect(locked).toMatchObject({
      close: true,
      reply: { error: { code: 'AUTH_FAILED', data: { retry_after_ms: 30_000 } } },
    });
    clock.t += 29_999;
    expect(fresh().onFrame(client('agent').hello())).toMatchObject({ close: true });
    clock.t += 1;
    expect(fresh().onFrame(client('agent').hello())).toMatchObject({ close: false, reply: { type: 'challenge' } });
  });

  it('resets the failure count after a success', () => {
    const lockout = new AuthLockout();
    lockout.recordFailure(0);
    lockout.recordFailure(0);
    lockout.recordSuccess();
    lockout.recordFailure(0);
    lockout.recordFailure(0);
    expect(lockout.retryAfterMs(0)).toBe(0);
    lockout.recordFailure(0);
    expect(lockout.retryAfterMs(0)).toBe(30_000);
  });

  it('closes a connection that is too slow, sends frames out of order, or sends a job before ready', () => {
    const slow = setup();
    slow.clock.t += BRIDGE_LIMITS.handshakeTimeoutMs + 1;
    expect(slow.server.expired()).toBe(true);
    expect(slow.server.onFrame(client('agent').hello())).toMatchObject({ close: true });

    const early = setup();
    expect(early.server.onFrame({ id: 'j', type: 'op_call', params: {}, deadline_ms: 10 })).toMatchObject({
      close: true,
      reply: { error: { code: 'BAD_REQUEST' } },
    });

    const proofFirst = setup();
    expect(proofFirst.server.onFrame({ type: 'proof', mac: 'a'.repeat(64) })).toMatchObject({ close: true });

    const twice = setup();
    const c = client('agent');
    twice.server.onFrame(c.hello());
    expect(twice.server.onFrame(c.hello())).toMatchObject({ close: true });
  });

  it('answers a protocol it does not speak with PROTOCOL_MISMATCH and the version it supports', () => {
    const { server } = setup();
    const reply = server.onFrame({
      type: 'hello',
      protocol: BRIDGE_PROTOCOL_VERSION + 1,
      role: 'agent',
      client_nonce: vectors.handshake.client_nonce,
    });
    expect(reply).toMatchObject({
      close: true,
      reply: { error: { code: 'PROTOCOL_MISMATCH', data: { supported: [BRIDGE_PROTOCOL_VERSION] } } },
    });
    const c = client('agent');
    c.hello();
    expect(
      c.onFrame({ type: 'error', error: { code: 'PROTOCOL_MISMATCH', message: 'nope', data: { supported: [2] } } })
    ).toMatchObject({ error: { code: 'PROTOCOL_MISMATCH' } });
  });

  it('reports BLENDER_TOO_OLD below 3.6 and accepts 3.6, 4.x and 5.x', () => {
    expect(isSupportedBlenderVersion([3, 5, 9])).toBe(false);
    expect(isSupportedBlenderVersion([2, 93, 0])).toBe(false);
    expect(isSupportedBlenderVersion([3, 6, 0])).toBe(true);
    expect(isSupportedBlenderVersion([4, 2, 3])).toBe(true);
    expect(isSupportedBlenderVersion([5, 0, 0])).toBe(true);
    const old = { ...INFO, blender: [3, 4, 1] as [number, number, number] };
    const server = new ServerHandshake({
      roleKeys: { agent: deriveRoleKey(SECRET, 'agent') },
      info: () => old,
      lockout: new AuthLockout(),
    });
    const c = client('agent');
    const challenge = server.onFrame(c.hello());
    const proof = c.onFrame(challenge.reply);
    const ready = server.onFrame(proof.send);
    expect(c.onFrame(ready.reply)).toMatchObject({
      error: { code: 'BLENDER_TOO_OLD', data: { required: [3, 6], found: [3, 4] } },
    });
  });

  it('refuses a ready frame with a malformed capability list or version', () => {
    const c = client('agent');
    const { server } = setup();
    const challenge = server.onFrame(c.hello());
    const proof = c.onFrame(challenge.reply);
    server.onFrame(proof.send);
    expect(
      c.onFrame({ type: 'ready', protocol: 1, ...INFO, blender: [4, 2], caps: { 'Bad Name': true } })
    ).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });
});
