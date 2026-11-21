/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Popconfirm, Tooltip } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SESSION_PLACEHOLDER_LABEL_PATTERN,
  type SessionPlaceholderError,
  type SessionPlaceholderView,
} from '@/common/security/sessionPlaceholderContract';
import { TYPE_LABEL_KEYS } from '@/renderer/pages/conversation/securityConfirm/securityConfirmModel';
import { useSessionPlaceholders } from './useSessionPlaceholders';

type SessionPlaceholderTableProps = {
  /** The conversation whose placeholders are listed. Null lists nothing. */
  conversationId: string | null;
};

/** Labels that cannot be saved. The bridge checks the same rule; this check only gives instant feedback. */
const LABEL_LIMIT = 40;

/**
 * The placeholders of one conversation as a table: name, type and state. Values are never in this table or in its
 * data. "Save to vault" and reveal are shown disabled until the Local Key Vault exists.
 */
export const SessionPlaceholderTable: React.FC<SessionPlaceholderTableProps> = ({ conversationId }) => {
  const { t } = useTranslation();
  const table = useSessionPlaceholders(conversationId);
  const [editing, setEditing] = useState<{ n: number; draft: string } | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const visible = table.items;
  const actionFailed = (error: SessionPlaceholderError | undefined) => {
    if (error === undefined) return;
    setNotice(t('guid.hubHome.secrets.placeholder.actionError'));
  };

  const saveRename = async (n: number, draft: string) => {
    const label = draft.trim();
    if (!SESSION_PLACEHOLDER_LABEL_PATTERN.test(label) || label.length > LABEL_LIMIT) {
      setNotice(t('guid.hubHome.secrets.placeholder.renameInvalid'));
      return;
    }
    const failure = await table.rename(n, label);
    if (failure === undefined) {
      setEditing(undefined);
      setNotice(undefined);
    } else {
      setNotice(t('guid.hubHome.secrets.placeholder.actionError'));
    }
  };

  return (
    <section className='session-placeholders' aria-label={t('guid.hubHome.secrets.placeholder.title')}>
      <p className='session-placeholders-hint'>{t('guid.hubHome.secrets.placeholder.hint')}</p>
      {table.loadError !== undefined && (
        <p role='alert' className='session-placeholders-notice'>
          {t('guid.hubHome.secrets.placeholder.loadError')}
        </p>
      )}
      {notice !== undefined && (
        <p role='alert' className='session-placeholders-notice' data-testid='session-placeholders-notice'>
          {notice}
        </p>
      )}
      {!table.loading && table.loadError === undefined && visible.length === 0 && (
        <p className='session-placeholders-empty'>{t('guid.hubHome.secrets.placeholder.empty')}</p>
      )}
      {visible.length > 0 && (
        <table className='session-placeholders-table'>
          <thead>
            <tr>
              <th scope='col'>{t('guid.hubHome.secrets.placeholder.colName')}</th>
              <th scope='col'>{t('guid.hubHome.secrets.placeholder.colType')}</th>
              <th scope='col'>{t('guid.hubHome.secrets.placeholder.colState')}</th>
              <th scope='col'>{t('guid.hubHome.secrets.placeholder.colActions')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item: SessionPlaceholderView) => {
              const isEditing = editing?.n === item.n;
              const live = item.state === 'masked';
              return (
                <tr key={item.n} data-testid='session-placeholder-row'>
                  <td>
                    {isEditing ? (
                      <Input
                        size='small'
                        aria-label={t('guid.hubHome.secrets.placeholder.renameLabel')}
                        maxLength={LABEL_LIMIT}
                        value={editing.draft}
                        onChange={(value) => setEditing({ n: item.n, draft: value })}
                        onPressEnter={() => void saveRename(item.n, editing.draft)}
                      />
                    ) : (
                      <code>{item.label}</code>
                    )}
                  </td>
                  <td>{t(TYPE_LABEL_KEYS[item.type] ?? TYPE_LABEL_KEYS.other)}</td>
                  <td>
                    {t(
                      live
                        ? 'guid.hubHome.secrets.placeholder.stateMasked'
                        : 'guid.hubHome.secrets.placeholder.stateForgotten'
                    )}
                  </td>
                  <td className='session-placeholders-actions'>
                    {live && isEditing && (
                      <>
                        <Button size='mini' type='primary' onClick={() => void saveRename(item.n, editing.draft)}>
                          {t('guid.hubHome.secrets.placeholder.renameSave')}
                        </Button>
                        <Button size='mini' onClick={() => setEditing(undefined)}>
                          {t('guid.hubHome.secrets.cancel')}
                        </Button>
                      </>
                    )}
                    {live && !isEditing && (
                      <>
                        <Button size='mini' onClick={() => setEditing({ n: item.n, draft: item.label })}>
                          {t('guid.hubHome.secrets.placeholder.rename')}
                        </Button>
                        <Popconfirm
                          title={t('guid.hubHome.secrets.placeholder.confirmForget')}
                          onOk={async () => {
                            actionFailed(await table.forget(item.n));
                          }}
                        >
                          <Button size='mini' status='danger'>
                            {t('guid.hubHome.secrets.placeholder.forget')}
                          </Button>
                        </Popconfirm>
                        <Tooltip content={t('guid.hubHome.secrets.placeholder.saveToVaultDisabled')}>
                          <span className='session-placeholders-locked'>
                            <Button size='mini' disabled>
                              {t('guid.hubHome.secrets.placeholder.saveToVault')}
                            </Button>
                          </span>
                        </Tooltip>
                        <Tooltip content={t('guid.hubHome.secrets.placeholder.revealDisabled')}>
                          <span className='session-placeholders-locked'>
                            <Button size='mini' disabled>
                              {t('guid.hubHome.secrets.placeholder.reveal')}
                            </Button>
                          </span>
                        </Tooltip>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
};
