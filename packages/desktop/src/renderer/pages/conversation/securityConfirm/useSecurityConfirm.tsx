/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import { parseError } from '@/common/utils';
import {
  SECURITY_CONFIRM_TIMEOUT_MS,
  type SecurityConfirmChoiceId,
  type SecurityConfirmRequest,
  type SecurityConfirmResult,
  type SecurityConfirmSpan,
} from '@/common/security/securityConfirmContract';
import {
  addPendingSpan,
  confirmErrorKey,
  confirmRequest,
  originalRangeFor,
  readConfirmPrompt,
  removePendingSpan,
  UNAVAILABLE_CONFIRM_KEY,
  type ConfirmPrompt,
  type MaskedRange,
} from './securityConfirmModel';
import { SecurityConfirmDialog } from './SecurityConfirmDialog';

/** Notice keys the send box shows with its own message area. */
export type SecurityConfirmNoticeKey =
  | 'conversation.securityConfirm.expired'
  | 'conversation.securityConfirm.errors.pendingOther'
  | 'conversation.securityConfirm.errors.unavailable'
  | ReturnType<typeof confirmErrorKey>;

const INVALID_SELECTION_KEY = 'conversation.securityConfirm.invalidSelection' as const;
const PENDING_OTHER_KEY = 'conversation.securityConfirm.errors.pendingOther' as const;

export type UseSecurityConfirmOptions = Readonly<{
  conversationId: string;
  /** Shows a short notice in the send box. */
  onNotice: (key: SecurityConfirmNoticeKey) => void;
  /** Main sent the held text. `held` is the text the person typed, so the box can clear it if it was not edited. */
  onResumed: (held: string) => void;
}>;

type Phase = 'idle' | 'ready' | 'sending' | 'failed';

/**
 * Which hold a send error reports. `required` is this send held for a choice; `pending` is an earlier send still
 * waiting for one. Any other error is not a hold.
 */
export const securityConfirmErrorKind = (error: unknown): 'required' | 'pending' | undefined => {
  const message = parseError(error);
  if (message.includes('CHAT_PIPELINE_BLOCKED_SECURITY_CONFIRMATION_REQUIRED')) return 'required';
  if (message.includes('CHAT_SECURITY_CONFIRMATION_PENDING')) return 'pending';
  return undefined;
};

/** Calls the Main confirmation channel. Any bridge failure is a denial: no choice means no send. */
const callConfirm = async (request: SecurityConfirmRequest): Promise<SecurityConfirmResult> => {
  try {
    const bridge = window.electronAPI?.securityConfirm;
    return bridge ? await bridge.confirm(request) : { ok: false, error: 'DENIED' };
  } catch {
    return { ok: false, error: 'DENIED' };
  }
};

/**
 * The held-send dialog of one conversation. `handleSendError` opens it for a send error and returns whether the error
 * was a hold, so the send box keeps the draft and skips its generic notice. Render `dialog` once in the send box.
 */
