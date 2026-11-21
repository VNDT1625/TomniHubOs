/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseSecurityConfirmRequest, type SecurityConfirmResult } from '@/common/security/securityConfirmContract';
import type { SecurityConfirmHolds } from './holds';

export type SecurityConfirmHandlerDeps<Sender> = Readonly<{
  holds: SecurityConfirmHolds;
  /** True only for the top-level app window with a verified account. Checked before anything is read. */
  isTrustedSender: (sender: Sender) => boolean;
}>;

/**
 * Handles one securityConfirm call, in this order: sender, strict payload, the pending hold (single use), then the held
 * send settles. Only this channel can settle a hold; message text and tool output never reach this function.
 */
export const createSecurityConfirmHandler =
  <Sender>(deps: SecurityConfirmHandlerDeps<Sender>) =>
  async (sender: Sender, payload: unknown): Promise<SecurityConfirmResult> => {
    if (!deps.isTrustedSender(sender)) return { ok: false, error: 'DENIED' };
    const parsed = parseSecurityConfirmRequest(payload);
    if (!parsed.ok) return { ok: false, error: 'INVALID_REQUEST' };
    const entry = deps.holds.take(parsed.value);
    if (!entry) return { ok: false, error: 'NO_PENDING_CONFIRMATION' };
    try {
      return await entry.settle(parsed.value);
    } catch {
      return { ok: false, error: 'RESUME_FAILED' };
    }
  };
