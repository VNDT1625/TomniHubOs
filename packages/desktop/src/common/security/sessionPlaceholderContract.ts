/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Renderer-to-Main contract for the session placeholder table (accuracy plan AP-16, section 4.3).
 *
 * The table reads the placeholder metadata of one conversation and can rename or forget a placeholder. No request and
 * no response carries a value: values stay in the session scope of the secret vault in Main. "Save to vault" and reveal
 * are not channels yet; they wait for the Local Key Vault.
 */

export const SESSION_PLACEHOLDER_CHANNELS = {
  list: 'sessionSecrets:list',
  rename: 'sessionSecrets:rename',
  forget: 'sessionSecrets:forget',
} as const;

/** The placeholder kinds the masking stage produces. Mirrors SESSION_SECRET_TYPES in services/security/sessionTempSecrets.ts. */
export const SESSION_PLACEHOLDER_TYPES = [
  'password',
  'api_key',
  'token',
  'bank_account',
  'id_number',
  'phone',
  'private_key',
  'connection_string',
  'other',
] as const;
export type SessionPlaceholderType = (typeof SESSION_PLACEHOLDER_TYPES)[number];

export type SessionPlaceholderState = 'masked' | 'forgotten';

/** Metadata of one placeholder. There is deliberately no field that can carry a value, a cipher or a fingerprint. */
export type SessionPlaceholderView = Readonly<{
  n: number;
  type: SessionPlaceholderType;
  label: string;
  state: SessionPlaceholderState;
  useCount: number;
  createdAt: number;
}>;

/** Largest placeholder number the table accepts. Numbers are never reused within one conversation. */
export const SESSION_PLACEHOLDER_MAX_N = 1_000_000_000;

/** Longest conversation id a request may carry (matches the session scope limit). */
export const SESSION_PLACEHOLDER_ID_MAX_CHARS = 256;

/** Longest label a placeholder can take. */
export const SESSION_PLACEHOLDER_LABEL_MAX_CHARS = 40;

/** A label starts with a letter or digit, then letters, digits, spaces, `_`, `.` or `-`. Same rule as the vault. */
export const SESSION_PLACEHOLDER_LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,39}$/u;

export const SESSION_PLACEHOLDER_ERRORS = ['DENIED', 'INVALID_REQUEST', 'NOT_FOUND', 'IO_ERROR'] as const;
export type SessionPlaceholderError = (typeof SESSION_PLACEHOLDER_ERRORS)[number];

/** Stable error codes only. A failure never echoes a vault detail or a value. */
export type SessionPlaceholderResult<T> =
  | Readonly<{ ok: true; data: T }>
  | Readonly<{ ok: false; error: SessionPlaceholderError }>;

export type SessionPlaceholderListing = Readonly<{ items: readonly SessionPlaceholderView[] }>;

/** The renderer-facing surface of the placeholder bridge (preload `sessionPlaceholders`). */
export type SessionPlaceholderNativeAPI = Readonly<{
  list: (request: Readonly<{ conversationId: string }>) => Promise<SessionPlaceholderResult<SessionPlaceholderListing>>;
  rename: (
    request: Readonly<{ conversationId: string; n: number; label: string }>
  ) => Promise<SessionPlaceholderResult<SessionPlaceholderView>>;
  forget: (request: Readonly<{ conversationId: string; n: number }>) => Promise<SessionPlaceholderResult<boolean>>;
}>;
