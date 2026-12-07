import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Input, Message, Modal, Popconfirm, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { CodexNativeAccountView } from '@/common/adapter/ipcBridge';
import type { IProvider } from '@/common/config/storage';
import { isClaudeLinkedCandidate } from '@/common/models/providerAlternativeRoutes';

import type {
  ClaudeLinkedControl,
  ClaudeLinkedStatus,
  ProviderOAuthConfiguration,
  ProviderOAuthIdentity,
} from '@/common/types/provider/providerOAuthChannels';
import {
  isOAuthProviderKind,
  oauthPresetForAccount,
  oauthPresetBaseUrl,
  isGoogleProjectId,
  isCopilotSdkAccountId,
  providerOAuthClientFields,
  type OAuthProviderKind,
} from '@/common/models/providerOAuthCatalog';
import { orderedOAuthPresets, referenceCoverage } from '@/common/models/providerReferenceCatalog';
import { OAUTH_PROVIDER_LOGOS } from './oauthProviderVisuals';
import './provider-accounts.css';
import { fetchSavedProviderModelList, providerDiscoveryHint } from '@/renderer/hooks/agent/useModeModeList';

// The product directory groups OpenAI connections; the underlying credential
// bindings remain separate so a ChatGPT grant is never used as a Codex grant.
const providerGroup = (id: OAuthProviderKind | 'legacy' | undefined): OAuthProviderKind | 'openai' | 'legacy' =>
  id === 'chatgpt' || id === 'codex' ? 'openai' : (id ?? 'legacy');
const ProviderLogo: React.FC<{ id: string; label: string }> = ({ id, label }) => {
  const [failed, setFailed] = useState(false);
  const logo = OAUTH_PROVIDER_LOGOS[id];
  return (
    <span className='oauth-accounts__logo' aria-hidden='true'>
      {logo && !failed ? (
        <img src={logo} alt='' onError={() => setFailed(true)} />
      ) : (
        label.trim().slice(0, 2).toUpperCase()
      )}
    </span>
  );
};

