/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Card, Divider, Input, Modal, Switch, Tag, Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { configService } from '@/common/config/configService';
import {
  MAX_EGRESS_ALLOWED_DOMAINS,
  normalizeEgressDomain,
  resolveEgressPolicy,
  SECURITY_EGRESS_ALLOWED_DOMAINS_KEY,
  SECURITY_EGRESS_STRICT_KEY,
  SECURITY_SECRET_MASKING_KEY,
  SECURITY_YOLO_MODE_KEY,
  type EgressPolicy,
} from '@/common/security/egressPolicy';
import { getApprovedWorkspaces, revokeApprovedWorkspace } from '@/renderer/components/workspace';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import { FolderOpen } from 'lucide-react';

/**
 * 3.5 Privacy & Security (Bảo mật Hệ thống):
 * - Hộp cát thực thi (Sandbox Mode / YOLO Mode)
 * - Giám sát mạng Egress (Whitelist domain kết nối)
 * - Che giấu dữ liệu nhạy cảm (Secret Masking)
 * - Nhật ký kiểm toán (Audit Trail)
 */
export type DomainAddResult =
  | { ok: true; domains: string[] }
  | { ok: false; reason: 'invalid' | 'duplicate' | 'limit' };

/** Validate and append one allowlist entry without mutating the current list. */
export const applyDomainAdd = (current: readonly string[], input: string): DomainAddResult => {
  const domain = normalizeEgressDomain(input);
  if (domain === undefined) return { ok: false, reason: 'invalid' };
  if (current.includes(domain)) return { ok: false, reason: 'duplicate' };
  if (current.length >= MAX_EGRESS_ALLOWED_DOMAINS) return { ok: false, reason: 'limit' };
  return { ok: true, domains: [...current, domain] };
};

type DangerousToggle = 'yolo' | 'masking' | 'strict';

