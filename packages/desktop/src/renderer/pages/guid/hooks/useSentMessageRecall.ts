/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { WorkspaceReferenceAttachment } from '@/common/chat/workspaceReference';
import { emitter } from '@/renderer/utils/emitter';
import { Message } from '@arco-design/web-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** How long the composer offers to pull a just-sent message back. */
export const SENT_MESSAGE_RECALL_WINDOW_MS = 12_000;

export type SentMessageRecallDraft = {
  /** Raw composer text, before attachments are serialized into the sent message. */
  input: string;
  files: string[];
  workspaceReferences: WorkspaceReferenceAttachment[];
};

export type SentMessageRecallTarget = {
  conversationId: string;
  messageId: string;
  agentName: string;
  draft: SentMessageRecallDraft;
  sentAt: number;
};

export type ArmSentMessageRecallInput = Omit<SentMessageRecallTarget, 'sentAt'>;

type UseSentMessageRecallOptions = {
  onRestoreDraft: (draft: SentMessageRecallDraft) => void;
};

/**
 * Tracks the newest message the Home composer dispatched into an existing agent
 * conversation so it can be recalled. The window is intentionally short: once the
 * agent has answered, the turn is history and the main process refuses to retract it.
 */
export const useSentMessageRecall = ({ onRestoreDraft }: UseSentMessageRecallOptions) => {
  const { t } = useTranslation();
  const [target, setTarget] = useState<SentMessageRecallTarget | undefined>(undefined);
  const [isRecalling, setIsRecalling] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!target) {
      setSecondsLeft(0);
      return;
    }

    const tick = (): void => {
      const remaining = Math.max(0, Math.ceil((target.sentAt + SENT_MESSAGE_RECALL_WINDOW_MS - Date.now()) / 1_000));
      setSecondsLeft(remaining);
      if (remaining === 0) setTarget(undefined);
    };

    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [target]);

  const arm = useCallback((input: ArmSentMessageRecallInput) => {
    if (!input.conversationId || !input.messageId) return;
    if (
      input.draft.input.trim().length === 0 &&
      input.draft.files.length === 0 &&
      input.draft.workspaceReferences.length === 0
    ) {
      return;
    }
    setTarget({ ...input, sentAt: Date.now() });
  }, []);

  const dismiss = useCallback(() => {
    setTarget(undefined);
  }, []);

  const recall = useCallback(async (): Promise<void> => {
    if (!target || isRecalling) return;
    setIsRecalling(true);
    try {
      const result = await ipcBridge.conversation.recallTurn.invoke({
        conversation_id: target.conversationId,
        message_id: target.messageId,
      });
      // The draft always comes back, even when the archive keeps the turn: the user's
      // text is never lost just because the agent already answered.
      onRestoreDraft(target.draft);
      if (result?.ok) {
        emitter.emit('chat.history.refresh');
        Message.success(
          t('conversation.recall.restored', {
            defaultValue: 'Message recalled. Your draft is back in the composer.',
          })
        );
      } else {
        Message.info(
          t('conversation.recall.keptInHistory', {
            defaultValue: 'The agent already answered, so the message stays in the history. Your draft is back.',
          })
        );
      }
      setTarget(undefined);
    } catch (error) {
      console.error('[sent-message-recall] Failed to recall the sent message:', error);
      Message.error(
        t('conversation.recall.failed', {
          defaultValue: 'Could not recall the message. Try again in a moment.',
        })
      );
    } finally {
      setIsRecalling(false);
    }
  }, [isRecalling, onRestoreDraft, t, target]);

  return {
    target,
    secondsLeft,
    isRecalling,
    arm,
    dismiss,
    recall,
  };
};
