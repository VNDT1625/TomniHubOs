/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Message shapes of the bridge protocol (design sections 3.4 and 4.8). Every frame body is one JSON object. Every
 * schema is strict: an unknown key is a `BAD_REQUEST`, so a peer cannot smuggle fields through a parser that ignores
 * them. Parsers return a bridge error instead of throwing and never echo the rejected value back.
 *
 * Connection life: `hello` -> `challenge` -> `proof` -> `ready`, then requests, responses, progress, `cancel` and
 * heartbeat until either side closes. Anything else before `ready` closes the connection.
 */

import { z } from 'zod';
import { BRIDGE_LIMITS, BRIDGE_ROLES, REQUEST_ID_PATTERN, type BridgeRole } from './constants';
import { BRIDGE_ERROR_CODES, MAX_ERROR_MESSAGE_CHARS, makeBridgeError, type BridgeError } from './errors';

/** Frame types the protocol itself uses. A tool request may not use any of them as its `type`. */
export const RESERVED_FRAME_TYPES = [
  'hello',
  'challenge',
  'proof',
  'ready',
  'error',
  'cancel',
  'ping',
  'pong',
] as const;

/** Request types only Main (role `admin`) may send. Nothing the model controls can reach them. */
export const ADMIN_REQUEST_TYPES = ['roots.set', 'grant.once', 'revoke'] as const;
export type AdminRequestType = (typeof ADMIN_REQUEST_TYPES)[number];

/** Identity query both roles may send once the handshake is done. */
export const GET_INFO_TYPE = 'get_info';

const NONCE = z.string().regex(/^[0-9a-f]{64}$/u);
const MAC = z.string().regex(/^[0-9a-f]{64}$/u);
const REQUEST_ID = z.string().regex(REQUEST_ID_PATTERN);
const PROTOCOL_NUMBER = z.number().int().min(1).max(0xffff);
const VERSION_PART = z.number().int().min(0).max(9999);
const VERSION_TRIPLE = z.tuple([VERSION_PART, VERSION_PART, VERSION_PART]);
const ROLE = z.enum(BRIDGE_ROLES);
const JSON_OBJECT = z.record(z.string(), z.unknown());

export const HelloSchema = z
  .object({ type: z.literal('hello'), protocol: PROTOCOL_NUMBER, role: ROLE, client_nonce: NONCE })
  .strict();
export type Hello = { type: 'hello'; protocol: number; role: BridgeRole; client_nonce: string };

export const ChallengeSchema = z
  .object({ type: z.literal('challenge'), protocol: PROTOCOL_NUMBER, server_nonce: NONCE, mac: MAC })
  .strict();
export type Challenge = { type: 'challenge'; protocol: number; server_nonce: string; mac: string };

export const ProofSchema = z.object({ type: z.literal('proof'), mac: MAC }).strict();
export type Proof = { type: 'proof'; mac: string };

/** What the bridge reports about itself once the peer proved the key (design 3.4 "Phiên bản"). */
export const ReadySchema = z
  .object({
    type: z.literal('ready'),
    bridge_version: z.string().min(1).max(32),
    protocol: PROTOCOL_NUMBER,
    blender: VERSION_TRIPLE,
    python: VERSION_TRIPLE,
    has_ui: z.boolean(),
    /** Capabilities such as `gpu_offscreen` or `geometry_nodes`; tools consult these, never the version number. */
    caps: z
      .record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/u), z.boolean())
      .refine((caps) => Object.keys(caps).length <= 64, 'too many capabilities'),
    ops_hash: z.string().regex(/^[0-9a-f]{16,64}$/u),
  })
  .strict();
export type VersionTriple = readonly [number, number, number];
export type Ready = {
  type: 'ready';
  bridge_version: string;
  protocol: number;
  blender: VersionTriple;
  python: VersionTriple;
  has_ui: boolean;
  caps: Record<string, boolean>;
  ops_hash: string;
};

export const BridgeErrorSchema = z
  .object({
    code: z.enum(BRIDGE_ERROR_CODES),
    message: z.string().max(MAX_ERROR_MESSAGE_CHARS),
    data: JSON_OBJECT.optional(),
  })
  .strict();

