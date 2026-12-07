/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IMessageThinking } from '@/common/chat/chatLib';
import { Spin, Tooltip } from '@arco-design/web-react';
import { Brain, Check, Copy, Right } from '@icon-park/react';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import MarkdownView from '@renderer/components/Markdown';
import { copyText } from '@/renderer/utils/ui/clipboard';
import styles from './MessageThinking.module.css';

const MessageThinking: React.FC<{ message: IMessageThinking }> = ({ message }) => {
  const { t } = useTranslation();

  const formatDuration = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const sUnit = t('common.unit.second_short', { defaultValue: 's' });
    const mUnit = t('common.unit.minute_short', { defaultValue: 'm' });

    if (seconds < 60) return `${seconds}${sUnit}`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}${mUnit} ${remaining}${sUnit}`;
  };

  const formatElapsedTime = (seconds: number): string => {
    const sUnit = t('common.unit.second_short', { defaultValue: 's' });
    const mUnit = t('common.unit.minute_short', { defaultValue: 'm' });

    if (seconds < 60) return `${seconds}${sUnit}`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}${mUnit} ${remaining}${sUnit}`;
  };

  const { content: text, status, subject } = message.content;
  const duration = message.content.duration ?? (message.content as { duration_ms?: number }).duration_ms;
  const isDone = status === 'done';
  const [expanded, setExpanded] = useState(!isDone);
  const userToggledRef = useRef(false);
  const [copied, setCopied] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(() => {
    const initialStartedAt = message.created_at ?? Date.now();
    return isDone ? 0 : Math.max(0, Math.floor((Date.now() - initialStartedAt) / 1000));
  });
  const startTimeRef = useRef<number | null>(null);
  const activeMsgIdRef = useRef(message.msg_id);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Auto-collapse when status changes to done ONLY if user hasn't explicitly toggled
  useEffect(() => {
    if (isDone && !userToggledRef.current) {
      setExpanded(false);
    }
  }, [isDone]);

  // Elapsed timer for active thinking
  useEffect(() => {
    if (isDone) return;

    if (activeMsgIdRef.current !== message.msg_id || startTimeRef.current === null) {
      activeMsgIdRef.current = message.msg_id;
      startTimeRef.current = message.created_at ?? Date.now();
    }
    const updateElapsed = (): void => {
      if (startTimeRef.current === null) return;
      setElapsedTime(Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000)));
    };
    updateElapsed();
    const timer = setInterval(() => {
      updateElapsed();
    }, 1000);

    return () => clearInterval(timer);
  }, [isDone, message.created_at, message.msg_id]);

  // Auto-scroll to bottom during streaming
  useEffect(() => {
    if (!isDone && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [text, isDone, expanded]);

  const handleToggle = () => {
    userToggledRef.current = true;
    setExpanded((v) => !v);
  };

  const handleToggleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handleToggle();
  };

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!text) return;
    copyText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const summaryText = isDone
    ? `${t('conversation.thinking.complete', { defaultValue: 'Thought complete' })} · ${formatDuration(duration || 0)}`
    : `${subject || t('conversation.thinking.label', { defaultValue: 'Thinking...' })} · ${formatElapsedTime(elapsedTime)}`;

  if (!text && isDone) {
    return null;
  }

  return (
    <div className={styles.container}>
      <div
        className={styles.header}
        role='button'
        tabIndex={0}
        aria-expanded={expanded}
        aria-controls={`thinking-${message.id}`}
        onClick={handleToggle}
        onKeyDown={handleToggleKeyDown}
      >
        <span className={styles.headerIcon}>{!isDone ? <Spin size={12} /> : <Brain theme='outline' size='14' />}</span>
        <span className={styles.summary}>{summaryText}</span>
        <span className={`${styles.arrow} ${expanded ? styles.arrowExpanded : ''}`}>
          <Right theme='outline' size='12' />
        </span>
        {expanded && text ? (
          <Tooltip
            content={
              copied ? t('common.copied', { defaultValue: 'Copied!' }) : t('common.copy', { defaultValue: 'Copy' })
            }
          >
            <button type='button' className={styles.copyBtn} onClick={handleCopy} aria-label='Copy thinking'>
              {copied ? <Check theme='outline' size='12' /> : <Copy theme='outline' size='12' />}
            </button>
          </Tooltip>
        ) : null}
      </div>
      <div
        id={`thinking-${message.id}`}
        ref={bodyRef}
        className={`${styles.bodyWrapper} ${expanded ? styles.bodyExpanded : styles.bodyCollapsed}`}
      >
        <div className={styles.body}>
          <MarkdownView>{text}</MarkdownView>
        </div>
      </div>
    </div>
  );
};

export default MessageThinking;
