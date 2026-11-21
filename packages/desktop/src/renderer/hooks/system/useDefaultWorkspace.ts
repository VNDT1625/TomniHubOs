/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { DefaultWorkspaceStatus } from '@/common/config/storage';
import { workspaceFolderName } from '@/renderer/components/workspace/workspaceFolderName';
import { Message } from '@arco-design/web-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type DefaultWorkspaceState = {
  status: DefaultWorkspaceStatus | undefined;
  setStatus: (next: DefaultWorkspaceStatus) => void;
};

type UseDefaultWorkspaceOptions = {
  /** Shows a one-time notice when main reports that a stale folder was skipped. */
  notify?: boolean;
};

/**
 * Current default workspace for new chats. Main owns the resolution; this hook only reads it and
 * follows the change events main emits when a remembered or configured folder disappears.
 */
export const useDefaultWorkspace = ({ notify = false }: UseDefaultWorkspaceOptions = {}): DefaultWorkspaceState => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DefaultWorkspaceStatus>();

  useEffect(() => {
    let active = true;
    ipcBridge.systemSettings.getDefaultWorkspace
      .invoke()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {});
    const unsubscribe = ipcBridge.systemSettings.defaultWorkspaceChanged.on((next) => {
      if (!active) return;
      setStatus(next);
      if (!notify || !next.notice) return;
      const name = next.missingPath ? workspaceFolderName(next.missingPath) : undefined;
      if (next.notice === 'configuredMissing') {
        Message.info(t('settings.defaultWorkspace.configuredMissing'));
      } else if (name) {
        Message.info(t('settings.defaultWorkspace.rememberedMissing', { name }));
      } else {
        Message.info(t('settings.defaultWorkspace.rememberedMissingUnnamed'));
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [notify, t]);

  return { status, setStatus };
};
