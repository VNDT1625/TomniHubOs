/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button } from '@arco-design/web-react';
import { Undo } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';

type SentMessageRecallBarProps = {
  agentName: string;
  secondsLeft: number;
  busy: boolean;
  onRecall: () => void;
  onDismiss: () => void;
};

/**
 * Sits directly above the Home composer for a short window after a send. It is the
 * only surface that can retract a message the agent already received.
 */
const SentMessageRecallBar: React.FC<SentMessageRecallBarProps> = ({
  agentName,
  secondsLeft,
  busy,
  onRecall,
  onDismiss,
}) => {
  const { t } = useTranslation();
  const name = agentName.trim();

  return (
    <div className='guid-recall-bar' role='status' aria-live='polite' data-testid='guid-recall-bar'>
      <span className='guid-recall-bar__icon' aria-hidden='true'>
        <Undo theme='outline' size={16} fill='currentColor' />
      </span>
      <span className='guid-recall-bar__text'>
        {name
          ? t('conversation.recall.sentToAgent', { name, defaultValue: 'Sent to {{name}}' })
          : t('conversation.recall.sent', { defaultValue: 'Message sent' })}
      </span>
      <span className='guid-recall-bar__countdown' aria-hidden='true'>
        {secondsLeft}s
      </span>
      <Button
        size='mini'
        type='text'
        className='guid-recall-bar__undo'
        loading={busy}
        onClick={onRecall}
        data-testid='guid-recall-undo'
      >
        {t('conversation.recall.undo', { defaultValue: 'Undo' })}
      </Button>
      <button
        type='button'
        className='guid-recall-bar__dismiss'
        onClick={onDismiss}
        aria-label={t('conversation.recall.dismiss', { defaultValue: 'Dismiss' })}
        data-testid='guid-recall-dismiss'
      >
        ×
      </button>
    </div>
  );
};

export default SentMessageRecallBar;
