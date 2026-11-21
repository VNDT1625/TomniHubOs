/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SessionPlaceholderListing,
  SessionPlaceholderResult,
  SessionPlaceholderView,
} from '@/common/security/sessionPlaceholderContract';

/** Used when the bridge is missing or throws: the table shows a failure, never a stale value. */
const UNAVAILABLE: SessionPlaceholderResult<never> = { ok: false, error: 'IO_ERROR' };

const bridge = () => window.electronAPI?.sessionPlaceholders;

/** Metadata of the placeholders of one conversation. */
export const listSessionPlaceholders = async (
  conversationId: string
): Promise<SessionPlaceholderResult<SessionPlaceholderListing>> => {
  const api = bridge();
  if (!api) return UNAVAILABLE;
  try {
    return await api.list({ conversationId });
  } catch {
    return UNAVAILABLE;
  }
};

export const renameSessionPlaceholder = async (
  conversationId: string,
  n: number,
  label: string
): Promise<SessionPlaceholderResult<SessionPlaceholderView>> => {
  const api = bridge();
  if (!api) return UNAVAILABLE;
  try {
    return await api.rename({ conversationId, n, label });
  } catch {
    return UNAVAILABLE;
  }
};

export const forgetSessionPlaceholder = async (
  conversationId: string,
  n: number
): Promise<SessionPlaceholderResult<boolean>> => {
  const api = bridge();
  if (!api) return UNAVAILABLE;
  try {
    return await api.forget({ conversationId, n });
  } catch {
    return UNAVAILABLE;
  }
};