export const useSecurityConfirm = (options: UseSecurityConfirmOptions) => {
  const latest = useRef(options);
  const [prompt, setPrompt] = useState<ConfirmPrompt | undefined>(undefined);
  const [pending, setPending] = useState<readonly SecurityConfirmSpan[]>([]);
  const [phase, setPhaseState] = useState<Phase>('idle');
  const [errorKey, setErrorKey] = useState<string | undefined>(undefined);
  // Read by event handlers; updated synchronously so a double click cannot send two choices.
  const phaseRef = useRef<Phase>('idle');
  const promptRef = useRef<ConfirmPrompt | undefined>(undefined);
  const pendingRef = useRef<readonly SecurityConfirmSpan[]>([]);
  const heldRef = useRef('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generation = useRef(0);

  useEffect(() => {
    latest.current = options;
  });

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, []);

  /** Ends the dialog and forgets the held state. Any open still in flight is ignored from now on. */
  const close = useCallback(() => {
    clearTimer();
    generation.current += 1;
    heldRef.current = '';
    promptRef.current = undefined;
    pendingRef.current = [];
    setPrompt(undefined);
    setPending([]);
    setErrorKey(undefined);
    setPhase('idle');
  }, [clearTimer, setPhase]);

  const expire = useCallback(() => {
    if (phaseRef.current !== 'ready') return;
    close();
    latest.current.onNotice('conversation.securityConfirm.expired');
  }, [close]);

  const startTimer = useCallback(() => {
    clearTimer();
    timerRef.current = setTimeout(expire, SECURITY_CONFIRM_TIMEOUT_MS);
  }, [clearTimer, expire]);

  const open = useCallback(
    async (kind: 'required' | 'pending', held: string): Promise<void> => {
      if (phaseRef.current === 'sending') return;
      generation.current += 1;
      const seq = generation.current;
      const { conversationId } = latest.current;
      let trace = null;
      try {
        trace = await ipcBridge.conversation.getPipelineLastRun.invoke({ conversation_id: conversationId });
      } catch {
        trace = null;
      }
      if (seq !== generation.current) return;
      const next = readConfirmPrompt(conversationId, trace);
      if (!next) {
        latest.current.onNotice(kind === 'pending' ? PENDING_OTHER_KEY : UNAVAILABLE_CONFIRM_KEY);
        return;
      }
      heldRef.current = held;
      promptRef.current = next;
      pendingRef.current = [];
      setPrompt(next);
      setPending([]);
      setErrorKey(undefined);
      setPhase('ready');
      startTimer();
    },
    [setPhase, startTimer]
  );

  const handleSendError = useCallback(
    (error: unknown, held: string): boolean => {
      const kind = securityConfirmErrorKind(error);
      if (!kind) return false;
      void open(kind, kind === 'required' ? held : '');
      return true;
    },
    [open]
  );

  const choose = useCallback(
    (choice: SecurityConfirmChoiceId) => {
      const current = promptRef.current;
      if (!current || phaseRef.current !== 'ready') return;
      const request = confirmRequest(latest.current.conversationId, current, choice, pendingRef.current);
      if (!request) return;
      clearTimer();
      setPhase('sending');
      void callConfirm(request).then((result) => {
        if (result.ok === true) {
          const resumedText = heldRef.current;
          const resumed = result.status === 'resumed';
          close();
          if (resumed) latest.current.onResumed(resumedText);
          return;
        }
        if (result.error === 'DENIED' || result.error === 'INVALID_REQUEST') {
          // The hold is still there: the person can try again.
          setPhase('ready');
          setErrorKey(confirmErrorKey(result.error));
          startTimer();
          return;
        }
        // Any other error means Main already took the hold, so nothing can be sent from here. Show why and let go.
        clearTimer();
        setPhase('failed');
        setErrorKey(confirmErrorKey(result.error));
      });
    },
    [clearTimer, close, setPhase, startTimer]
  );

  const dismiss = useCallback(() => {
    if (phaseRef.current === 'sending') return;
    const current = promptRef.current;
    if (phaseRef.current === 'ready' && current) {
      const request = confirmRequest(latest.current.conversationId, current, 'cancel', []);
      if (request) void callConfirm(request);
    }
    close();
  }, [close]);

  const select = useCallback((range: MaskedRange): boolean => {
    const current = promptRef.current;
    if (!current || phaseRef.current !== 'ready') return false;
    const span = originalRangeFor(current, range);
    const next = span ? addPendingSpan(pendingRef.current, span) : undefined;
    if (!next) {
      setErrorKey(INVALID_SELECTION_KEY);
      return false;
    }
    pendingRef.current = next;
    setPending(next);
    setErrorKey(undefined);
    return true;
  }, []);

  const removePending = useCallback((index: number) => {
    pendingRef.current = removePendingSpan(pendingRef.current, index);
    setPending(pendingRef.current);
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const dialog =
    prompt && phase !== 'idle' ? (
      <SecurityConfirmDialog
        prompt={prompt}
        pending={pending}
        busy={phase === 'sending'}
        failed={phase === 'failed'}
        errorKey={errorKey}
        onChoose={choose}
        onSelect={select}
        onRemovePending={removePending}
        onDismiss={dismiss}
      />
    ) : null;

  return { handleSendError, dialog };
};
