/**
 * Tomny Blender Support's package-private, authenticated bridge agent.
 * The package connects only to Blender's loopback add-on; it does not download a server at runtime.
 * The Main connector gate and the add-on's signed operator/path policy both MUST approve mutations.
 */
import net from 'node:net';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const PORT = 9877;
const HOST = '127.0.0.1';
const PROTOCOL = 1;
const MAX_FROM_BRIDGE = 8 * 1024 * 1024;
const MAX_TO_BRIDGE = 4 * 1024 * 1024;
const MAX_HANDSHAKE = 4096;
const HEX32 = /^[0-9a-f]{64}$/;
const makeError = (code) => Object.assign(new Error(code), { code });

export const bridgeTranscript = (label, role, clientNonce, serverNonce) =>
  ['tomni-blender-bridge', label, String(PROTOCOL), role, clientNonce, serverNonce].join('\n');
export const bridgeMac = (key, label, clientNonce, serverNonce) =>
  createHmac('sha256', key)
    .update(bridgeTranscript(label, 'agent', clientNonce, serverNonce), 'utf8')
    .digest('hex');
const equal = (one, two) =>
  typeof one === 'string' && HEX32.test(one) && timingSafeEqual(Buffer.from(one, 'hex'), Buffer.from(two, 'hex'));
const frame = (message) => {
  const payload = Buffer.from(JSON.stringify(message), 'utf8');
  if (payload.length > MAX_TO_BRIDGE) throw makeError('SIZE_LIMIT');
  const output = Buffer.allocUnsafe(4 + payload.length);
  output.writeUInt32BE(payload.length, 0);
  payload.copy(output, 4);
  return output;
};

/** Never accepts a freeform host/port from model parameters or a remote address. */
export async function callBlenderBridge(
  tool,
  args,
  { agentKeyHex = process.env.TOMNY_BLENDER_AGENT_KEY, timeoutMs = 60000, connect = net.createConnection } = {}
) {
  if (typeof agentKeyHex !== 'string' || !HEX32.test(agentKeyHex)) throw makeError('BLENDER_NOT_PAIRED');
  const key = Buffer.from(agentKeyHex, 'hex');
  const clientNonce = randomBytes(32).toString('hex');
  const requestId = 'pkg-' + randomBytes(12).toString('hex');
  const deadline = Math.min(Math.max(1, Math.trunc(timeoutMs)), 900000);
  return new Promise((resolve, reject) => {
    let phase = 'connect';
    let receive = Buffer.alloc(0);
    let socket;
    let finished = false;
    const timeout = setTimeout(() => done(makeError('BRIDGE_TIMEOUT')), Math.min(deadline + 3000, 900000));
    const done = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      key.fill(0);
      socket?.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    const send = (message) => {
      try {
        socket.write(frame(message));
      } catch {
        done(makeError('BRIDGE_DISCONNECTED'));
      }
    };
    const handle = (message) => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) return done(makeError('BAD_REQUEST'));
      if (phase === 'challenge') {
        if (
          message.type !== 'challenge' ||
          message.protocol !== PROTOCOL ||
          typeof message.server_nonce !== 'string' ||
          !HEX32.test(message.server_nonce) ||
          !equal(message.mac, bridgeMac(key, 'server', clientNonce, message.server_nonce))
        )
          return done(makeError('AUTH_FAILED'));
        phase = 'ready';
        send({ type: 'proof', mac: bridgeMac(key, 'client', clientNonce, message.server_nonce) });
        return;
      }
      if (phase === 'ready') {
        if (
          message.type !== 'ready' ||
          message.protocol !== PROTOCOL ||
          !Array.isArray(message.blender) ||
          message.blender.length !== 3 ||
          !Number.isInteger(message.blender[0]) ||
          !Number.isInteger(message.blender[1]) ||
          message.blender[0] < 3 ||
          (message.blender[0] === 3 && message.blender[1] < 6)
        )
          return done(makeError('BLENDER_NOT_READY'));
        phase = 'request';
        send({ id: requestId, type: tool, params: args, deadline_ms: deadline });
        return;
      }
      if (phase !== 'request') return done(makeError('BAD_REQUEST'));
      if (message.type === 'ping' && Number.isInteger(message.ts)) {
        send({ type: 'pong', ts: message.ts });
        return;
      }
      if (message.id !== requestId) return done(makeError('BAD_REQUEST'));
      if (message.progress) return;
      if (message.ok === true) return done(null, message.result);
      if (message.ok === false && message.error && typeof message.error.code === 'string')
        return done(makeError(message.error.code));
      return done(makeError('BAD_REQUEST'));
    };
    try {
      socket = connect({ host: HOST, port: PORT });
    } catch {
      done(makeError('BRIDGE_DISCONNECTED'));
      return;
    }
    socket.setNoDelay?.(true);
    socket.on('connect', () => {
      phase = 'challenge';
      send({ type: 'hello', protocol: PROTOCOL, role: 'agent', client_nonce: clientNonce });
    });
    socket.on('data', (chunk) => {
      if (finished) return;
      receive = Buffer.concat([receive, chunk]);
      for (;;) {
        if (receive.length < 4) return;
        const length = receive.readUInt32BE(0);
        if (length < 2 || length > (phase === 'challenge' || phase === 'ready' ? MAX_HANDSHAKE : MAX_FROM_BRIDGE))
          return done(makeError('FRAME_TOO_LARGE'));
        if (receive.length < length + 4) return;
        const bytes = receive.subarray(4, 4 + length);
        receive = receive.subarray(4 + length);
        let message;
        try {
          message = JSON.parse(bytes.toString('utf8'));
        } catch {
          return done(makeError('BAD_REQUEST'));
        }
        handle(message);
        if (finished) return;
      }
    });
    socket.on('error', () => done(makeError('BRIDGE_DISCONNECTED')));
    socket.on('close', () => done(makeError('BRIDGE_DISCONNECTED')));
  });
}
