/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Modal } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  SecurityConfirmChoiceId,
  SecurityConfirmReason,
  SecurityConfirmSpan,
} from '@/common/security/securityConfirmContract';
import { displayPieces, TYPE_LABEL_KEYS, type ConfirmPrompt, type MaskedRange } from './securityConfirmModel';

/** Notice keys, one per reason. A raw reason code never reaches the person. */
const REASON_KEYS = {
  financial_transfer: 'conversation.securityConfirm.reason.financial_transfer',
  secret_egress_third_party: 'conversation.securityConfirm.reason.secret_egress_third_party',
  destructive_action: 'conversation.securityConfirm.reason.destructive_action',
  injection_paraphrase: 'conversation.securityConfirm.reason.injection_paraphrase',
} as const satisfies Record<SecurityConfirmReason, string>;

const CHOICE_KEYS = {
  send_masked: 'conversation.securityConfirm.choice.sendMasked',
  edit_spans: 'conversation.securityConfirm.choice.editSpans',
  cancel: 'conversation.securityConfirm.choice.cancel',
} as const satisfies Record<SecurityConfirmChoiceId, string>;

export type SecurityConfirmDialogProps = Readonly<{
  prompt: ConfirmPrompt;
  /** Spans the person marked in this dialog, in original offsets. They are never shown as text. */
  pending: readonly SecurityConfirmSpan[];
  /** A choice is on its way to Main. */
  busy: boolean;
  /** Main ended the hold with an error: only closing is left. */
  failed: boolean;
  /** Notice key of the last error, shown inline. */
  errorKey?: string;
  onChoose: (choice: SecurityConfirmChoiceId) => void;
  /** Adds a selection of the masked preview. Returns false when the selection cannot be marked. */
  onSelect: (range: MaskedRange) => boolean;
  onRemovePending: (index: number) => void;
  /** Closing the dialog is a cancel: the held send is dropped and the draft stays in the box. */
  onDismiss: () => void;
}>;

/** The masked-text range of the current DOM selection inside `root`, or undefined when it is not a text selection. */
export const maskedRangeFromSelection = (root: HTMLElement): MaskedRange | undefined => {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return undefined;
  const anchor = maskedOffsetOf(root, selection.anchorNode, selection.anchorOffset);
  const focus = maskedOffsetOf(root, selection.focusNode, selection.focusOffset);
  if (anchor === undefined || focus === undefined) return undefined;
  return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
};

const maskedOffsetOf = (root: HTMLElement, node: Node | null, offset: number): number | undefined => {
  if (!node || !root.contains(node)) return undefined;
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);
  const piece = element?.closest<HTMLElement>('[data-mstart]');
  if (!piece || !root.contains(piece)) return undefined;
  const base = Number(piece.dataset.mstart);
  if (!Number.isSafeInteger(base)) return undefined;
  return base + (node.nodeType === Node.TEXT_NODE ? offset : 0);
};

/**
 * The held send's confirmation. It shows the reason, the masked preview as chips and text, and the wire choices. It
 * never receives a raw value: the only text it draws is the masked preview and the marks the person adds here.
 */
export const SecurityConfirmDialog: React.FC<SecurityConfirmDialogProps> = ({
  prompt,
  pending,
  busy,
  failed,
  errorKey,
  onChoose,
  onSelect,
  onRemovePending,
  onDismiss,
}) => {
  const { t } = useTranslation();
  const [candidate, setCandidate] = useState<MaskedRange | undefined>(undefined);
  const [previewNode, setPreviewNode] = useState<HTMLElement | null>(null);
  const has = (choice: SecurityConfirmChoiceId) => prompt.choices.includes(choice) && !failed;
  const pieces = displayPieces(prompt, pending);

  const captureSelection = () => {
    setCandidate(previewNode ? maskedRangeFromSelection(previewNode) : undefined);
  };

  const markSelection = () => {
    if (!candidate) return;
    onSelect(candidate);
    setCandidate(undefined);
    if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges();
  };

  return (
    <Modal
      visible
      title={t('conversation.securityConfirm.title')}
      onCancel={busy ? undefined : onDismiss}
      footer={null}
      maskClosable={false}
      className='security-confirm-modal'
    >
      <p className='security-confirm-reason' data-testid='security-confirm-reason'>
        {t(REASON_KEYS[prompt.reason])}
      </p>
      <p className='security-confirm-hint'>{t('conversation.securityConfirm.hint')}</p>
      <div
        ref={setPreviewNode}
        className='security-confirm-preview'
        role='group'
        aria-label={t('conversation.securityConfirm.previewLabel')}
        data-testid='security-confirm-preview'
        onMouseUp={prompt.canEdit ? captureSelection : undefined}
        onKeyUp={prompt.canEdit ? captureSelection : undefined}
      >
        {pieces.map((piece) => {
          if (piece.kind === 'text') {
            return (
              <span key={`t${piece.maskedStart}`} data-mstart={piece.maskedStart}>
                {piece.text}
              </span>
            );
          }
          if (piece.kind === 'pending') {
            return (
              <span key={piece.key} className='security-chip security-chip--pending'>
                {t('conversation.securityConfirm.pendingChip', { index: piece.index + 1 })}
              </span>
            );
          }
          const typeKey = TYPE_LABEL_KEYS[piece.type as keyof typeof TYPE_LABEL_KEYS] ?? TYPE_LABEL_KEYS.other;
          return (
            <span key={piece.key} className='security-chip' data-testid='security-confirm-chip'>
              {t('conversation.securityConfirm.secretChip', { label: `secret_${piece.n}`, type: t(typeKey) })}
            </span>
          );
        })}
      </div>
      {prompt.canEdit && !failed && (
        <div className='security-confirm-edit'>
          <p className='security-confirm-select-hint'>{t('conversation.securityConfirm.selectHint')}</p>
          <Button size='small' disabled={busy || !candidate} onClick={markSelection}>
            {t('conversation.securityConfirm.markSelection')}
          </Button>
          {pending.length > 0 && (
            <ul className='security-confirm-pending' aria-label={t('conversation.securityConfirm.markSelection')}>
              {pending.map((span, index) => (
                <li key={`${span.start}-${span.end}`}>
                  <span className='security-chip security-chip--pending'>
                    {t('conversation.securityConfirm.pendingChip', { index: index + 1 })}
                  </span>
                  <Button
                    size='mini'
                    type='text'
                    disabled={busy}
                    aria-label={t('conversation.securityConfirm.removePending', { index: index + 1 })}
                    onClick={() => onRemovePending(index)}
                  >
                    ×
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {errorKey && (
        <p role='alert' className='security-confirm-error' data-testid='security-confirm-error'>
          {t(errorKey)}
        </p>
      )}
      <div className='security-confirm-actions'>
        {failed ? (
          <Button type='primary' onClick={onDismiss}>
            {t('conversation.securityConfirm.close')}
          </Button>
        ) : (
          <>
            {has('cancel') && (
              <Button disabled={busy} onClick={() => onChoose('cancel')}>
                {t(CHOICE_KEYS.cancel)}
              </Button>
            )}
            {has('edit_spans') && prompt.canEdit && (
              <Button disabled={busy || pending.length === 0} onClick={() => onChoose('edit_spans')}>
                {t(CHOICE_KEYS.edit_spans)}
              </Button>
            )}
            {has('send_masked') && (
              <Button type='primary' disabled={busy} onClick={() => onChoose('send_masked')}>
                {t(CHOICE_KEYS.send_masked)}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};
