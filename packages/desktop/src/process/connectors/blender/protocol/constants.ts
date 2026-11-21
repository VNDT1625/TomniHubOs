/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Constants of the Tomni Blender Bridge wire protocol (docs/platform/blender-full-control-design.md sections 3.4 and
 * 3.6, task T1). This file is shared by three parties that must agree to the byte: the add-on inside Blender (Python),
 * the stdio MCP server (Node) and Main (admin role). It imports nothing, so the server build can bundle it alone.
 *
 * Every number marked "proposal" in the design is an unmeasured default; it lives here so one edit changes all sides.
 */

/** Wire protocol number. It grows whenever framing or any message shape changes; a mismatch is `PROTOCOL_MISMATCH`. */
export const BRIDGE_PROTOCOL_VERSION = 1;

/** Display name the add-on reports. The pinned third-party add-on is named differently, so it can never pass as this. */
export const BRIDGE_NAME = 'Tomni Blender Bridge';
/** Python module of the add-on (a fork of the MIT `blender_mcp.py`). */
export const BRIDGE_MODULE = 'tomni_bridge';

/** The bridge listens on the IPv4 loopback address only, never on `localhost` and never on a wildcard. */
export const BRIDGE_HOST = '127.0.0.1';
/** Port signed into the package. The old add-on used 9876 and shares nothing with this one. */
export const BRIDGE_DEFAULT_PORT = 9877;

/** Oldest Blender the add-on loads on (owner decision Q3). Older Blender gets `BLENDER_TOO_OLD`. */
export const MIN_BLENDER_VERSION: Readonly<{ major: number; minor: number }> = { major: 3, minor: 6 };

/** The two roles. `agent` is the stdio MCP server; `admin` is Main and is the only one that may change policy. */
export const BRIDGE_ROLES = ['agent', 'admin'] as const;
export type BridgeRole = (typeof BRIDGE_ROLES)[number];

const KIB = 1024;
const MIB = 1024 * KIB;

/** Limits both sides enforce independently (proposal: not measured on a real Blender). */
export const BRIDGE_LIMITS = {
  /** Largest frame body the bridge accepts from a client. */
  frameToBridgeBytes: 4 * MIB,
  /** Largest frame body the bridge may send. A client refuses anything bigger. */
  frameFromBridgeBytes: 8 * MIB,
  /** Largest frame body accepted before the handshake is finished. An unauthenticated peer gets almost no buffer. */
  handshakeFrameBytes: 4 * KIB,
  /** A connection that has not finished the handshake by then is closed. */
  handshakeTimeoutMs: 3000,
  /** Failed proofs before the port locks. */
  authFailuresBeforeLockout: 3,
  /** How long the port refuses every handshake after the lockout starts. */
  lockoutMs: 30_000,
  /** The idle bridge sends `ping` this often. */
  heartbeatIntervalMs: 5000,
  /** A client treats this long without any frame as `BRIDGE_DISCONNECTED`. */
  heartbeatTimeoutMs: 15_000,
  /** Jobs waiting for the main thread; the next one gets `QUEUE_FULL`. */
  queueCapacity: 64,
  /** Jobs per second the bridge accepts. */
  jobsPerSecond: 20,
  /** `op_call` per second the server lets through. */
  opCallsPerSecond: 8,
  /** Steps in one `batch`. */
  batchMaxSteps: 200,
  /** `deadline_ms` by kind of work (milliseconds). The hard cap applies to everything. */
  deadlineMs: { read: 10_000, op: 60_000, render: 600_000, hardCap: 900_000 },
  /** Result JSON the server returns to the model; longer results are cut with `truncated`. */
  resultBytes: 256 * KIB,
} as const;

/** A frame starts with a 4 byte big-endian length of the JSON body that follows. */
export const FRAME_HEADER_BYTES = 4;

/** Characters allowed in a request id and a cancel target. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/u;
