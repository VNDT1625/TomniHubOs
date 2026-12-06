import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ChatExecutionTarget } from '@/renderer/utils/chat/executionTarget';
import styles from './composerControls.module.css';

export default function ExecutionTargetSwitch({ value, disabled, onChange }: {
  value: ChatExecutionTarget;
  disabled?: boolean;
  onChange: (v: ChatExecutionTarget) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role='group' aria-label={t('conversation.executionTarget.label', { defaultValue: 'Execution environment' })}
      className={styles.targetSwitch} data-testid='chat-execution-target'>
      {(['local', 'workspace'] as const).map(target => (
        <Tooltip key={target} content={t('conversation.executionTarget.' + (target === 'local' ? 'localHint' : 'workspaceHint'), { defaultValue: target === 'local' ? 'Personal computer' : 'Cloud Workspace · Credit quote before allocating compute' })}>
          <Button type='text' size='mini' className={styles.targetButton} disabled={disabled}
            aria-pressed={value === target} onClick={() => onChange(target)} data-testid={'chat-execution-' + target}
            icon={<svg className={styles.targetIcon} viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
              {target === 'local' ? <><rect x='3' y='4' width='18' height='13' rx='2'/><path d='M12 17v4m-4 0h8'/></> : <path d='M6 18a4 4 0 0 1-.5-8 6.5 6.5 0 0 1 12.4-1.3A4.8 4.8 0 0 1 18 18Z'/>}
            </svg>}>
            {target === 'local' ? 'Local' : 'Cloud'}
          </Button>
        </Tooltip>
      ))}
    </div>
  );
}
