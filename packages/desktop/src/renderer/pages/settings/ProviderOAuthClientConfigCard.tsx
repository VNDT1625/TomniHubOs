import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isGoogleProjectId } from '@/common/models/providerOAuthCatalog';

export type OAuthClientIdSource = 'missing' | 'saved' | 'default';

export type OAuthClientIdDraft = Readonly<{
  providerId: string;
  clientId: string;
  clientSecret?: string;
  quotaProject?: string;
  scope?: string;
}>;

export type ProviderOAuthClientConfigCardProps = Readonly<{
  providerId: string;
  source: OAuthClientIdSource;
  maskedClientId?: string;
  clientSecret?: 'required' | 'optional';
  quotaProject?: boolean;
  scope?: boolean;
  guideUrl?: string;
  guideLabel?: string;
  helpText?: string;
  busy?: boolean;
  onSave: (draft: OAuthClientIdDraft) => Promise<void>;
  onClear: (providerId: string) => Promise<void>;
}>;

const ProviderOAuthClientConfigCard: React.FC<ProviderOAuthClientConfigCardProps> = ({
  providerId,
  source,
  maskedClientId,
  clientSecret,
  quotaProject,
  scope,
  guideUrl,
  guideLabel,
  helpText,
  busy = false,
  onSave,
  onClear,
}) => {
  const { t } = useTranslation();
  const tr = (key: string, fallback: string) => t('settings.oauthAccounts.' + key, { defaultValue: fallback });
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [project, setProject] = useState('');
  const [requestedScope, setRequestedScope] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setClientId('');
    setSecret('');
    setProject('');
    setRequestedScope('');
    setError('');
  }, [providerId]);

  const statusText =
    source === 'saved'
      ? tr('clientConfigUser', 'Using your saved Client ID (encrypted in local vault).')
      : source === 'default'
        ? tr('clientConfigEnv', 'Using the default Client ID.')
        : tr('clientConfigMissing', 'Client ID not configured');

  const save = async () => {
    if (!clientId.trim() || (clientSecret === 'required' && !secret.trim()) || (quotaProject && !isGoogleProjectId(project.trim()))) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        providerId,
        clientId: clientId.trim(),
        ...(clientSecret && secret.trim() ? { clientSecret: secret.trim() } : {}),
        ...(quotaProject && project.trim() ? { quotaProject: project.trim() } : {}),
        ...(scope && requestedScope.trim() ? { scope: requestedScope.trim() } : {}),
      });
      setClientId('');
      setSecret('');
      setProject('');
      setRequestedScope('');
    } catch {
      // Never display or log provider credentials or raw IPC errors.
      setError(tr('saveFailed', 'Không lưu được cấu hình OAuth. Hãy kiểm tra thông tin và thử lại.'));
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (source !== 'saved') return;
    setClearing(true);
    setError('');
    try {
      await onClear(providerId);
    } catch {
      setError(tr('clearFailed', 'Không xóa được cấu hình OAuth đã lưu. Hãy thử lại.'));
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className='oauth-accounts__method' aria-label={tr('title', 'OAuth Client ID')}>
      <div className='oauth-accounts__method-icon' aria-hidden='true'>
        ⚙
      </div>
      <div className='oauth-accounts__method-copy'>
        <strong>{tr('title', 'OAuth Client ID')}</strong>
        <p className='oauth-accounts__caption' role='status'>
          {statusText}
          {maskedClientId ? ' · ' + tr('masked', 'Client ID') + ': ' + maskedClientId : ''}
        </p>
        {helpText && <p className='oauth-accounts__caption'>{helpText}</p>}
        {guideUrl && (
          <a href={guideUrl} target='_blank' rel='noopener noreferrer' className='oauth-accounts__guide-link'>
            {guideLabel ?? tr('guide', 'Hướng dẫn lấy Client ID')}
          </a>
        )}
      </div>
      <div className='oauth-accounts__method-field flex flex-col gap-8px'>
        <label className='oauth-accounts__field'>
          <span>{tr('clientId', 'Client ID')}</span>
          <input
            type='password'
            autoComplete='off'
            spellCheck={false}
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            disabled={busy || saving || clearing}
            placeholder={tr('clientIdPlaceholder', 'Paste approved OAuth Client ID')}
            aria-label={tr('clientId', 'Client ID')}
          />
        </label>
        {clientSecret && (
          <label className='oauth-accounts__field'>
            <span>
              {clientSecret === 'required'
                ? tr('clientSecretRequired', 'Client Secret')
                : tr('clientSecretOptional', 'Client Secret (không bắt buộc)')}
            </span>
            <input
              type='password'
              autoComplete='new-password'
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              disabled={busy || saving || clearing}
              placeholder='••••••••'
              aria-label={tr('clientSecret', 'Client Secret')}
            />
          </label>
        )}
        {quotaProject && (
          <label className='oauth-accounts__field'>
            <span>{tr('quotaProject', 'Google Cloud Quota Project')}</span>
            <input
              value={project}
              onChange={(event) => setProject(event.target.value)}
              disabled={busy || saving || clearing}
              aria-label={tr('quotaProject', 'Google Cloud Quota Project')}
            />
          </label>
        )}
        {scope && (
          <label className='oauth-accounts__field'>
            <span>{tr('scope', 'Scope (không bắt buộc)')}</span>
            <input
              value={requestedScope}
              onChange={(event) => setRequestedScope(event.target.value)}
              disabled={busy || saving || clearing}
              aria-label={tr('scope', 'Scope (không bắt buộc)')}
            />
          </label>
        )}
        {error && (
          <p role='alert' className='oauth-accounts__caption'>
            {error}
          </p>
        )}
        <div className='flex flex-wrap gap-8px'>
          <button
            type='button'
            disabled={busy || saving || clearing || !clientId.trim() || (clientSecret === 'required' && !secret.trim()) || (quotaProject && !isGoogleProjectId(project.trim()))}
            onClick={() => void save()}
          >
            {saving ? tr('saving', 'Đang lưu…') : tr('saveClientConfig', 'Save Client ID')}
          </button>
          {source === 'saved' && (
            <button type='button' disabled={busy || saving || clearing} onClick={() => void clear()}>
              {clearing ? tr('clearing', 'Đang xóa…') : tr('clearClientConfig', 'Clear')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

export default ProviderOAuthClientConfigCard;
