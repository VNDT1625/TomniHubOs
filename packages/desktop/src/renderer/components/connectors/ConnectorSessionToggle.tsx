/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The per-chat "Allow scripts" switch of connectors that can run code (docs/platform/connectors-design.md 4.6).
 * It is off whenever a chat opens and lives in Main's memory only, so it ends with the app. Turning it on does not
 * approve anything: every script still asks for the person's approval, and a scheduled task can never run one.
 * Without a connector that declares a code tool, nothing is rendered. Styling lives in tomni-ui.css.
 */

import { Switch } from '@arco-design/web-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectorListItem } from '@/common/packages/adapter/connectorSetup';

const K = 'guid.hubHome.connectors.';

type Props = Readonly<{ conversationId: string }>;
type Entry = ConnectorListItem & { allowed: boolean };

export const ConnectorSessionToggle: React.FC<Props> = ({ conversationId }) => {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string>();

  const load = useCallback(async (): Promise<void> => {
    const api = window.electronAPI?.connectors;
    if (!api) return;
    try {
      const listed = await api.list();
      if (listed.ok === false) return;
      const codeCapable = listed.data.filter((item) => item.hasCodeExecution);
      const states = await Promise.all(
        codeCapable.map((item) =>
          api.getSessionScripts({ conversationId, packageId: item.packageId, connectionId: item.connectionId })
        )
      );
      setEntries(
        codeCapable.map((item, index) => {
          const state = states[index];
          return { ...item, allowed: state?.ok === true ? state.data.allowed : false };
        })
      );
    } catch {
      setEntries([]);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
    const refresh = (): void => void load();
    window.addEventListener('focus', refresh);
    window.addEventListener('tomni-packages-changed', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('tomni-packages-changed', refresh);
    };
  }, [load]);

  const change = async (item: Entry, allowed: boolean): Promise<void> => {
    const result = await window.electronAPI?.connectors?.setSessionScripts({
      conversationId,
      packageId: item.packageId,
      connectionId: item.connectionId,
      allowed,
    });
    if (result?.ok === true) {
      setError(undefined);
      setEntries((current) =>
        current.map((entry) =>
          entry.packageId === item.packageId && entry.connectionId === item.connectionId
            ? { ...entry, allowed: result.data.allowed }
            : entry
        )
      );
    } else {
      setError(t(K + 'session.failed', { code: result?.ok === false ? result.error : 'FAILED' }));
    }
  };

  if (entries.length === 0) return null;
  return (
    <div className='connector-session' data-testid='connector-session-toggle'>
      {entries.map((item) => (
        <label
          className='connector-session__row'
          key={`${item.packageId}:${item.connectionId}`}
          title={t(K + 'session.hint')}
        >
          <Switch
            size='small'
            checked={item.allowed}
            onChange={(value) => void change(item, value)}
            aria-label={`${t(K + 'session.label')} (${item.title})`}
          />
          <span className='connector-session__label'>
            {t(K + 'session.label')} - {item.title}
          </span>
        </label>
      ))}
      {error === undefined ? null : (
        <span className='connector-session__error' role='status'>
          {error}
        </span>
      )}
    </div>
  );
};