/** Sent before the connection closes when the handshake or a frame is refused. */
export const ErrorFrameSchema = z.object({ type: z.literal('error'), error: BridgeErrorSchema }).strict();
export type ErrorFrame = { type: 'error'; error: BridgeError };

const RESERVED: ReadonlySet<string> = new Set(RESERVED_FRAME_TYPES);

/** `op_call`, `scene.info` style names; one optional dot so the admin types fit. */
const REQUEST_TYPE = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?$/u)
  .refine((type) => !RESERVED.has(type), 'reserved frame type');

/**
 * One job. `params` is validated again per tool by whoever executes it; the protocol only guarantees a JSON object.
 * `deadline_ms` is absolute work time from the moment the bridge accepts the job; a job still queued past it is dropped.
 */
export const RequestSchema = z
  .object({
    id: REQUEST_ID,
    type: REQUEST_TYPE,
    params: JSON_OBJECT,
    deadline_ms: z.number().int().min(1).max(BRIDGE_LIMITS.deadlineMs.hardCap),
  })
  .strict();
export type BridgeRequest = { id: string; type: string; params: Record<string, unknown>; deadline_ms: number };

export const CancelSchema = z.object({ type: z.literal('cancel'), target: REQUEST_ID }).strict();
export type BridgeCancel = { type: 'cancel'; target: string };

export const PongSchema = z.object({ type: z.literal('pong'), ts: z.number().int().min(0) }).strict();
export const PingSchema = z.object({ type: z.literal('ping'), ts: z.number().int().min(0) }).strict();
export type Pong = { type: 'pong'; ts: number };
export type Ping = { type: 'ping'; ts: number };

const SuccessResponseSchema = z
  .object({ id: REQUEST_ID, ok: z.literal(true), result: z.unknown(), truncated: z.boolean().optional() })
  .strict();
const FailureResponseSchema = z.object({ id: REQUEST_ID, ok: z.literal(false), error: BridgeErrorSchema }).strict();
export const ResponseSchema = z.discriminatedUnion('ok', [SuccessResponseSchema, FailureResponseSchema]);
export type BridgeResponse =
  | { id: string; ok: true; result?: unknown; truncated?: boolean }
  | { id: string; ok: false; error: BridgeError };

