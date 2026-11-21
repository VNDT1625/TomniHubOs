/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  SECURITY_CONFIRM_TIMEOUT_MS,
  type SecurityConfirmReason,
  type SecurityConfirmRequest,
  type SecurityConfirmResult,
} from '@/common/security/securityConfirmContract';

/** One held send: the pending ask and the continuation that finishes the send once a choice arrives. */
export type HeldSecurityEntry = Readonly<{
  runId: string;
  stageId: string;
  reason: SecurityConfirmReason;
  /** Finishes the held send with a validated choice. Called at most once: the entry is removed first. */
  settle: (choice: SecurityConfirmRequest) => Promise<SecurityConfirmResult>;
}>;

export type SecurityConfirmHoldKey = Readonly<{
  conversationId: string;
  runId: string;
  stageId: string;
  reason: SecurityConfirmReason;
}>;

export type SecurityConfirmHolds = Readonly<{
  /** Holds a send of one conversation. Throws while that conversation already has a held send. */
  hold: (conversationId: string, entry: HeldSecurityEntry) => void;
  isHeld: (conversationId: string) => boolean;
  /** Removes and returns the hold when run, stage and reason match. Single use; a mismatch leaves it in place. */
  take: (key: SecurityConfirmHoldKey) => HeldSecurityEntry | undefined;
  /** Drops the hold without settling it (stop, or the conversation ends). */
  cancel: (conversationId: string) => void;
}>;

export type SecurityConfirmHoldOptions = Readonly<{ timeoutMs?: number }>;

/**
 * Holds for pending security confirmations, one per conversation, in Main memory only. A hold that receives no choice
 * within the timeout is dropped without sending: no choice means no send.
 */
export const createSecurityConfirmHolds = (options: SecurityConfirmHoldOptions = {}): SecurityConfirmHolds => {
  const timeoutMs = options.timeoutMs ?? SECURITY_CONFIRM_TIMEOUT_MS;
  const pending = new Map<string, { entry: HeldSecurityEntry; timer: ReturnType<typeof setTimeout> }>();

  const drop = (conversationId: string): HeldSecurityEntry | undefined => {
    const current = pending.get(conversationId);
    if (!current) return undefined;
    clearTimeout(current.timer);
    pending.delete(conversationId);
    return current.entry;
  };

  return {
    hold(conversationId, entry) {
      if (pending.has(conversationId)) throw new Error('CHAT_SECURITY_CONFIRMATION_PENDING');
      const timer = setTimeout(() => {
        drop(conversationId);
      }, timeoutMs);
      timer.unref();
      pending.set(conversationId, { entry, timer });
    },
    isHeld: (conversationId) => pending.has(conversationId),
    take(key) {
      const current = pending.get(key.conversationId);
      if (!current) return undefined;
      const { entry } = current;
      if (entry.runId !== key.runId || entry.stageId !== key.stageId || entry.reason !== key.reason) return undefined;
      return drop(key.conversationId);
    },
    cancel(conversationId) {
      drop(conversationId);
    },
  };
};
