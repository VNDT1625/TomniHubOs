/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Stable error codes of the bridge (design section 4.8). The model, the gate and the UI branch on `code`, never on the
 * message text. A response is always `{ ok: false, error: { code, message, data? } }`; the message has no secret and
 * no path outside the allowed roots (the producer redacts; this module only bounds and cleans the text).
 */

export const BRIDGE_ERROR_GROUPS = {
  policy: [
    'POLICY_BLOCKED',
    'POLICY_UNCLASSIFIED',
    'PATH_DENIED',
    'CONSENT_REQUIRED',
    'AUTOMATION_REFUSED',
    'AUTORUN_ENABLED',
  ],
  protocol: ['PROTOCOL_MISMATCH', 'AUTH_FAILED', 'ALREADY_PAIRED', 'FRAME_TOO_LARGE', 'BAD_REQUEST', 'UNKNOWN_TOOL'],
  execution: [
    'OP_NOT_FOUND',
    'OP_POLL_FAILED',
    'OP_ERROR',
    'MODAL_NOT_SUPPORTED',
    'NO_VIEW3D_AREA',
    'UI_BUSY',
    'BUSY',
    'QUEUE_FULL',
  ],
  timing: ['TIMEOUT_QUEUED', 'TIMEOUT_RUNNING', 'CANCELLED', 'CANCEL_REQUESTED_NOT_APPLIED'],
  data: ['UNKNOWN_SOCKET', 'UNKNOWN_PROPERTY', 'READ_ONLY_PROPERTY', 'OUT_OF_RANGE', 'SIZE_LIMIT'],
  system: ['BRIDGE_DISCONNECTED', 'BLENDER_NOT_READY', 'BLENDER_TOO_OLD', 'INTERNAL'],
} as const;

export type BridgeErrorGroup = keyof typeof BRIDGE_ERROR_GROUPS;

export const BRIDGE_ERROR_CODES = [
  ...BRIDGE_ERROR_GROUPS.policy,
  ...BRIDGE_ERROR_GROUPS.protocol,
  ...BRIDGE_ERROR_GROUPS.execution,
  ...BRIDGE_ERROR_GROUPS.timing,
  ...BRIDGE_ERROR_GROUPS.data,
  ...BRIDGE_ERROR_GROUPS.system,
] as const;

export type BridgeErrorCode = (typeof BRIDGE_ERROR_CODES)[number];

/** The error object carried by every failure. `data` is a small JSON object (for example `retry_after_ms`). */
export type BridgeError = {
  code: BridgeErrorCode;
  message: string;
  data?: Record<string, unknown>;
};

const CODE_SET: ReadonlySet<string> = new Set(BRIDGE_ERROR_CODES);

export const isBridgeErrorCode = (value: unknown): value is BridgeErrorCode =>
  typeof value === 'string' && CODE_SET.has(value);

export const bridgeErrorGroup = (code: BridgeErrorCode): BridgeErrorGroup => {
  for (const group of Object.keys(BRIDGE_ERROR_GROUPS) as BridgeErrorGroup[]) {
    if ((BRIDGE_ERROR_GROUPS[group] as readonly string[]).includes(code)) return group;
  }
  return 'system';
};

/** Longest error message a peer accepts or produces. */
export const MAX_ERROR_MESSAGE_CHARS = 512;

const isControlCharacter = (code: number): boolean =>
  code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;

/** Replaces control characters (log and terminal injection) with spaces and cuts to {@link MAX_ERROR_MESSAGE_CHARS}. */
export const cleanErrorMessage = (message: string): string => {
  let cleaned = '';
  for (const char of message) cleaned += isControlCharacter(char.codePointAt(0) ?? 0) ? ' ' : char;
  cleaned = cleaned.trim();
  return cleaned.length > MAX_ERROR_MESSAGE_CHARS ? `${cleaned.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…` : cleaned;
};

export const makeBridgeError = (code: BridgeErrorCode, message: string, data?: Record<string, unknown>): BridgeError =>
  data === undefined
    ? { code, message: cleanErrorMessage(message) }
    : { code, message: cleanErrorMessage(message), data };

/**
 * Whether the same request may succeed if sent again unchanged. Policy, protocol and data errors never become
 * retryable by waiting; `BUSY`, `QUEUE_FULL` and `UI_BUSY` carry `retry_after_ms` when the bridge knows it.
 */
export const isRetryableBridgeError = (code: BridgeErrorCode): boolean =>
  code === 'BUSY' || code === 'QUEUE_FULL' || code === 'UI_BUSY' || code === 'BLENDER_NOT_READY';