const PrivacySecuritySettings: React.FC = () => {
  const { t } = useTranslation();
  const [policy, setPolicy] = useState<EgressPolicy | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingDanger, setPendingDanger] = useState<DangerousToggle | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState<'invalid' | 'duplicate' | 'limit' | null>(null);
  const lock = useRef(false);
  const mounted = useRef(false);
  const [approvedWorkspaces, setApprovedWorkspaces] = useState(getApprovedWorkspaces);

  const readPolicy = async (): Promise<EgressPolicy> => {
    const [egressStrict, egressAllowedDomains, secretMasking, yoloMode] = await Promise.all([
      configService.refresh(SECURITY_EGRESS_STRICT_KEY),
      configService.refresh(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY),
      configService.refresh(SECURITY_SECRET_MASKING_KEY),
      configService.refresh(SECURITY_YOLO_MODE_KEY),
    ]);
    return resolveEgressPolicy({ egressStrict, egressAllowedDomains, secretMasking, yoloMode });
  };

  const reload = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLoadFailed(false);
    try {
      await configService.whenReady();
      const actual = await readPolicy();
      if (mounted.current) setPolicy(actual);
    } catch {
      if (mounted.current) {
        setPolicy(undefined);
        setLoadFailed(true);
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
    };
  }, []);

  const savePatch = async (patch: Partial<EgressPolicy>): Promise<boolean> => {
    if (lock.current || policy === undefined) return false;
    const next: EgressPolicy = { ...policy, ...patch };
    lock.current = true;
    setBusy(true);
    setLoadFailed(false);
    try {
      if (patch.egressStrict !== undefined) await configService.set(SECURITY_EGRESS_STRICT_KEY, patch.egressStrict);
      if (patch.egressAllowedDomains !== undefined)
        await configService.set(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY, [...patch.egressAllowedDomains]);
      if (patch.secretMasking !== undefined) await configService.set(SECURITY_SECRET_MASKING_KEY, patch.secretMasking);
      if (patch.yoloMode !== undefined) await configService.set(SECURITY_YOLO_MODE_KEY, patch.yoloMode);
      const actual = await readPolicy();
      if (
        actual.egressStrict !== next.egressStrict ||
        actual.secretMasking !== next.secretMasking ||
        actual.yoloMode !== next.yoloMode ||
        JSON.stringify(actual.egressAllowedDomains) !== JSON.stringify(next.egressAllowedDomains)
      ) {
        throw new Error('SECURITY_POLICY_READBACK_MISMATCH');
      }
      if (mounted.current) setPolicy(actual);
      return true;
    } catch {
      // Keep showing the last verified state so the user can retry from truth.
      try {
        const actual = await readPolicy();
        if (mounted.current) setPolicy(actual);
      } catch {
        if (mounted.current) setPolicy(undefined);
      }
      if (mounted.current) setLoadFailed(true);
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const confirmDanger = async () => {
    if (pendingDanger === null) return;
    const patch: Partial<EgressPolicy> =
      pendingDanger === 'yolo'
        ? { yoloMode: true }
        : pendingDanger === 'masking'
          ? { secretMasking: false }
          : { egressStrict: false };
    await savePatch(patch);
    if (mounted.current) setPendingDanger(null);
  };

  const addDomain = async () => {
    if (policy === undefined) return;
    const result = applyDomainAdd(policy.egressAllowedDomains, domainInput);
        if (result.ok === false) {
      setDomainError(result.reason);
      return;
    }
    setDomainError(null);
    if (await savePatch({ egressAllowedDomains: result.domains })) {
      if (mounted.current) setDomainInput('');
    }
  };

  const removeDomain = async (domain: string) => {
    if (policy === undefined) return;
    setDomainError(null);
    await savePatch({ egressAllowedDomains: policy.egressAllowedDomains.filter((entry) => entry !== domain) });
  };

    const [revoking, setRevoking] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);
    const revokeLock = useRef(false);
  const [audit, setAudit] = useState<{allow:number;rewrite:number;block:number;sampleSize:number;truncated:boolean}|null>(null);
  const [auditBusy,setAuditBusy]=useState(false);
  const [auditFailed,setAuditFailed]=useState(false);
  const readAudit=async()=>{
    setAuditBusy(true);setAuditFailed(false);setAudit(null);
    try{const api=window.electronAPI?.securityAudit;if(!api)throw Error('UNAVAILABLE');setAudit(await api.summary());}
    catch{setAuditFailed(true);}finally{setAuditBusy(false);}
  };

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

                {loadFailed && (
                    <Alert
            type='error'
            content={t('settings.privacySecuritySettings.loadFailed', {
              defaultValue: 'Could not verify the security policy. The last verified values are shown; please retry.',
            })}
            action={
              <Button size='mini' type='text' onClick={() => void reload()}>
                {t('settings.privacySecuritySettings.retry', { defaultValue: 'Retry' })}
              </Button>
            }
          />
        )}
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
                                {policy?.yoloMode && (
                  <Tag color='red' size='small' className='mt-4px'>
                    {t('settings.privacySecuritySettings.yoloWarning')}
                  </Tag>
                )}
              </div>
                            <Switch
                data-tomny-guide='settings.privacy.yoloMode'
                checked={policy?.yoloMode ?? false}
                disabled={busy || policy === undefined}
                onChange={(value) => (value ? setPendingDanger('yolo') : void savePatch({ yoloMode: false }))}
              />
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
                {policy && !policy.secretMasking && (
                  <Tag color='red' size='small' className='mt-4px'>
                    {t('settings.privacySecuritySettings.secretMaskingWarning', {
                      defaultValue: 'Secret masking is off: sensitive values may leave this device unmasked.',
                    })}
                  </Tag>
                )}
              </div>
                            <Switch
                data-tomny-guide='settings.privacy.secretMasking'
                checked={policy?.secretMasking ?? true}
                disabled={busy || policy === undefined}
                onChange={(value) => (value ? void savePatch({ secretMasking: true }) : setPendingDanger('masking'))}
              />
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
                {policy && !policy.egressStrict && (
                  <Tag color='red' size='small' className='mt-4px'>
                    {t('settings.privacySecuritySettings.egressStrictWarning', {
                      defaultValue: 'Strict egress is off: destinations outside the allowlist are only audited, not blocked.',
                    })}
                  </Tag>
                )}
              </div>
                            <Switch
                data-tomny-guide='settings.privacy.egressStrict'
                checked={policy?.egressStrict ?? true}
                disabled={busy || policy === undefined}
                onChange={(value) => (value ? void savePatch({ egressStrict: true }) : setPendingDanger('strict'))}
              />
            </div>
            <div className='settings-inset-panel mt-4px'>
              <span className='text-12px font-bold text-t-secondary block mb-8px'>
                {t('settings.privacySecuritySettings.allowedDomains')}
              </span>
              <div className='flex flex-wrap gap-6px'>
                {(policy?.egressAllowedDomains ?? []).map((domain) => (
                                    <Tag key={domain} closable onClose={() => void removeDomain(domain)}>
                    {domain}
                  </Tag>
                ))}
                {policy !== undefined && policy.egressAllowedDomains.length === 0 && (
                  <span className='text-12px text-t-tertiary'>
                    {t('settings.privacySecuritySettings.allowedDomainsEmpty', {
                      defaultValue: 'No domains allowed yet. Localhost is always allowed.',
                    })}
                  </span>
                )}
              </div>
                            <div className='flex gap-8px mt-10px' data-tomny-guide='settings.privacy.allowedDomains'>
                <Input
                  value={domainInput}
                  disabled={busy || policy === undefined}
                  placeholder={t('settings.privacySecuritySettings.domainPlaceholder', {
                    defaultValue: 'example.com or *.example.com',
                  })}
                  onChange={setDomainInput}
                  onPressEnter={() => void addDomain()}
                />
                <Button type='primary' disabled={busy || policy === undefined} onClick={() => void addDomain()}>
                  {t('settings.privacySecuritySettings.addDomain', { defaultValue: 'Add' })}
                </Button>
              </div>
              {domainError && (
                                <Alert
                  type='error'
                  className='mt-8px'
                  content={t(`settings.privacySecuritySettings.domainError.${domainError}`, {
                    defaultValue:
                      domainError === 'duplicate'
                        ? 'That domain is already in the list.'
                        : domainError === 'limit'
                          ? 'The allowlist is full (64 domains).'
                          : 'Enter a valid domain such as example.com or *.example.com.',
                  })}
                />
              )}
              <p className='text-12px text-t-tertiary m-0 mt-8px'>
                {t('settings.privacySecuritySettings.allowedDomainsHint', {
                  defaultValue:
                    'Strict mode blocks destinations outside this list. *.example.com matches one subdomain level; localhost is always allowed.',
                })}
              </p>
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
                         <Button data-tomny-guide='settings.privacy.auditLogMasked' data-tomny-guide-action='audit_log_get_masked' type='secondary' loading={auditBusy} disabled={!window.electronAPI?.securityAudit || auditBusy} onClick={()=>void readAudit()}>
              {t('settings.privacySecuritySettings.viewAuditLog')}
            </Button>
                    </div>
          {auditFailed && <Alert type='error' content={t('settings.privacySecuritySettings.auditReadFailed',{defaultValue:'Unable to read local audit summary.'})}/>}
          {audit && <div role='status' className='settings-inset-panel mt-8px'>
            <p>{t('settings.privacySecuritySettings.auditSample',{defaultValue:'Recent device-local egress decisions (up to 100)'})}: {audit.sampleSize}</p>
            <p>{t('settings.privacySecuritySettings.auditAllow',{defaultValue:'Allowed'})}: {audit.allow} · {t('settings.privacySecuritySettings.auditRewrite',{defaultValue:'Rewritten'})}: {audit.rewrite} · {t('settings.privacySecuritySettings.auditBlock',{defaultValue:'Blocked'})}: {audit.block}</p>
          </div>}
                </Card>
      </div>
      <Modal
        visible={pendingDanger !== null}
        title={t('settings.privacySecuritySettings.dangerConfirmTitle', { defaultValue: 'Reduce protection?' })}
        okButtonProps={{ status: 'danger', loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        onOk={() => void confirmDanger()}
        onCancel={() => setPendingDanger(null)}
      >
        {pendingDanger === 'yolo' &&
          t('settings.privacySecuritySettings.yoloConfirmDesc', {
            defaultValue:
              'New conversations will run in full-auto mode without asking before each action, unless a backend mode was already chosen.',
          })}
        {pendingDanger === 'masking' &&
          t('settings.privacySecuritySettings.maskingConfirmDesc', {
            defaultValue:
                            'Sensitive values will no longer be masked before they leave this device. Secrets registered in the vault are still blocked, and every unmasked send is audited.',
          })}
        {pendingDanger === 'strict' &&
          t('settings.privacySecuritySettings.strictConfirmDesc', {
            defaultValue:
              'Destinations outside the allowlist will no longer be blocked. They will still be recorded in the audit log.',
          })}
      </Modal>
    </SettingsPageWrapper>
  );
};

export default PrivacySecuritySettings;
