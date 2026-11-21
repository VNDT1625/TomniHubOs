/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import {
  isBlenderDataFolderFailure,
  type BlenderDataFolderErrorCode,
  type BlenderDataFolderStatus,
} from '@/common/integrations/connectors/blenderDataFolder';
import { Button } from '@arco-design/web-react';
import { useInstalledPackages } from '@/renderer/components/media/attachMenu/useInstalledPlugins';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** One literal key per code, so the i18n checker sees every string this panel can show. */
const ERROR_KEYS: Record<BlenderDataFolderErrorCode, string> = {
  DENIED: 'settings.blenderData.error.FAILED',
  INVALID_REQUEST: 'settings.blenderData.error.FAILED',
  FAILED: 'settings.blenderData.error.FAILED',
  INVALID_PATH: 'settings.blenderData.error.INVALID_PATH',
  NOT_ABSOLUTE: 'settings.blenderData.error.NOT_ABSOLUTE',
  NETWORK_PATH: 'settings.blenderData.error.NETWORK_PATH',
  DRIVE_ROOT: 'settings.blenderData.error.DRIVE_ROOT',
  TOO_LONG: 'settings.blenderData.error.TOO_LONG',
  PROTECTED_LOCATION: 'settings.blenderData.error.PROTECTED_LOCATION',
  NOT_FOUND: 'settings.blenderData.error.NOT_FOUND',
  NOT_A_DIRECTORY: 'settings.blenderData.error.NOT_A_DIRECTORY',
  NOT_WRITABLE: 'settings.blenderData.error.NOT_WRITABLE',
  UNRESOLVABLE: 'settings.blenderData.error.UNRESOLVABLE',
  LAYOUT_FAILED: 'settings.blenderData.error.LAYOUT_FAILED',
};

/**
 * Settings control for the folder the Blender agent may read and write (design 3.9). The person picks a folder in the
 * system dialog; Main validates it again, creates the sub-folders and answers with the folder now in force. Changing
 * it never moves or deletes files in the old folder, and the panel says so.
 */
const BlenderDataFolderPanel: React.FC = () => {
  const { t } = useTranslation();
  const api = window.electronAPI?.blenderDataFolder;
  const installedPackages = useInstalledPackages();
  const isBlenderInstalled = installedPackages.some((pkg) => pkg.packageId === 'com.tomni.connector.blender');
  const [status, setStatus] = useState<BlenderDataFolderStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<BlenderDataFolderErrorCode>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [previousPath, setPreviousPath] = useState<string>();

  useEffect(() => {
    // No bridge I/O when the relevant package is absent or has just been removed.
    if (!api || !isBlenderInstalled) return;
    let active = true;
    api
      ?.get()
      .then((result) => {
        if (!active) return;
        if (isBlenderDataFolderFailure(result)) setLoadFailed(true);
        else setStatus(result.data);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, isBlenderInstalled]);

  const apply = useCallback(
    async (folder: string | null) => {
      if (!api) return;
      setBusy(true);
      setError(undefined);
      try {
        const result = await api.set({ path: folder });
        if (isBlenderDataFolderFailure(result)) {
          setError(result.error);
        } else {
          setStatus(result.data.status);
          setPreviousPath(result.data.previousPath);
        }
      } catch {
        setError('FAILED');
      } finally {
        setBusy(false);
      }
    },
    [api]
  );

  const choose = useCallback(async () => {
    try {
      const paths = await ipcBridge.dialog.showOpen.invoke({
        defaultPath: status?.path,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (paths?.[0]) await apply(paths[0]);
    } catch {
      setError('FAILED');
    }
  }, [apply, status?.path]);

  // Keep the System page uncluttered until the Blender package is actually installed.
  if (!api || !isBlenderInstalled) return null;

  return (
    <div className='blender-data-folder' data-testid='blender-data-folder-panel'>
      <div className='blender-data-folder__title'>{t('settings.blenderData.title')}</div>
      <p className='blender-data-folder__desc'>{t('settings.blenderData.desc')}</p>
      <div className='blender-data-folder__row'>
        <div className='blender-data-folder__path' title={status?.path} data-testid='blender-data-folder-path'>
          {status?.path ?? ''}
          {status && (
            <span className='blender-data-folder__source'>
              {status.source === 'custom'
                ? t('settings.blenderData.source.custom')
                : status.source === 'fallback'
                  ? t('settings.blenderData.source.fallback')
                  : t('settings.blenderData.source.default')}
            </span>
          )}
        </div>
        <div className='blender-data-folder__actions'>
          <Button size='mini' loading={busy} disabled={!status} onClick={() => void choose()}>
            {t('settings.blenderData.choose')}
          </Button>
          <Button size='mini' disabled={busy || !status?.configuredPath} onClick={() => void apply(null)}>
            {t('settings.blenderData.reset')}
          </Button>
        </div>
      </div>
      {status?.notice === 'configuredInvalid' && (
        <p className='blender-data-folder__note'>{t('settings.blenderData.notice.configuredInvalid')}</p>
      )}
      {status?.notice === 'defaultUnavailable' && (
        <p className='blender-data-folder__note'>{t('settings.blenderData.notice.defaultUnavailable')}</p>
      )}
      {previousPath && (
        <p className='blender-data-folder__note' data-testid='blender-data-folder-moved'>
          {t('settings.blenderData.moved', { path: previousPath })}
        </p>
      )}
      {loadFailed && (
        <p className='blender-data-folder__error' role='alert' data-testid='blender-data-folder-load-error'>
          {t('settings.blenderData.loadFailed')}
        </p>
      )}
      {error && (
        <p className='blender-data-folder__error' role='alert' data-testid='blender-data-folder-error'>
          {t(ERROR_KEYS[error])}
        </p>
      )}
    </div>
  );
};

export default BlenderDataFolderPanel;