export const ProgressSchema = z
  .object({
    id: REQUEST_ID,
    progress: z
      .object({
        step: z.number().int().min(0),
        total: z.number().int().min(0),
        note: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict();
export type BridgeProgress = { id: string; progress: { step: number; total: number; note?: string } };

/** Parameters of the admin-only requests (design 3.9 "roots.set", "grant.once", and 3.7 "revoke"). */
export const RootsSetParamsSchema = z
  .object({
    roots: z
      .array(z.object({ kind: z.enum(['data', 'workspace']), path: z.string().min(1).max(4096) }).strict())
      .max(16),
  })
  .strict();
export const GrantOnceParamsSchema = z
  .object({ job: REQUEST_ID, path: z.string().min(1).max(4096), op: z.string().regex(/^[a-z0-9_.]{1,96}$/u) })
  .strict();
export const RevokeParamsSchema = z.object({}).strict();

export const ADMIN_PARAM_SCHEMAS: Readonly<Record<AdminRequestType, z.ZodType<unknown>>> = {
  'roots.set': RootsSetParamsSchema,
  'grant.once': GrantOnceParamsSchema,
  revoke: RevokeParamsSchema,
};

export const isAdminRequestType = (type: string): type is AdminRequestType =>
  (ADMIN_REQUEST_TYPES as readonly string[]).includes(type);

/**
 * Role separation (threat TM12): `admin` may call only the admin types and `get_info`; `agent` may call everything
 * except the admin types. A server that gets this wrong is the privilege escalation the roles exist to stop, so the
 * bridge enforces it again on its own side.
 */
export const roleMayCall = (role: BridgeRole, type: string): boolean =>
  isAdminRequestType(type) ? role === 'admin' : role === 'agent' || type === GET_INFO_TYPE;

export type ParseOutcome<T> = { ok: true; value: T } | { ok: false; error: BridgeError };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const summarize = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (issue === undefined) return 'invalid frame';
  // Path and rule only: the rejected value may be a secret and is never reflected.
  const where = issue.path.length === 0 ? 'frame' : issue.path.join('.');
  return `${where}: ${issue.code}`;
};

/**
 * Validates with a strict schema and returns the value as the explicit protocol type `T`. The repository compiles
 * without `strictNullChecks`, where zod's inferred types turn every field optional, so the types are written out by
 * hand and the schema is what guarantees them.
 */
const run = <T>(schema: z.ZodTypeAny, value: unknown): ParseOutcome<T> => {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data as T }
    : { ok: false, error: makeBridgeError('BAD_REQUEST', summarize(parsed.error)) };
};

const notObject = <T>(): ParseOutcome<T> => ({
  ok: false,
  error: makeBridgeError('BAD_REQUEST', 'frame is not an object'),
});

export type HandshakeClientFrame = Hello | Proof;
export type HandshakeServerFrame = Challenge | Ready | ErrorFrame;
export type ClientFrame =
  | { kind: 'request'; value: BridgeRequest }
  | { kind: 'cancel'; value: BridgeCancel }
  | { kind: 'pong'; value: Pong };
export type BridgeFrame =
  | { kind: 'response'; value: BridgeResponse }
  | { kind: 'progress'; value: BridgeProgress }
  | { kind: 'ping'; value: Ping }
  | { kind: 'error'; value: ErrorFrame };

/** A frame the bridge reads before the handshake is complete: only `hello` and `proof` are legal. */
export const parseHandshakeClientFrame = (value: unknown): ParseOutcome<HandshakeClientFrame> => {
  if (!isRecord(value)) return notObject();
  if (value.type === 'hello') return run<Hello>(HelloSchema, value);
  if (value.type === 'proof') return run<Proof>(ProofSchema, value);
  return { ok: false, error: makeBridgeError('BAD_REQUEST', 'frame not allowed before the handshake') };
};

/** A frame a client reads before the handshake is complete: `challenge`, `ready` or `error`. */
export const parseHandshakeServerFrame = (value: unknown): ParseOutcome<HandshakeServerFrame> => {
  if (!isRecord(value)) return notObject();
  if (value.type === 'challenge') return run<Challenge>(ChallengeSchema, value);
  if (value.type === 'ready') return run<Ready>(ReadySchema, value);
  if (value.type === 'error') return run<ErrorFrame>(ErrorFrameSchema, value);
  return { ok: false, error: makeBridgeError('BAD_REQUEST', 'frame not allowed during the handshake') };
};

/** A frame the bridge reads after the handshake: a job, a cancel or the heartbeat answer. */
export const parseClientFrame = (value: unknown): ParseOutcome<ClientFrame> => {
  if (!isRecord(value)) return notObject();
  if (value.type === 'cancel') {
    const parsed = run<BridgeCancel>(CancelSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'cancel', value: parsed.value } } : parsed;
  }
  if (value.type === 'pong') {
    const parsed = run<Pong>(PongSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'pong', value: parsed.value } } : parsed;
  }
  const parsed = run<BridgeRequest>(RequestSchema, value);
  return parsed.ok === true ? { ok: true, value: { kind: 'request', value: parsed.value } } : parsed;
};

/** A frame a client reads after the handshake. */
export const parseBridgeFrame = (value: unknown): ParseOutcome<BridgeFrame> => {
  if (!isRecord(value)) return notObject();
  if ('ok' in value) {
    const parsed = run<BridgeResponse>(ResponseSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'response', value: parsed.value } } : parsed;
  }
  if ('progress' in value) {
    const parsed = run<BridgeProgress>(ProgressSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'progress', value: parsed.value } } : parsed;
  }
  if (value.type === 'ping') {
    const parsed = run<Ping>(PingSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'ping', value: parsed.value } } : parsed;
  }
  if (value.type === 'error') {
    const parsed = run<ErrorFrame>(ErrorFrameSchema, value);
    return parsed.ok === true ? { ok: true, value: { kind: 'error', value: parsed.value } } : parsed;
  }
  return { ok: false, error: makeBridgeError('BAD_REQUEST', 'unknown frame') };
};

/** Parameters of an admin request, checked against its own schema. */
export const parseAdminParams = (type: AdminRequestType, params: unknown): ParseOutcome<unknown> =>
  run<unknown>(ADMIN_PARAM_SCHEMAS[type], params);
