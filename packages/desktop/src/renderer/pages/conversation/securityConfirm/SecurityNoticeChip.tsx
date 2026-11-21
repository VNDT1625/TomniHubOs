/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Modal } from '@arco-design/web-react';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { SessionPlaceholderTable } from '@/renderer/pages/guid/HubHome/memory/sessionPlaceholders/SessionPlaceholderTable';
import { summarizeNotices, type NoticeSummary } from './securityConfirmModel';

type SecurityNoticeChipProps = {
  conversationId: string;
  /** Bumped by the send box after each send, so the notice reads the run that just finished. */
  version: number;
};

/**
 * Non-blocking notice under the conversation: how many values the last send masked, with a button that opens the
 * session secrets table. Counts only; the chip never shows a value.
 */
export const SecurityNoticeChip: React.FC<SecurityNoticeChipProps> = ({ conversationId, version }) => {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<NoticeSummary | undefined>(undefined);
  const [tableOpen, setTableOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    ipcBridge.conversation.getPipelineLastRun
      .invoke({ conversation_id: conversationId })
      .then((trace) => {
        if (alive) setSummary(summarizeNotices(trace));
      })
      .catch(() => {
        if (alive) setSummary(undefined);
      });
    return () => {
      alive = false;
    };
  }, [conversationId, version]);

  if (!summary || (summary.maskedSpans === 0 && summary.lowEntropyValues === 0 && summary.dropped === 0)) {
    return null;
  }

  return (
    <div className='security-notice' role='status'>
      {summary.maskedSpans > 0 && (
        <Button size='small' className='security-notice-chip' onClick={() => setTableOpen(true)}>
          {t('conversation.securityNotice.masked', { count: summary.maskedSpans })}
        </Button>
      )}
      {summary.lowEntropyValues > 0 && (
        <span className='security-notice-note'>
          {t('conversation.securityNotice.lowEntropy', { count: summary.lowEntropyValues })}
        </span>
      )}
      {summary.dropped > 0 && <span className='security-notice-note'>{t('conversation.securityNotice.dropped')}</span>}
      {tableOpen && (
        <Modal
          visible
          title={t('guid.hubHome.secrets.placeholder.title')}
          onCancel={() => setTableOpen(false)}
          footer={null}
          className='security-notice-modal'
        >
          <SessionPlaceholderTable conversationId={conversationId} />
        </Modal>
      )}
    </div>
  );
};
