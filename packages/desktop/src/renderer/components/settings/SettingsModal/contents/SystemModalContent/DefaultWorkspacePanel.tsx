/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { workspaceFolderName } from '@/renderer/components/workspace/workspaceFolderName';
import { useDefaultWorkspace } from '@/renderer/hooks/system/useDefaultWorkspace';
import { Button, Message, Tooltip } from '@arco-design/web-react';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Settings control for the default workspace. New chats without a chosen folder start in the
 * remembered workspace, then this folder, then the built-in folder. Existing chats keep their own.
 */
const DefaultWorkspacePanel: React.FC = () => {
  const { t } = useTranslation();
  const { status, setStatus } = useDefaultWorkspace();
  const [busy, setBusy] = useState(false);

  const apply = useCallback(
    async (folder: string | null) => {
      setBusy(true);
      try {
        setStatus(await ipcBridge.systemSettings.setDefaultWorkspace.invoke({ path: folder }));
      } catch {
        Message.error(t('settings.defaultWorkspace.updateFailed'));
      } finally {
        setBusy(false);
      }
    },
    [setStatus, t]
  );

  const choose = useCallback(async () => {
    try {
      const paths = await ipcBridge.dialog.showOpen.invoke({
        defaultPath: status?.path,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (paths?.[0]) await apply(paths[0]);
    } catch {
      Message.error(t('settings.defaultWorkspace.updateFailed'));
    }
  }, [apply, status?.path, t]);

  const current = status?.path ?? '';
  const isBuiltin = status?.source === 'builtin';

  return (
        <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-12px' data-testid='default-workspace-panel' data-tomny-guide='settings.system.defaultWorkspace'>
      <div className='text-16px text-t-primary font-600'>{t('settings.defaultWorkspace.title')}</div>
      <div className='text-12px text-t-tertiary'>{t('settings.defaultWorkspace.desc')}</div>
      <div className='flex items-center justify-between gap-12px'>
        <Tooltip content={current} position='top'>
          <div className='flex-1 min-w-0 text-13px text-t-primary truncate' data-testid='default-workspace-path'>
            {current ? `${workspaceFolderName(current)} · ${current}` : ''}
            {isBuiltin && (
              <span className='text-12px text-t-tertiary'> ({t('settings.defaultWorkspace.builtin')})</span>
            )}
          </div>
        </Tooltip>
        <div className='flex-shrink-0 flex gap-8px'>
          <Button size='mini' loading={busy} onClick={() => void choose()}>
            {t('settings.defaultWorkspace.choose')}
          </Button>
          <Button size='mini' disabled={busy || !status?.configuredPath} onClick={() => void apply(null)}>
            {t('settings.defaultWorkspace.reset')}
          </Button>
        </div>
      </div>
      {status?.notice === 'configuredMissing' && (
        <div className='text-12px text-t-tertiary'>{t('settings.defaultWorkspace.configuredMissing')}</div>
      )}
    </div>
  );
};

export default DefaultWorkspacePanel;
