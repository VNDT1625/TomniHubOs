/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import { Alert, Card, Divider, Input, Switch, Tag, Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { getApprovedWorkspaces, revokeApprovedWorkspace } from '@/renderer/components/workspace';
import NotActiveNotice from './components/NotActiveNotice';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import { FolderOpen } from 'lucide-react';

/**
 * 3.5 Privacy & Security (Bảo mật Hệ thống):
 * - Hộp cát thực thi (Sandbox Mode / YOLO Mode)
 * - Giám sát mạng Egress (Whitelist domain kết nối)
 * - Che giấu dữ liệu nhạy cảm (Secret Masking)
 * - Nhật ký kiểm toán (Audit Trail)
 */
const PrivacySecuritySettings: React.FC = () => {
  const { t } = useTranslation();
  const [yoloMode, setYoloMode] = useState(false);
  const [secretMasking, setSecretMasking] = useState(true);
  const [egressStrict, setEgressStrict] = useState(true);
  const [approvedWorkspaces, setApprovedWorkspaces] = useState(getApprovedWorkspaces);

    const [revoking, setRevoking] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const revokeLock = useRef(false);

  const revokeWorkspace = async (path: string): Promise<void> => {
    if (revokeLock.current) return;
    revokeLock.current = true;
    setRevoking(true);
    setRevokeFailed(false);
    try {
      // Do not present successful removal while Main still remembers the folder.
      // This UI record is not a capability grant; removing it never grants access.
      await ipcBridge.systemSettings.forgetRememberedWorkspace.invoke({ path });
      if (!revokeApprovedWorkspace(path)) throw new Error('WORKSPACE_LOCAL_REVOKE_FAILED');
      setApprovedWorkspaces(getApprovedWorkspaces());
    } catch {
      // Keep the row available to retry. Never recreate or broaden a grant.
      setRevokeFailed(true);
    } finally {
      revokeLock.current = false;
      setRevoking(false);
    }
  };

  return (
    <SettingsPageWrapper contentClassName='max-w-960px'>
      <div className='settings-security-layout'>
        <Card
          title={t('settings.privacySecuritySettings.workspaceAccessTitle')}
          bordered={false}
          className='settings-flat-section settings-security-access'
        >
          <div className='flex flex-col gap-10px'>
            <p className='text-12px text-t-tertiary m-0'>{t('settings.privacySecuritySettings.workspaceAccessDesc')}</p>
                        {revokeFailed && <Alert type='error' content={t('settings.privacySecuritySettings.revokeFailed', {defaultValue:'Could not remove the remembered folder. Please retry.'})} />}
            {approvedWorkspaces.length === 0 ? (
              <span className='text-12px text-t-tertiary'>
                {t('settings.privacySecuritySettings.workspaceAccessEmpty')}
              </span>
            ) : (
              <div
                className='settings-list-scroll'
                role='region'
                tabIndex={0}
                aria-label={t('settings.privacySecuritySettings.workspaceAccessTitle')}
              >
                {approvedWorkspaces.map((workspace) => (
                  <div key={workspace.path} className='settings-access-row'>
                    <FolderOpen size={17} aria-hidden='true' />
                    <code className='min-w-0 flex-1 truncate text-12px' title={workspace.path}>
                      {workspace.path}
                    </code>
                    <Button size='small' type='secondary' disabled={revoking} onClick={() => void revokeWorkspace(workspace.path)}>
                      {t('settings.revoke')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <NotActiveNotice detail={t('settings.notActive.privacy')} />
        <Card
          title={t('settings.privacySecuritySettings.sandboxTitle')}
          bordered={false}
          className='settings-flat-section'
        >
          <div className='flex flex-col gap-12px'>
            <div className='settings-preference-row'>
              <div>
                <strong className='text-13px text-t-primary'>
                  {t('settings.privacySecuritySettings.yoloModeTitle')}
                </strong>
                <p className='text-12px text-t-tertiary m-0'>{t('settings.privacySecuritySettings.yoloModeDesc')}</p>
                {yoloMode && (
                  <Tag color='red' size='small' className='mt-4px'>
                    {t('settings.privacySecuritySettings.yoloWarning')}
                  </Tag>
                )}
              </div>
              <Switch disabled checked={yoloMode} onChange={setYoloMode} />
            </div>
            <Divider className='!my-0' />
            <div className='settings-preference-row'>
              <div>
                <strong className='text-13px text-t-primary'>
                  {t('settings.privacySecuritySettings.secretMaskingTitle')}
                </strong>
                <p className='text-12px text-t-tertiary m-0'>
                  {t('settings.privacySecuritySettings.secretMaskingDesc')}
                </p>
              </div>
              <Switch disabled checked={secretMasking} onChange={setSecretMasking} />
            </div>
          </div>
        </Card>

        <Card
          title={t('settings.privacySecuritySettings.egressTitle')}
          bordered={false}
          className='settings-flat-section'
        >
          <div className='flex flex-col gap-12px'>
            <div className='settings-preference-row'>
              <div>
                <strong className='text-13px text-t-primary'>
                  {t('settings.privacySecuritySettings.egressStrictTitle')}
                </strong>
                <p className='text-12px text-t-tertiary m-0'>
                  {t('settings.privacySecuritySettings.egressStrictDesc')}
                </p>
              </div>
              <Switch disabled checked={egressStrict} onChange={setEgressStrict} />
            </div>
            <div className='settings-inset-panel mt-4px'>
              <span className='text-12px font-bold text-t-secondary block mb-8px'>
                {t('settings.privacySecuritySettings.allowedDomains')}
              </span>
              <div className='flex flex-wrap gap-6px'>
                <Tag color='green'>api.openai.com</Tag>
                <Tag color='green'>api.anthropic.com</Tag>
                <Tag color='green'>github.com</Tag>
                <Tag color='green'>*.supabase.co</Tag>
                <Tag color='arcoblue'>127.0.0.1 ({t('settings.privacySecuritySettings.loopback')})</Tag>
                <Tag color='arcoblue'>localhost</Tag>
              </div>
            </div>
          </div>
        </Card>

        <Card
          title={t('settings.privacySecuritySettings.auditTitle')}
          bordered={false}
          className='settings-flat-section'
        >
          <div className='settings-preference-row'>
            <p className='text-12px text-t-tertiary m-0'>{t('settings.privacySecuritySettings.auditDesc')}</p>
            <Button type='secondary' disabled>
              {t('settings.privacySecuritySettings.viewAuditLog')}
            </Button>
          </div>
        </Card>
      </div>
    </SettingsPageWrapper>
  );
};

export default PrivacySecuritySettings;