const ProviderAccountsModal: React.FC<{
  visible: boolean;
  providers: readonly IProvider[];
  onClose: () => void;
  onChanged: () => Promise<unknown>;
  onModels: (id: string, discover?: boolean) => void;
}> = ({ visible, providers, onClose, onChanged, onModels }) => {
  const { t } = useTranslation();
  const tr = (key: string, fallback: string) => t('settings.' + key, { defaultValue: fallback });
  const [message, messageContext] = Message.useMessage();
  const [status, setStatus] = useState<
    Record<string, { status: string; expiresAt?: number; identity?: ProviderOAuthIdentity }>
  >({});
  const refreshRun = useRef<symbol | null>(null);
  const [authError, setAuthError] = useState<string>();
  const [catalogs, setCatalogs] = useState<
    Record<string, { loading: boolean; models?: readonly string[]; error?: string }>
  >({});
  const catalogRuns = useRef(new Map<string, symbol>());
  const loadCatalog = async (id: string) => {
    if (catalogRuns.current.has(id)) return;
    const run = Symbol();
    catalogRuns.current.set(id, run);
    setCatalogs((old) => ({ ...old, [id]: { loading: true } }));
    try {
      const result = await fetchSavedProviderModelList(id);
      if (catalogRuns.current.get(id) !== run) return;
      const models = [...new Set(result.models.map((m) => m.value).filter((m) => m.trim().length > 0))];
      // Only publish a catalog for the same verified OAuth account. Keep
      // model enable/disable choices in the existing provider store.
      const verified = await ipcBridge.providerOAuth.status.invoke({ providerId: id });
      if (catalogRuns.current.get(id) !== run) return;
      if (!verified.ok || verified.data.providerId !== id || verified.data.status !== 'active')
        throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      await ipcBridge.mode.updateProvider.invoke({ id, models });
      if (catalogRuns.current.get(id) !== run) return;
      setCatalogs((old) => ({ ...old, [id]: { loading: false, models } }));
      await onChanged();
    } catch (error) {
      if (catalogRuns.current.get(id) === run)
        setCatalogs((old) => ({ ...old, [id]: { loading: false, error: providerDiscoveryHint(error) } }));
    } finally {
      if (catalogRuns.current.get(id) === run) catalogRuns.current.delete(id);
    }
  };
  const clearCatalog = (id: string) => {
    catalogRuns.current.delete(id);
    setCatalogs((old) => {
      const next = { ...old };
      delete next[id];
      return next;
    });
  };
    const [busy, setBusy] = useState(false);
  const [nativeCodex, setNativeCodex] = useState<CodexNativeAccountView>();
  const [nativeCodexBusy, setNativeCodexBusy] = useState(false);
  const [nativeCodexError, setNativeCodexError] = useState(false);
  const nativeCodexAction = async (action: 'read' | 'connect' | 'cancel') => {
    setNativeCodexBusy(true);
    setNativeCodexError(false);
    try {
      const value = await ipcBridge.codexNativeAccount.invoke({action});
      setNativeCodex(value);
      if(value.status==='connected') await onChanged();
    } catch {
      setNativeCodex(undefined);
      setNativeCodexError(true);
    } finally { setNativeCodexBusy(false); }
  };
  const [claudeState, setClaudeState] = useState<ClaudeLinkedStatus | 'unknown'>('unknown');
  const [claudeId, setClaudeId] = useState<string>();
  const [claudeCallback, setClaudeCallback] = useState('');
  const [claudePending, setClaudePending] = useState(false);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const claudeRun = useRef(0);
  const claudeAction = async (control: ClaudeLinkedControl) => {
    const run = ++claudeRun.current;
    setClaudeBusy(true);
    try {
      const result = await ipcBridge.providerOAuth.claudeLinked.invoke(control);
      if (run !== claudeRun.current) return;
      if ('error' in result) throw new Error(result.error);
      if (result.data.status) setClaudeState(result.data.status);
      if (result.data.providerId) setClaudeId(result.data.providerId);
      if (control.action === 'begin') setClaudePending(true);
      if (control.action === 'complete' || control.action === 'disconnect') {
        setClaudePending(false);
        setClaudeCallback('');
      }
      if (control.action === 'complete' || control.action === 'attach' || control.action === 'disconnect')
        await onChanged();
      if (control.action === 'disconnect' && !result.data.remoteRevoked)
        message.warning('Local provider disabled; remote revocation was not confirmed.');
    } catch (err) {
      if (run !== claudeRun.current) return;
      setClaudeState('unknown');
      if (control.action !== 'status') message.error(err instanceof Error ? err.message : 'CLAUDE_BILLING_UNAVAILABLE');
    } finally {
      if (run === claudeRun.current) setClaudeBusy(false);
    }
  };
  useEffect(() => {
    if (!visible) {
      ++claudeRun.current;
      setClaudeState('unknown');
      setClaudePending(false);
      setClaudeCallback('');
      setClaudeId(undefined);
      setClaudeBusy(false);
      return;
    }
    void claudeAction({ action: 'status' });
    return () => {
      ++claudeRun.current;
    };
  }, [visible]);
  const [pendingId, setPendingId] = useState<string>();
  const attempt = useRef<{ id: string; cancelled: boolean; started: boolean } | undefined>(undefined);
  const cancelLogin = async () => {
    const current = attempt.current;
    if (!current) return;
    current.cancelled = true;
    if (current.started) {
      try {
        const result = await ipcBridge.providerOAuth.cancel.invoke({ providerId: current.id });
        if ('error' in result) throw new Error(result.error);
      } catch {
        message.error('PROVIDER_OAUTH_CANCEL_FAILED');
      }
    }
  };
  const close = () => {
    void cancelLogin();
    setKind(null);
    onClose();
  };
  useEffect(
    () => () => {
      const current = attempt.current;
      if (current) {
        current.cancelled = true;
        if (current.started)
          void ipcBridge.providerOAuth.cancel.invoke({ providerId: current.id }).catch((): undefined => undefined);
      }
    },
    []
  );
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<OAuthProviderKind | 'openai' | 'claude-linked' | 'legacy' | null>(null);
  const [project, setProject] = useState('');
  const [configByKind, setConfigByKind] = useState<Partial<Record<OAuthProviderKind, ProviderOAuthConfiguration>>>({});
  const [configuredKinds, setConfiguredKinds] = useState<ReadonlySet<OAuthProviderKind>>(new Set());
  const [sdkKinds, setSdkKinds] = useState<ReadonlySet<OAuthProviderKind>>(new Set());
  const [configurationError, setConfigurationError] = useState<string>();
  const [clientIdInput, setClientIdInput] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');
  const [quotaProjectInput, setQuotaProjectInput] = useState('');
  const [scopeInput, setScopeInput] = useState('');
  const [clientConfigBusy, setClientConfigBusy] = useState(false);
  const [clientConfigError, setClientConfigError] = useState<string>();
  const applyConfiguration = (items: readonly ProviderOAuthConfiguration[]) => {
    const byKind: Partial<Record<OAuthProviderKind, ProviderOAuthConfiguration>> = {};
    for (const item of items) byKind[item.id] = item;
    setConfigByKind(byKind);
    setConfiguredKinds(new Set(items.filter((p) => p.configured).map((p) => p.id)));
    setSdkKinds(new Set(items.filter((p) => p.sdkImport === true).map((p) => p.id)));
  };
  const readyPresets = orderedOAuthPresets().filter(
    (p) => p.id !== 'chatgpt' && (configuredKinds.has(p.id) || sdkKinds.has(p.id))
  );
  // The selected OpenAI provider is the approved Codex connection, never the public SIWC grant.
  const preset = orderedOAuthPresets().find((p) => p.id === (kind === 'openai' ? 'codex' : kind));
  const accounts = providers.filter((p) => p.auth_type === 'oauth' && !isClaudeLinkedCandidate(p));
  const refresh = useCallback(async () => {
    if (refreshRun.current) return;
    const run = Symbol();
    refreshRun.current = run;
    const current = () => refreshRun.current === run;
    try {
      const result = await ipcBridge.providerOAuth.configuration.invoke();
      if (result.ok===false) throw new Error(result.error);
      if (!current()) return;
      applyConfiguration(result.data);
      setConfigurationError(undefined);
    } catch (error) {
      if (!current()) return;
      setConfigByKind({});
      setConfiguredKinds(new Set());
      setSdkKinds(new Set());
      const code = error instanceof Error ? error.message : '';
      setConfigurationError(/^[A-Z0-9_]{3,120}$/u.test(code) ? code : 'PROVIDER_OAUTH_IPC_UNAVAILABLE');
    }
    try {
      for (const p of providers.filter((p) => p.auth_type === 'oauth' && !isClaudeLinkedCandidate(p))) {
        if (!current()) return;
        try {
          const result = await ipcBridge.providerOAuth.status.invoke({ providerId: p.id });
          if (!current()) return;
          setStatus((old) => ({
            ...old,
            [p.id]:
              result.ok && result.data.providerId === p.id
                ? { status: result.data.status, expiresAt: result.data.expiresAt, identity: result.data.identity }
                : { status: 'unknown' },
          }));
        } catch {
          if (current()) setStatus((old) => ({ ...old, [p.id]: { status: 'unknown' } }));
        }
      }
    } finally {
      if (current()) refreshRun.current = null;
    }
  }, [providers]);
  useEffect(() => {
    if (!visible || busy) return;
    const update = () => {
      void refresh();
    };
    update();
    const timer = window.setInterval(update, 30_000);
    window.addEventListener('focus', update);
    return () => {
      refreshRun.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [visible, busy, refresh]);
  useEffect(() => {
    if (!visible) {
      setConfiguredKinds(new Set());
      setSdkKinds(new Set());
      setConfigurationError(undefined);
      setStatus({});
      setSearch('');
      setAuthError(undefined);
      catalogRuns.current.clear();
      setCatalogs({});
      if (attempt.current) void cancelLogin();
    }
  }, [visible]);
  const showError = (error: unknown) => {
    const code = error instanceof Error ? error.message : String(error);
    const hints: Record<string, string> = {
      PROVIDER_SDK_ACCOUNT_UNAVAILABLE: tr(
        'oauthAccounts.sdkMissing',
        'No supported signed-in GitHub account was found. Sign in using Copilot CLI or GitHub CLI and retry.'
      ),
      PROVIDER_SDK_ACCOUNT_CHANGED: tr(
        'oauthAccounts.sdkChanged',
        'The SDK is signed in to another account. Switch back or add a new link.'
      ),
      PROVIDER_OAUTH_CLIENT_NOT_CONFIGURED: 'This OAuth integration needs an approved Tomny application registration.',
      PROVIDER_OAUTH_PORT_IN_USE:
        'The local sign-in callback port is in use. Close the conflicting sign-in and try again.',
      PROVIDER_OAUTH_CALLBACK_BUSY: 'Another sign-in or credential operation is running.',
      PROVIDER_OAUTH_TIMEOUT: 'Browser authorization timed out. Start a new sign-in.',
      PROVIDER_OAUTH_CALLBACK_INVALID: 'The provider returned an invalid authorization response.',
      PROVIDER_OAUTH_CANCELLED: 'Sign-in was cancelled.',
      PROVIDER_OAUTH_REAUTH_REQUIRED: 'Provider rejected the saved session. Sign in again.',
      CHATGPT_PLAN_PERMISSION_REQUIRED: tr(
        'oauthAccounts.planPermission',
        'You signed in, but did not authorize model usage. Reconnect and approve plan usage.'
      ),
      CHATGPT_ID_TOKEN_AUDIENCE_INVALID: tr(
        'oauthAccounts.identityAudience',
        'OpenAI identity does not match this app registration.'
      ),
      CHATGPT_ID_TOKEN_NONCE_INVALID: tr(
        'oauthAccounts.identityNonce',
        'OpenAI identity does not match this sign-in attempt.'
      ),
      CHATGPT_ID_TOKEN_CLAIMS_INVALID: tr(
        'oauthAccounts.identityClaims',
        'OpenAI identity claims are invalid or expired.'
      ),
      CHATGPT_ID_TOKEN_KEYS_UNAVAILABLE: tr(
        'oauthAccounts.identityKeys',
        'Could not retrieve OpenAI identity verification keys. Check the network and retry.'
      ),
      CHATGPT_ID_TOKEN_SIGNATURE_INVALID: tr(
        'oauthAccounts.identitySignature',
        'OpenAI identity signature verification failed.'
      ),
      CHATGPT_ID_TOKEN_MISSING: tr(
        'oauthAccounts.identityMissing',
        'OpenAI did not return an ID token. Authorization is incomplete; no session was saved.'
      ),
      CHATGPT_ID_TOKEN_TOO_LARGE: tr(
        'oauthAccounts.identityOversized',
        'OpenAI identity token exceeded the supported size limit.'
      ),
      CHATGPT_ID_TOKEN_FORMAT_INVALID: tr(
        'oauthAccounts.identityFormat',
        'OpenAI returned an identity token in an invalid format.'
      ),
      CHATGPT_TOKEN_RESPONSE_INVALID: tr(
        'oauthAccounts.exchangeMalformed',
        'OpenAI returned an unreadable authorization response.'
      ),
      CHATGPT_ID_TOKEN_INVALID: tr(
        'oauthAccounts.identityInvalid',
        'OpenAI identity verification failed. Sign in again.'
      ),
      CHATGPT_REGISTRATION_INVALID: tr(
        'oauthAccounts.registrationInvalid',
        'OpenAI did not return a valid app registration.'
      ),
      CHATGPT_TOKEN_EXCHANGE_DENIED: tr(
        'oauthAccounts.exchangeDenied',
        'OpenAI rejected the authorization code. Start a new sign-in.'
      ),
      CHATGPT_TOKEN_EXCHANGE_FAILED: tr(
        'oauthAccounts.exchangeFailed',
        'Could not exchange the browser authorization for a session.'
      ),
      PROVIDER_OAUTH_VAULT_SAVE_FAILED: tr('oauthAccounts.vaultFailed', 'Could not securely save your OAuth session.'),
      PROVIDER_OAUTH_SESSION_NOT_SAVED: tr(
        'oauthAccounts.sessionMissing',
        'Browser authorization finished, but no usable session was saved.'
      ),
      PROVIDER_OAUTH_ACCOUNT_CHANGED: tr(
        'oauthAccounts.accountChanged',
        'The signed-in account changed. Reconnect using the intended account.'
      ),
      ACCOUNT_SESSION_ONLINE_REQUIRED: 'Sign in to Tomny first.',
    };
    const detail =
      hints[code] ??
      (/^[A-Z0-9_]{3,120}$/u.test(code)
        ? code
        : tr('oauthAccounts.signInFailed', 'Sign-in failed. Retry and check the provider response.'));
    setAuthError(detail);
    message.error(detail);
  };
  const login = async (id: string) => {
    if (attempt.current || oauthPresetForAccount(id)?.id === 'chatgpt') return;
    const current = { id, cancelled: false, started: true };
    attempt.current = current;
    setPendingId(id);
    setAuthError(undefined);
    clearCatalog(id);
    refreshRun.current = null;
    setBusy(true);
    try {
      const result = await ipcBridge.providerOAuth.begin.invoke({ providerId: id });
      if ('error' in result) throw new Error(result.error);
      const verified = await ipcBridge.providerOAuth.status.invoke({ providerId: id });
      if (!verified.ok || verified.data.providerId !== id)
        throw new Error(verified.ok===true ? 'PROVIDER_OAUTH_SESSION_NOT_SAVED' : verified.error);
      setStatus((old) => ({
        ...old,
        [id]: { status: verified.data.status, expiresAt: verified.data.expiresAt, identity: verified.data.identity },
      }));
      if (verified.data.status === 'missing') throw new Error('PROVIDER_OAUTH_SESSION_NOT_SAVED');
      await onChanged();
      if (verified.data.status === 'active' && !current.cancelled) await loadCatalog(id);
      else if (verified.data.status === 'permission_required') showError(new Error('CHATGPT_PLAN_PERMISSION_REQUIRED'));
    } catch (e) {
      if (!current.cancelled) showError(e);
    } finally {
      attempt.current = undefined;
      setPendingId(undefined);
      setBusy(false);
    }
  };
  const add = async (sdk = false) => {
    if (
      !preset ||
      attempt.current ||
      (sdk ? preset.id !== 'github' || !sdkKinds.has(preset.id) : !configuredKinds.has(preset.id))
    )
      return;
    const id = preset.prefix + ':' + (sdk ? 'sdk-' : '') + crypto.randomUUID();
    const current = { id, cancelled: false, started: false };
    attempt.current = current;
    setPendingId(id);
    setAuthError(undefined);
    clearCatalog(id);
    refreshRun.current = null;
    setBusy(true);
    let created = false;
    let connected = false;
    try {
      await ipcBridge.mode.createProvider.invoke({
        id,
        platform: preset.platform,
        name: preset.label.replace(' (Sign in)', '').replace(' (browser sign-in)', '') + ' · ' + id.slice(-6),
        base_url: oauthPresetBaseUrl(preset, project.trim()),
        api_key: '',
        auth_type: 'oauth',
        models: [],
        is_full_url: preset.fullUrl,
        enabled: true,
      });
      created = true;

      // Do not publish the provisional account before authorization commits.
      if (current.cancelled) throw new Error('PROVIDER_OAUTH_CANCELLED');
      current.started = true;
      const result = await ipcBridge.providerOAuth.begin.invoke({ providerId: id });
      if ('error' in result) {
        throw new Error(result.error);
      }
      const verified = await ipcBridge.providerOAuth.status.invoke({ providerId: id });
      if (!verified.ok || verified.data.providerId !== id)
        throw new Error(verified.ok===true ? 'PROVIDER_OAUTH_SESSION_NOT_SAVED' : verified.error);
      setStatus((old) => ({
        ...old,
        [id]: { status: verified.data.status, expiresAt: verified.data.expiresAt, identity: verified.data.identity },
      }));
      if (verified.data.status === 'missing') throw new Error('PROVIDER_OAUTH_SESSION_NOT_SAVED');
      connected = true;
      await onChanged();
      if (verified.data.status === 'active' && !current.cancelled) await loadCatalog(id);
      else if (verified.data.status === 'permission_required') showError(new Error('CHATGPT_PLAN_PERMISSION_REQUIRED'));
    } catch (e) {
      if (created && !connected) {
        try {
          // An authorization error can occur after the vault commit.
          // Delete only when Main confirms there is no saved credential.
          const result = current.started ? await ipcBridge.providerOAuth.status.invoke({ providerId: id }) : undefined;
          if (!current.started || (result?.ok && result.data.providerId === id && result.data.status === 'missing')) {
            await ipcBridge.mode.deleteProvider.invoke({ id });
          }
          await onChanged();
        } catch {
          message.error('PROVIDER_OAUTH_CLEANUP_FAILED');
        }
      }
      if (!current.cancelled) showError(e);
    } finally {
      attempt.current = undefined;
      setPendingId(undefined);
      setBusy(false);
    }
  };
  const disconnect = async (id: string, remove: boolean) => {
    refreshRun.current = null;
    setBusy(true);
    try {
      const result = await ipcBridge.providerOAuth.disconnect.invoke({ providerId: id });
      if ('error' in result) throw new Error(result.error);
      if (!result.data.remoteRevoked)
        message.warning(
          tr(
            'gatewayLocalDisconnectOnly',
            'Disconnected locally. Remote revocation was not confirmed; manage access with the provider if needed.'
          )
        );
      if (remove) await ipcBridge.mode.deleteProvider.invoke({ id });
      clearCatalog(id);
      if (!remove) await ipcBridge.mode.updateProvider.invoke({ id, models: [] });
      setStatus((old) => ({ ...old, [id]: { status: 'missing' } }));
      await onChanged();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const coverage = referenceCoverage(configuredKinds);
  const listed = orderedOAuthPresets().filter(
    (p) =>
      p.id === 'codex' ||
      (p.id !== 'chatgpt' && (configuredKinds.has(p.id) || sdkKinds.has(p.id))) ||
      accounts.some((a) => oauthPresetForAccount(a.id)?.id === p.id)
  );
  const query = search.trim().toLowerCase();
  const visiblePresets = listed
    .filter((p, i) => listed.findIndex((x) => providerGroup(x.id) === providerGroup(p.id)) === i)
    .filter((p) =>
      (providerGroup(p.id) === 'openai' ? 'OpenAI ChatGPT Codex' : p.label + ' ' + p.id).toLowerCase().includes(query)
    );
  const claudeVisible =
    (claudeState !== 'disabled' && claudeState !== 'unknown') || providers.some(isClaudeLinkedCandidate);
  const detailAccounts = accounts.filter((a) => providerGroup(oauthPresetForAccount(a.id)?.id) === kind);
  const legacyAccounts = accounts.filter((a) => !oauthPresetForAccount(a.id));
  const detailLabel =
    kind === 'openai'
      ? 'OpenAI (ChatGPT & Codex)'
      : kind === 'claude-linked'
        ? 'Claude Platform'
        : kind === 'legacy'
          ? tr('oauthAccounts.other', 'Other accounts')
          : (preset?.label.replace(' (Sign in)', '').replace(' (browser sign-in)', '') ?? '');
  const unavailable = coverage.rows.filter(
    (p) =>
      p.status !== 'configured' &&
      !p.upstreamHidden &&
      !listed.some((x) => providerGroup(x.id) === providerGroup(p.id as OAuthProviderKind)) &&
      !(p.id === 'claude' && claudeVisible)
  );
  const unavailableExtras = orderedOAuthPresets().filter(
    (p) =>
      !listed.some((x) => providerGroup(x.id) === providerGroup(p.id as OAuthProviderKind)) &&
      !coverage.rows.some((row) => row.id === p.id)
  );
  const statusLabel = (value: string) => {
    switch (value) {
      case 'active':
        return tr('oauthAccounts.active', 'Session active');
      case 'missing':
        return tr('oauthAccounts.missing', 'Not signed in');
      case 'expired':
        return tr('oauthAccounts.expired', 'Session expired');
      case 'revoked':
        return tr('oauthAccounts.revoked', 'Access revoked');
      case 'permission_required':
        return tr('oauthAccounts.permission', 'Permission required');
      default:
        return tr('oauthAccounts.unknown', 'Not verified');
    }
  };

  const openProvider = (id: OAuthProviderKind | 'openai' | 'claude-linked' | 'legacy') => {
    setKind(id);
    setProject('');
    setClientIdInput('');
    setClientSecretInput('');
    setQuotaProjectInput('');
    setScopeInput('');
    setClientConfigError(undefined);
  };
  const saveClientConfig = async () => {
    if (!preset) return;
    const fields = providerOAuthClientFields(preset.id);
    if (!fields) return;
    setClientConfigBusy(true);
    setClientConfigError(undefined);
    try {
      const result = await ipcBridge.providerOAuth.saveClientConfig.invoke({
        providerId: preset.id,
        clientId: clientIdInput.trim(),
        ...(fields.clientSecret && clientSecretInput.trim() ? { clientSecret: clientSecretInput.trim() } : {}),
        ...(fields.quotaProject && quotaProjectInput.trim() ? { quotaProject: quotaProjectInput.trim() } : {}),
        ...(fields.scope && scopeInput.trim() ? { scope: scopeInput.trim() } : {}),
      });
      if ('error' in result) throw new Error(result.error);
      applyConfiguration(result.data);
      setClientIdInput('');
      setClientSecretInput('');
      setQuotaProjectInput('');
      setScopeInput('');
      message.success?.(tr('oauthAccounts.clientConfigSaved', 'OAuth client configuration saved.'));
    } catch (error) {
      const code = error instanceof Error ? error.message : 'PROVIDER_OAUTH_CLIENT_CONFIG_INVALID';
      setClientConfigError(code);
      message.error(code);
    } finally {
      setClientConfigBusy(false);
    }
  };
  const clearClientConfig = async () => {
    if (!preset) return;
    setClientConfigBusy(true);
    setClientConfigError(undefined);
    try {
      const result = await ipcBridge.providerOAuth.clearClientConfig.invoke({ providerId: preset.id });
      if ('error' in result) throw new Error(result.error);
      applyConfiguration(result.data);
      message.success?.(tr('oauthAccounts.clientConfigCleared', 'Custom OAuth client configuration removed.'));
    } catch (error) {
      const code = error instanceof Error ? error.message : 'PROVIDER_OAUTH_UNAVAILABLE';
      setClientConfigError(code);
      message.error(code);
    } finally {
      setClientConfigBusy(false);
    }
  };
  const busyPage = busy || claudeBusy || claudePending;
  const showClaude = claudeVisible && 'claude platform'.includes(query);
  const showLegacy =
    legacyAccounts.length > 0 && tr('oauthAccounts.other', 'Other accounts').toLowerCase().includes(query);
  return (
    <Modal
      title={tr('oauthAccounts.title', 'OAuth Accounts')}
      visible={visible}
      onCancel={close}
      footer={null}
      style={{ width: 'min(1040px, 94vw)' }}
      unmountOnExit
    >
      {messageContext}
      <div className='oauth-accounts'>
        {!kind ? (
          <>
            <header className='oauth-accounts__intro'>
              <div>
                <h2>{tr('oauthAccounts.hero', 'Connect your AI accounts')}</h2>
                <p className='oauth-accounts__caption'>
                  {tr('oauthAccounts.directoryHint', 'Choose a provider to manage its accounts.')}
                </p>
              </div>
              <div className='oauth-accounts__counts'>
                <div className='oauth-accounts__count'>
                  <strong>
                    {configurationError ? '—' : new Set(readyPresets.map((p) => providerGroup(p.id))).size}
                  </strong>
                  <small>{tr('oauthAccounts.available', 'Available to sign in')}</small>
                </div>
                <div className='oauth-accounts__count'>
                  <strong>{accounts.length + providers.filter(isClaudeLinkedCandidate).length}</strong>
                  <small>{tr('oauthAccounts.saved', 'Saved accounts')}</small>
                </div>
              </div>
            </header>
            <section className='oauth-accounts__section' aria-label={tr('oauthAccounts.choose', 'Choose a provider')}>
              <div className='oauth-accounts__heading'>
                <h3>{tr('oauthAccounts.choose', 'Choose a provider')}</h3>
                <input
                  className='oauth-accounts__search'
                  type='search'
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr('oauthAccounts.search', 'Search providers…')}
                  aria-label={tr('oauthAccounts.search', 'Search providers…')}
                />
              </div>
              {configurationError && (
                <div className='oauth-accounts__empty' role='status'>
                  <strong>{tr('oauthAccounts.configError', 'Could not load OAuth configuration')}</strong>
                  <p className='oauth-accounts__caption'>
                    {configurationError === 'ACCOUNT_SESSION_UNAUTHENTICATED' ||
                    configurationError === 'ACCOUNT_SESSION_ONLINE_REQUIRED'
                      ? tr(
                          'oauthAccounts.configSessionRequired',
                          'Tomny account session must be verified online. Sign in to Tomny again and refresh.'
                        )
                      : tr(
                          'oauthAccounts.configServiceUnavailable',
                          'The OAuth service did not return configuration. Refresh or restart Tomny. Saved credentials have not been deleted by this action.'
                        )}
                  </p>
                  <code>{configurationError}</code>
                  <Button size='small' disabled={busy} onClick={() => void refresh()}>
                    {tr('gatewayRefresh', 'Refresh')}
                  </Button>
                </div>
              )}
              <div className='oauth-accounts__grid oauth-accounts__directory'>
                {visiblePresets.map((p) => {
                  const group = providerGroup(p.id);
                  const label =
                    group === 'openai'
                      ? 'OpenAI (ChatGPT & Codex)'
                      : p.label.replace(' (Sign in)', '').replace(' (browser sign-in)', '');
                  const count = accounts.filter((a) => providerGroup(oauthPresetForAccount(a.id)?.id) === group).length;
                  const canSignIn = listed.some(
                    (x) => x.id !== 'chatgpt' && providerGroup(x.id) === group && configuredKinds.has(x.id)
                  );
                  return (
                    <button
                      key={group}
                      type='button'
                      className='oauth-accounts__provider'
                      aria-label={label}
                      disabled={busyPage}
                      onClick={() => openProvider(group)}
                    >
                      <ProviderLogo id={group === 'openai' ? 'chatgpt' : p.id} label={label} />
                      <span className='oauth-accounts__provider-copy'>
                        <strong>{label}</strong>
                        <small>
                          {count} {tr('oauthAccounts.accounts', 'accounts')} ·{' '}
                          {configurationError
                            ? tr('oauthAccounts.unknown', 'Not verified')
                            : canSignIn
                              ? tr('oauthAccounts.ready', 'Sign-in available')
                              : sdkKinds.has(p.id)
                                ? tr('oauthAccounts.sdkReady', 'SDK import available')
                                : tr('gatewaySetupRequired', 'Setup required')}
                        </small>
                      </span>
                      <span className='oauth-accounts__chevron' aria-hidden='true'>
                        ›
                      </span>
                    </button>
                  );
                })}
                {showClaude && (
                  <button
                    className='oauth-accounts__provider'
                    type='button'
                    aria-label='Claude Platform'
                    disabled={busyPage}
                    onClick={() => openProvider('claude-linked')}
                  >
                    <ProviderLogo id='claude' label='Claude' />
                    <span className='oauth-accounts__provider-copy'>
                      <strong>Claude Platform</strong>
                      <small>Linked Billing</small>
                    </span>
                    <span className='oauth-accounts__chevron' aria-hidden='true'>
                      ›
                    </span>
                  </button>
                )}
                {showLegacy && (
                  <button
                    className='oauth-accounts__provider'
                    type='button'
                    onClick={() => openProvider('legacy')}
                    disabled={busyPage}
                  >
                    <ProviderLogo id='legacy' label='Other' />
                    <span className='oauth-accounts__provider-copy'>
                      <strong>{tr('oauthAccounts.other', 'Other accounts')}</strong>
                      <small>
                        {legacyAccounts.length} {tr('oauthAccounts.accounts', 'accounts')}
                      </small>
                    </span>
                  </button>
                )}
              </div>
              {!configurationError && !visiblePresets.length && !showClaude && !showLegacy && (
                <div className='oauth-accounts__empty'>
                  {search
                    ? tr('oauthAccounts.noSearch', 'No matching providers')
                    : tr('oauthAccounts.noProviders', 'No sign-in methods are configured')}
                </div>
              )}
            </section>
            {!configurationError && (unavailable.length > 0 || unavailableExtras.length > 0) && (
              <details className='oauth-accounts__details'>
                <summary>{tr('oauthAccounts.unavailable', 'Unavailable sign-in methods')}</summary>
                <p className='oauth-accounts__caption' style={{ marginTop: 8 }}>
                  {tr(
                    'oauthAccounts.unavailableHint',
                    'These providers require configuration or do not have an approved integration. They cannot be selected for sign-in.'
                  )}
                </p>
                <div className='oauth-accounts__diagnostics'>
                  {unavailable.map((p) => {
                    const configurable = isOAuthProviderKind(p.id) && !!providerOAuthClientFields(p.id);
                    return (
                      <div key={p.id} className='oauth-accounts__diagnostic'>
                        <div>
                          <strong>{p.label}</strong>
                          {p.blocker && (
                            <p className='oauth-accounts__caption'>
                              {tr('gatewayReferenceBlocker.' + p.id, p.blocker.detail)}
                            </p>
                          )}
                        </div>
                        <div className='flex items-center gap-8px'>
                          {configurable && isOAuthProviderKind(p.id) && (
                            <Button size='small' disabled={busyPage} onClick={() => openProvider(providerGroup(p.id as OAuthProviderKind))}>
                              {tr('oauthAccounts.configureClient', 'Configure')}
                            </Button>
                          )}
                          <Tag color='gray'>
                            {p.status === 'setup-required'
                              ? tr('gatewaySetupRequired', 'Setup required')
                              : tr('gatewayNotIntegrated', 'Not integrated')}
                          </Tag>
                        </div>
                      </div>
                    );
                  })}
                  {unavailableExtras.map((p) => {
                    const configurable = !!providerOAuthClientFields(p.id);
                    return (
                      <div key={p.id} className='oauth-accounts__diagnostic'>
                        <div>
                          <strong>{p.label}</strong>
                        </div>
                        <div className='flex items-center gap-8px'>
                          {configurable && (
                            <Button size='small' disabled={busyPage} onClick={() => openProvider(providerGroup(p.id))}>
                              {tr('oauthAccounts.configureClient', 'Configure')}
                            </Button>
                          )}
                          <Tag color='gray'>{tr('gatewaySetupRequired', 'Setup required')}</Tag>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
          </>
        ) : (
          <>
            {authError && (
              <div className='oauth-accounts__auth-error' role='alert'>
                {authError}
              </div>
            )}
            <header className='oauth-accounts__intro oauth-accounts__detail-header'>
              <div className='oauth-accounts__detail-identity'>
                <button
                  type='button'
                  className='oauth-accounts__back'
                  disabled={busyPage}
                  onClick={() => setKind(null)}
                  aria-label={tr('oauthAccounts.back', 'Back to providers')}
                >
                  ←
                </button>
                <ProviderLogo
                  key={kind}
                  id={kind === 'openai' ? 'chatgpt' : kind === 'claude-linked' ? 'claude' : kind}
                  label={detailLabel}
                />
                <div>
                  <h2>{detailLabel}</h2>
                  <p className='oauth-accounts__caption'>
                    {tr('oauthAccounts.providerHint', 'Manage accounts and connect a new one.')}
                  </p>
                </div>
              </div>
            </header>
            {kind === 'claude-linked' ? (
              <>
                {((claudeState !== 'disabled' && claudeState !== 'unknown') ||
                  providers.some(isClaudeLinkedCandidate)) && (
                  <Card title={tr('claudeLinkedBilling', 'Claude Platform · Linked Billing')} bordered={false}>
                    <div className='text-12px text-t-secondary'>
                      Organization API billing only. Not a Claude Pro/Max subscription. Use only with an approved
                      deployment; each chat request may incur charges.
                    </div>
                    <div className='flex items-center gap-8px flex-wrap mt-8px'>
                      <Tag>
                        {claudeState === 'active' || claudeState === 'refreshable'
                          ? 'Linked (billing not verified)'
                          : claudeState === 'missing'
                            ? 'Not linked'
                            : claudeState}
                      </Tag>
                      <Button disabled={claudeBusy} onClick={() => void claudeAction({ action: 'status' })}>
                        Refresh
                      </Button>
                      <Button
                        disabled={claudeBusy || claudeState !== 'missing'}
                        onClick={() => void claudeAction({ action: 'begin' })}
                      >
                        Link organization
                      </Button>
                      <Button
                        disabled={claudeBusy || (claudeState !== 'active' && claudeState !== 'refreshable')}
                        onClick={() => void claudeAction({ action: 'attach' })}
                      >
                        Add to Models
                      </Button>
                      {claudeId && providers.some((p) => p.id === claudeId && p.enabled !== false) && (
                        <Button disabled={claudeBusy} onClick={() => onModels(claudeId)}>
                          Manage models
                        </Button>
                      )}
                      <Popconfirm
                        title='Unlink Claude organization and disable its local provider?'
                        onOk={() => void claudeAction({ action: 'disconnect' })}
                      >
                        <Button
                          status='danger'
                          disabled={claudeBusy || !['active', 'refreshable', 'reauth_required'].includes(claudeState)}
                        >
                          Disconnect
                        </Button>
                      </Popconfirm>
                    </div>
                    {claudePending && (
                      <div className='mt-8px flex gap-8px'>
                        <Input
                          value={claudeCallback}
                          onChange={setClaudeCallback}
                          placeholder='Paste the registered HTTPS callback URL after approval'
                        />
                        <Button
                          disabled={claudeBusy || !claudeCallback.trim()}
                          onClick={() => void claudeAction({ action: 'complete', callback: claudeCallback.trim() })}
                        >
                          Complete link
                        </Button>
                      </div>
                    )}
                  </Card>
                )}
              </>
            ) : (
              <>
                <section
                  className='oauth-accounts__section'
                  aria-label={tr('oauthAccounts.yourAccounts', 'Your accounts')}
                >
                  <div className='oauth-accounts__heading'>
                    <div>
                      <h3>
                        {tr('oauthAccounts.yourAccounts', 'Your accounts')} · {detailAccounts.length}
                      </h3>
                      <p className='oauth-accounts__caption'>
                        {tr('oauthAccounts.accountHint', 'Session status is not proof of live model access.')}
                      </p>
                    </div>
                    <Button size='small' disabled={busy} onClick={() => void refresh()}>
                      {tr('gatewayRefresh', 'Refresh')}
                    </Button>
                  </div>
                  {detailAccounts.length ? (
                    <div className='oauth-accounts__list'>
                      {detailAccounts.map((p) => {
                        const accountPreset = oauthPresetForAccount(p.id);
                        const state = status[p.id]?.status || 'unknown';
                        const expiry = status[p.id]?.expiresAt;
                        const ready =
                          accountPreset &&
                          accountPreset.id !== 'chatgpt' &&
                          (isCopilotSdkAccountId(p.id)
                            ? sdkKinds.has(accountPreset.id)
                            : configuredKinds.has(accountPreset.id));
                        return (
                          <div key={p.id} className='oauth-accounts__account'>
                            <div className='oauth-accounts__identity'>
                              <ProviderLogo
                                key={accountPreset?.id ?? p.platform}
                                id={accountPreset?.id ?? p.platform}
                                label={accountPreset?.label ?? p.name}
                              />
                              <div>
                                <div className='oauth-accounts__name'>{status[p.id]?.identity?.label ?? p.name}</div>
                                <div className='oauth-accounts__meta'>
                                  {accountPreset?.label ?? p.platform}
                                  {accountPreset?.id === 'chatgpt'
                                    ? ' · ' + tr('oauthAccounts.legacyOpenAi', 'Legacy connection')
                                    : ''}
                                  {isCopilotSdkAccountId(p.id) ? ' · SDK' : ''} · {p.models?.length ?? 0}{' '}
                                  {tr('oauthAccounts.modelsCount', 'models')}
                                </div>
                                {state === 'active' && expiry === undefined && (
                                  <div className='oauth-accounts__meta'>
                                    {tr('gatewayStoredExpiryUnknown', 'Stored credential expiry unknown')}
                                  </div>
                                )}
                                {expiry !== undefined && Number.isFinite(expiry) && (
                                  <div className='oauth-accounts__meta'>
                                    {tr('gatewayStoredCredentialExpiry', 'Stored credential expires')}:{' '}
                                    {new Date(expiry).toLocaleString()}
                                  </div>
                                )}
                              </div>
                            </div>
                            <Tag
                              color={
                                state === 'active'
                                  ? 'green'
                                  : ['permission_required', 'expired', 'revoked'].includes(state)
                                    ? 'orange'
                                    : 'gray'
                              }
                            >
                              {statusLabel(state)}
                            </Tag>
                            <div className='oauth-accounts__actions'>
                              <Button
                                size='small'
                                type={state === 'active' ? 'primary' : 'default'}
                                disabled={busy || state !== 'active'}
                                onClick={() => onModels(p.id, (p.models?.length ?? 0) === 0)}
                              >
                                {tr('oauthAccounts.models', 'Models')}
                              </Button>
                              <Button
                                size='small'
                                loading={pendingId === p.id}
                                disabled={busy || !ready}
                                onClick={() => void login(p.id)}
                              >
                                {tr('oauthAccounts.reconnect', 'Reconnect')}
                              </Button>
                              {state === 'active' && (
                                <Button
                                  size='small'
                                  disabled={busy || catalogs[p.id]?.loading}
                                  onClick={() => void loadCatalog(p.id)}
                                >
                                  {tr('oauthAccounts.fetchModels', 'Refresh available models')}
                                </Button>
                              )}
                              <Popconfirm
                                title={tr('oauthAccounts.disconnectConfirm', 'Disconnect this account?')}
                                onOk={() => void disconnect(p.id, false)}
                              >
                                <Button size='small' disabled={busy}>
                                  {tr('modelOAuthDisconnect', 'Disconnect')}
                                </Button>
                              </Popconfirm>
                              <Popconfirm
                                title={tr('gatewayRemoveAccount', 'Disconnect and remove this account?')}
                                onOk={() => void disconnect(p.id, true)}
                              >
                                <Button size='small' status='danger' disabled={busy}>
                                  {tr('gatewayRemove', 'Remove')}
                                </Button>
                              </Popconfirm>
                            </div>
                            <div className='oauth-accounts__catalog'>
                              <strong>{tr('oauthAccounts.availableModels', 'Available models')}</strong>
                              {state !== 'active' ? (
                                <p className='oauth-accounts__caption'>
                                  {tr('oauthAccounts.modelsNeedLogin', 'Complete sign-in before loading models.')}
                                </p>
                              ) : catalogs[p.id]?.loading ? (
                                <p className='oauth-accounts__caption' role='status'>
                                  {tr('oauthAccounts.loadingModels', 'Loading models from provider…')}
                                </p>
                              ) : catalogs[p.id]?.error ? (
                                <p role='alert' className='oauth-accounts__caption'>
                                  {catalogs[p.id].error}
                                </p>
                              ) : catalogs[p.id]?.models ? (
                                catalogs[p.id].models!.length ? (
                                  <div className='oauth-accounts__catalog-items'>
                                    {catalogs[p.id].models!.map((m) => (
                                      <Tag key={m}>{m}</Tag>
                                    ))}
                                  </div>
                                ) : (
                                  <p className='oauth-accounts__caption'>
                                    {tr('oauthAccounts.noModelAccess', 'The provider returned no available models.')}
                                  </p>
                                )
                              ) : p.models?.length ? (
                                <div className='oauth-accounts__catalog-items'>
                                  {p.models.map((m) => (
                                    <Tag key={m}>{m}</Tag>
                                  ))}
                                </div>
                              ) : (
                                <p className='oauth-accounts__caption'>
                                  {tr(
                                    'oauthAccounts.fetchModelHint',
                                    'Refresh available models to see this account’s catalog.'
                                  )}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className='oauth-accounts__empty'>
                      <strong>{tr('oauthAccounts.empty', 'No connected accounts yet')}</strong>
                      {tr('oauthAccounts.emptyHint', 'Connect a new account below.')}
                    </div>
                  )}
                </section>
                {preset && (
                  <section
                    className='oauth-accounts__section'
                    aria-label={tr('oauthAccounts.connectNew', 'Connect a new account')}
                  >
                    <div className='oauth-accounts__heading'>
                                            <h3>{tr('oauthAccounts.connectNew', 'Connect a new account')}</h3>
                    </div>
                    {kind === 'openai' && (
                      <div className='oauth-accounts__method'>
                        <div className='oauth-accounts__method-icon' aria-hidden='true'>↗</div>
                        <div className='oauth-accounts__method-copy'>
                          <strong>{tr('oauthAccounts.codexNativeTitle','Connect Codex CLI')}</strong>
                          <p className='oauth-accounts__caption'>{tr('oauthAccounts.codexNativeHint','Use Codex-managed sign-in without a Tomny client ID. Models run in Codex Agent; no token is exported to the gateway.')}</p>
                          {nativeCodexError && <p role='alert'>{tr('oauthAccounts.codexNativeError','Could not check the Codex CLI account.')}</p>}
                          {nativeCodex?.status==='pending' && <p role='status'>{tr('oauthAccounts.codexNativePending','Finish signing in in your browser, then check again.')}</p>}
                          {nativeCodex?.status==='unavailable' && <p>{tr('oauthAccounts.codexNativeUnavailable','Codex CLI not found. Install the official Codex CLI first.')}</p>}
                          {nativeCodex?.status==='other-account' && <p>{tr('oauthAccounts.codexNativeOther','Codex uses another authentication method. Tomny will not overwrite it.')}</p>}
                          {nativeCodex?.status==='signed-out' && <p>{tr('oauthAccounts.codexNativeSignedOut','Codex CLI is signed out')}</p>}
                          {nativeCodex?.status==='connected' && <>
                            <p>{tr('oauthAccounts.codexNativeConnected','Codex CLI account connected')} · {nativeCodex.identity} {nativeCodex.plan && <Tag>{nativeCodex.plan}</Tag>}</p>
                            <details><summary>{tr('oauthAccounts.codexNativeCatalog','Codex model catalog (individual inference access not verified)')} ({nativeCodex.models?.length ?? 0})</summary>
                              {nativeCodex.models?.map(model=><div key={model.key}>{model.label}</div>)}
                            </details>
                            <p>{tr('oauthAccounts.codexNativeUsage','Limits reported by Codex CLI')}</p>
                            {nativeCodex.windows?.length ? nativeCodex.windows.map(w=><div key={w.kind}>{w.minutes ? w.minutes/60+' h' : w.kind} · {w.usedPercent}%</div>) : <p>{tr('oauthAccounts.codexNativeNoUsage','Usage limits unavailable.')}</p>}
                          </>}
                        </div>
                        <Button type='primary' loading={nativeCodexBusy} disabled={nativeCodexBusy} onClick={()=>void nativeCodexAction(nativeCodex?.status==='signed-out'?'connect':'read')}>{nativeCodex?.status==='signed-out'?tr('oauthAccounts.codexNativeLogin','Sign in via Codex'):tr('oauthAccounts.codexNativeCheck','Check account')}</Button>
                        {nativeCodex?.status==='pending' && <Button disabled={nativeCodexBusy} onClick={()=>void nativeCodexAction('cancel')}>{tr('oauthAccounts.cancel','Cancel')}</Button>}
                      </div>
                    )}
                    <div className='oauth-accounts__method'>
                      <div className='oauth-accounts__method-icon' aria-hidden='true'>
                        ↗
                      </div>
                      <div className='oauth-accounts__method-copy'>
                        <strong>
                          {kind === 'openai'
                            ? tr('oauthAccounts.codexOAuth', 'Codex OAuth')
                            : tr('oauthAccounts.oauthMethod', 'OAuth sign-in')}
                        </strong>
                        <p className='oauth-accounts__caption'>
                          {kind === 'openai' ? (
                            configuredKinds.has('codex') ? (
                              tr(
                                'oauthAccounts.codexUsageHint',
                                'Connect using Codex OAuth to access the models and limits granted to your account.'
                              )
                            ) : (
                              tr(
                                'oauthAccounts.codexRegistrationNeeded',
                                'Codex requires a Tomny-specific OAuth registration authorized by OpenAI for Codex. Automatic ChatGPT registration is not compatible.'
                              )
                            )
                          ) : (
                            <>
                              {preset.flow === 'device'
                                ? tr('oauthAccounts.device', 'Device sign-in')
                                : tr('oauthAccounts.browser', 'Browser sign-in')}{' '}
                              ·{' '}
                              {tr(
                                'oauthAccounts.autoIdentity',
                                'Account information is obtained from the provider when available.'
                              )}
                            </>
                          )}
                        </p>
                      </div>
                      <Button
                        type='primary'
                        loading={busy}
                        disabled={
                          busy ||
                          !configuredKinds.has(preset.id) ||
                          (preset.projectRequired && !isGoogleProjectId(project.trim()))
                        }
                        onClick={() => void add()}
                      >
                        {kind === 'openai'
                          ? tr('oauthAccounts.signInCodexOnly', 'Connect Codex')
                          : tr('oauthAccounts.signIn', 'Sign in')}
                      </Button>
                      {kind === 'openai' && !configuredKinds.has('codex') && (
                        <div className='oauth-accounts__method-field'>
                          <p className='oauth-accounts__caption'>
                            {tr(
                              'oauthAccounts.codexRegistrationSteps',
                              'Deployment configuration: TOMNY_OPENAI_OAUTH_CLIENT_ID must contain an approved client ID, then restart Tomny. Codex quota access requires separate provider authorization.'
                            )}
                          </p>
                        </div>
                      )}
                      {preset.projectRequired && (
                        <label className='oauth-accounts__field oauth-accounts__method-field'>
                          <span>{tr('oauthAccounts.project', 'Google Cloud project ID')}</span>
                          <Input value={project} onChange={setProject} disabled={busy} placeholder='my-project-id' />
                        </label>
                      )}
                    </div>

                    {(() => {
                      const clientFields = providerOAuthClientFields(preset.id);
                      if (!clientFields) return null;
                      const currentConfig = configByKind[preset.id];
                      return (
                        <div className='oauth-accounts__method'>
                          <div className='oauth-accounts__method-icon' aria-hidden='true'>
                            ⚙
                          </div>
                          <div className='oauth-accounts__method-copy'>
                            <strong>{tr('oauthAccounts.clientConfigTitle', 'OAuth Client ID')}</strong>
                            <p className='oauth-accounts__caption'>
                              {currentConfig?.source === 'default'
                                ? tr(
                                    'oauthAccounts.clientConfigEnv',
                                    'Using deployment environment configuration.'
                                  ) + (currentConfig.maskedClientId ? ' (' + currentConfig.maskedClientId + ')' : '')
                                : currentConfig?.source === 'saved'
                                  ? tr(
                                      'oauthAccounts.clientConfigUser',
                                      'Using your saved Client ID (encrypted in local vault).'
                                    ) + (currentConfig.maskedClientId ? ' (' + currentConfig.maskedClientId + ')' : '')
                                  : tr(
                                      'oauthAccounts.clientConfigHint',
                                      'Enter an OAuth Client ID approved for this provider. Stored encrypted locally; provider terms apply.'
                                    )}
                            </p>
                          </div>
                          {currentConfig?.source === 'saved' && (
                            <Button
                              size='small'
                              status='danger'
                              loading={clientConfigBusy}
                              disabled={busy || clientConfigBusy}
                              onClick={() => void clearClientConfig()}
                            >
                              {tr('oauthAccounts.clearClientConfig', 'Clear')}
                            </Button>
                          )}
                          {currentConfig?.source !== 'default' && (
                            <div className='oauth-accounts__method-field flex flex-col gap-8px'>
                              <label className='oauth-accounts__field'>
                                <span>{tr('oauthAccounts.clientIdLabel', 'Client ID')}</span>
                                <Input
                                  value={clientIdInput}
                                  onChange={setClientIdInput}
                                  disabled={busy || clientConfigBusy}
                                  placeholder={tr('oauthAccounts.clientIdPlaceholder', 'Paste approved OAuth Client ID')}
                                />
                              </label>
                              {clientFields.clientSecret && (
                                <label className='oauth-accounts__field'>
                                  <span>
                                    {clientFields.clientSecret === 'required'
                                      ? tr('oauthAccounts.clientSecretRequired', 'Client Secret')
                                      : tr('oauthAccounts.clientSecretOptional', 'Client Secret (optional)')}
                                  </span>
                                  <Input
                                    type='password'
                                    value={clientSecretInput}
                                    onChange={setClientSecretInput}
                                    disabled={busy || clientConfigBusy}
                                    placeholder='••••••••'
                                  />
                                </label>
                              )}
                              {clientFields.quotaProject && (
                                <label className='oauth-accounts__field'>
                                  <span>{tr('oauthAccounts.quotaProjectLabel', 'Google Cloud Quota Project')}</span>
                                  <Input
                                    value={quotaProjectInput}
                                    onChange={setQuotaProjectInput}
                                    disabled={busy || clientConfigBusy}
                                    placeholder='my-quota-project'
                                  />
                                </label>
                              )}
                              {clientFields.scope && (
                                <label className='oauth-accounts__field'>
                                  <span>{tr('oauthAccounts.scopeOptional', 'Scope (optional)')}</span>
                                  <Input
                                    value={scopeInput}
                                    onChange={setScopeInput}
                                    disabled={busy || clientConfigBusy}
                                    placeholder='default'
                                  />
                                </label>
                              )}
                              {clientConfigError && <p role='alert'>{clientConfigError}</p>}
                              <div>
                                <Button
                                  type='outline'
                                  loading={clientConfigBusy}
                                  disabled={
                                    busy ||
                                    clientConfigBusy ||
                                    !clientIdInput.trim() ||
                                    (clientFields.clientSecret === 'required' && !clientSecretInput.trim()) ||
                                    (clientFields.quotaProject === true && !isGoogleProjectId(quotaProjectInput.trim()))
                                  }
                                  onClick={() => void saveClientConfig()}
                                >
                                  {tr('oauthAccounts.saveClientConfig', 'Save Client ID')}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {preset.id === 'glm' && (
                      <p className='oauth-accounts__caption'>
                        GLM uses its approved project-token registration. It does not use a standard OAuth Client ID.
                      </p>
                    )}

                    <div className='oauth-accounts__method'>
                      <div className='oauth-accounts__method-icon' aria-hidden='true'>
                        ⇥
                      </div>
                      <div className='oauth-accounts__method-copy'>
                        <strong>{tr('oauthAccounts.sdkImport', 'Import via SDK')}</strong>
                        <p className='oauth-accounts__caption'>
                          {sdkKinds.has(preset.id)
                            ? tr(
                                'oauthAccounts.sdkHint',
                                'Use the local SDK’s signed-in account. Tomny stores only the linked identity, not its token.'
                              )
                            : tr(
                                'oauthAccounts.sdkUnavailable',
                                'No approved account-import integration is available for this provider yet.'
                              )}
                        </p>
                      </div>
                      <Button type='outline' disabled={busy || !sdkKinds.has(preset.id)} onClick={() => void add(true)}>
                        {tr('oauthAccounts.import', 'Import')}
                      </Button>
                    </div>
                  </section>
                )}
              </>
            )}
            {pendingId && (
              <div className='oauth-accounts__waiting' role='status'>
                <div className='oauth-accounts__caption'>
                  {tr('gatewayOAuthWaiting', 'Waiting for browser authorization…')}
                </div>
                <Button size='small' status='danger' onClick={() => void cancelLogin()}>
                  {tr('gatewayOAuthCancel', 'Cancel sign-in')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};
export default ProviderAccountsModal;
