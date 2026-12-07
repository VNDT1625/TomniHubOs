/**
 * Account app library prompts after sign-in (docs/platform/store-app-sync-design.md sections 4.2 to 4.5, T10).
 *
 * - First login (no onboarding row): the five default apps chooser (4.4).
 * - Suggest: account apps missing on this device, with a remembered decline (4.2).
 * - Extras: a notice only. It never asks a question and never removes anything (4.3).
 *
 * No network calls happen here. The account list and the decline go through window.electronAPI.accountLibrary (Main
 * owns the session). Local app records and the verified catalog come from the package IPC. A failed read shows
 * nothing and is never treated as a brand-new account.
 */
import type { PackageListing } from '@/common/packages';
import type { LibraryRow } from '@/common/packages/libraryContract';
import { Button, Checkbox, Modal, Radio } from '@arco-design/web-react';
import { ComponentCenter } from '@/renderer/components/settings/ComponentSetup';
import LocalVoicePanel from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/LocalVoicePanel';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_ONBOARDING_APPS } from '../guid/HubHome/sidebarPins';
import { isAvailableSignedAppPackage, isPackageListingInstalled } from './installedPackageApps';
import {
  decideLibraryPrompt,
  type LibraryDeviceApp,
  type LibraryPromptDecision,
} from './libraryPromptDecision';
import { packageClient } from './packageClient';
import { requestPackagePermissionUpdateConsent } from './StoreProductDetail/permissionConsent';
import { requestPackageInstallPermissionConsent } from './StoreProductDetail/packageInstallConsent';

type Option = Readonly<{ id: string; name: string; available: boolean; onDevice: boolean }>;
type Prompt = Readonly<{ kind: 'first-login' | 'suggest'; options: readonly Option[] }>;

/**
 * Per-viewer convenience only: the first-login chooser is not shown again on this device after it is answered.
 * The account onboarding row is the cross-device record; its write channel is not part of T7 yet.
 */
const firstLoginKey = (userId: string): string => `tomni.hub.package-restore-handled.${userId}`;

const readFirstLoginHandled = (userId: string): boolean => {
  try {
    return window.localStorage.getItem(firstLoginKey(userId)) === '1';
  } catch {
    return false;
  }
};

const markFirstLoginHandled = (userId: string): void => {
  try {
    window.localStorage.setItem(firstLoginKey(userId), '1');
  } catch {
    // storage can be unavailable: the chooser may then show again on the next login
  }
};

/** Remembers declines on the account (4.2.5). Best effort: a failed decline only means the app is asked again. */
const declineIds = async (packageIds: readonly string[]): Promise<void> => {
  const bridge = window.electronAPI?.accountLibrary;
  if (!bridge || packageIds.length === 0) return;
  await bridge.decline({ packageIds }).catch((): undefined => undefined);
};

/** Local records for the decision. A needs-download record counts as present; a Store trust hint marks extras. */
export const toLibraryDeviceApps = (listings: readonly PackageListing[]): LibraryDeviceApp[] =>
  listings
    .filter((listing) => listing.state === 'installed' || listing.state === 'needs-download')
    .map((listing) => ({
      packageId: listing.manifest.id,
      fromStore:
        listing.delivery === 'downloaded-package' &&
        (listing.trust === 'signed-store' || listing.trust === 'signed-first-party'),
    }));

/** Turns the pure decision into the rows a prompt shows. Returns null when nothing should be asked. */
export const buildLibraryPrompt = (
  decision: LibraryPromptDecision,
  availableIds: ReadonlySet<string>,
  deviceIds: ReadonlySet<string>,
): Prompt | null => {
  if (decision.kind === 'none') return null;
  if (decision.kind === 'suggest') {
    return {
      kind: 'suggest',
      options: decision.missing.map((row: LibraryRow): Option => ({
        id: row.packageId,
        name: row.name,
        available: true,
        onDevice: false,
      })),
    };
  }
  return {
    kind: 'first-login',
    options: DEFAULT_ONBOARDING_APPS.map((app): Option => ({
      id: app.id,
      name: app.name,
      available: availableIds.has(app.id),
      onDevice: deviceIds.has(app.id),
    })),
  };
};

const defaultSelection = (options: readonly Option[]): string[] =>
  options.filter((item) => item.available && !item.onDevice).map((item) => item.id);

export const PackageRestoreOnboarding: React.FC<{ userId?: string; ready: boolean }> = ({ userId, ready }) => {
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [packageListings, setPackageListings] = useState<PackageListing[]>([]);
  const [mode, setMode] = useState<'quick' | 'custom'>('quick');
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState<string>();
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [extrasCount, setExtrasCount] = useState(0);
  const [noticeOpen, setNoticeOpen] = useState(true);

  useEffect(() => {
    let alive = true;
        setPrompt(null);
    setMode('quick');
    setSelected([]);
    setFailed([]);
    setExtrasCount(0);
    setNoticeOpen(true);
    if (!userId || !ready) return () => { alive = false; };
    void (async () => {
      const bridge = window.electronAPI?.accountLibrary;
      if (!bridge) return;
      const [snapshot, listings] = await Promise.all([
        bridge.snapshot().catch((): null => null),
        packageClient.list().then(
          (items) => ({ ok: true as const, items }),
          () => ({ ok: false as const }),
        ),
      ]);
      // Unreachable account list or local inventory: no prompt and no notice.
      if (!alive || !snapshot?.ok || !listings.ok) return;
      setPackageListings(listings.items);
      const deviceApps = toLibraryDeviceApps(listings.items);
      const availableIds = new Set(
        listings.items.filter(isAvailableSignedAppPackage).map((item) => item.manifest.id),
      );
      const deviceIds = new Set(deviceApps.map((app) => app.packageId));
      const decision = decideLibraryPrompt({
        onboarding: snapshot.data.onboarding,
        rows: snapshot.data.rows,
        deviceApps,
        availableIds,
        declinedIds: new Set(snapshot.data.declinedIds),
      });
      setExtrasCount(decision.extrasCount);
      const next = buildLibraryPrompt(decision, availableIds, deviceIds);
      if (!next || (next.kind === 'first-login' && readFirstLoginHandled(userId))) return;
      setSelected(defaultSelection(next.options));
      setPrompt(next);
    })().catch(() => {
      // A failed check shows nothing; the next sign-in asks again.
    });
    return () => { alive = false; };
  }, [userId, ready]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
    const isFirstLogin = prompt?.kind === 'first-login';
  const refreshOptions = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await packageClient.refresh();
      const listings = await packageClient.list();
      setPackageListings(listings);
      const available = new Set(listings.filter(isAvailableSignedAppPackage).map(item => item.manifest.id));
      const installed = new Set(listings.filter(isPackageListingInstalled).map(item => item.manifest.id));
      setPrompt(current => current?.kind === 'first-login' ? { ...current, options: current.options.map(item => ({ ...item, available: available.has(item.id), onDevice: installed.has(item.id) })) } : current);
      if (mode === 'quick') setSelected(DEFAULT_ONBOARDING_APPS.filter(item => available.has(item.id) && !installed.has(item.id)).map(item => item.id));
    } catch {
      setFailed([t('guid.hubHome.layout.setupRefreshFailed', { defaultValue: 'Could not refresh the Store. Try again or continue without downloads.' })]);
    } finally { setRefreshing(false); }
  };

  /** "Không tải" or closing a suggest prompt declines every listed app; closing the chooser only remembers the answer. */
  const notNow = (): void => {
    if (!prompt) return;
    if (prompt.kind === 'suggest') {
      void declineIds(prompt.options.map((item) => item.id));
    } else if (userId) {
      markFirstLoginHandled(userId);
    }
    setPrompt(null);
  };

  const confirm = async (): Promise<void> => {
    if (!prompt || busy) return;
    setBusy(true);
    setFailed([]);
    setInstalling(undefined);
    // Unchecked suggestions are declined at confirm time (4.2.5). Chooser items are not declined.
    if (prompt.kind === 'suggest') {
      await declineIds(prompt.options.filter((item) => !selectedSet.has(item.id)).map((item) => item.id));
    }
    const errors: string[] = [];
        const retryIds: string[] = [];
    const installedIds: string[] = [];
    for (const item of prompt.options) {
      if (!selectedSet.has(item.id)) continue;
      if (!item.available) {
        retryIds.push(item.id);
        errors.push(t('guid.hubHome.layout.unavailableInstallError', { name: item.name }));
        continue;
      }
      try {
        setInstalling(item.name);
        const packageListing = packageListings.find((listing) => listing.manifest.id === item.id);
        if (!packageListing) {
          retryIds.push(item.id);
          errors.push(t('guid.hubHome.layout.unavailableInstallError', { name: item.name }));
          continue;
        }
        // Permission dialogs are sequential; never show several grant challenges together.
        // eslint-disable-next-line no-await-in-loop -- Permission dialogs and installs run one at a time.
        if (
          !packageListing.installedVersion &&
          !(await requestPackageInstallPermissionConsent(packageListing.manifest.permissions, t))
        ) {
          retryIds.push(item.id);
          errors.push(t('guid.hubHome.layout.installConsentCancelled', {
            name: item.name,
            defaultValue: `${item.name}: đã hủy duyệt quyền cài đặt.`,
          }));
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- Permission dialogs and installs run one at a time.
        const consentId = await requestPackagePermissionUpdateConsent(item.id, t);
        if (consentId === null) {
          retryIds.push(item.id);
          errors.push(t('guid.hubHome.layout.installConsentCancelled', {
            name: item.name,
            defaultValue: `${item.name}: đã hủy duyệt quyền cài đặt.`,
          }));
          continue;
        }
        // Main performs the verified download and filesystem transaction.
        // eslint-disable-next-line no-await-in-loop -- The signed installer is serialized for predictable recovery.
        await packageClient.install(item.id, consentId ?? undefined);
        installedIds.push(item.id);
      } catch (error) {
        // The install itself failed: the app stays out of the account list until a retry succeeds.
        retryIds.push(item.id);
        errors.push(t('guid.hubHome.layout.installAndOpenFailed', {
          name: item.name,
          reason: error instanceof Error ? error.message : t('guid.hubHome.layout.installUnknownError'),
        }));
        continue;
      }
      // Installed apps are enabled after the install succeeds (design 5.5). An enable failure keeps the app
      // installed and disabled, is reported for this app only, and never retries the install.
      try {
        // eslint-disable-next-line no-await-in-loop -- Enable runs admission for one app at a time.
        const listing = await packageClient.enable(item.id);
        if (!listing.enabled) {
          errors.push(t('guid.hubHome.layout.packageNotEnabled', { name: item.name }));
        }
      } catch {
        errors.push(t('guid.hubHome.layout.packageNotEnabled', { name: item.name }));
      }
    }
    setInstalling(undefined);
    setBusy(false);
    if (errors.length > 0) {
      // Failed items stay in this prompt for this session only; completed installs are never repeated.
            setPrompt(current => current ? { ...current, options: current.options.map(item => installedIds.includes(item.id) ? { ...item, onDevice: true } : item) } : current);
      setSelected(retryIds);
            setFailed(errors);
      return;
    }
    if (prompt.kind === 'first-login' && userId) markFirstLoginHandled(userId);
    setPrompt(null);
  };

  return (
    <>
      <Modal
        visible={prompt !== null}
        unmountOnExit
        closable={!busy}
        maskClosable={false}
        title={t(isFirstLogin ? 'guid.hubHome.layout.firstLoginTitle' : 'guid.hubHome.sync.suggestTitle')}
        footer={null}
        onCancel={() => { if (!busy) notNow(); }}
        className='hub-package-onboarding'
      >
        <p className='hub-onboarding-description'>
          {prompt?.kind === 'suggest'
            ? t('guid.hubHome.sync.suggestDescription', { count: prompt.options.length })
            : t('guid.hubHome.layout.firstLoginDescription')}
        </p>
                {isFirstLogin && <div className='space-y-12px mb-12px'>
          <Radio.Group value={mode} disabled={busy || refreshing} onChange={value => {
            if (value !== 'quick' && value !== 'custom') return;
            setMode(value);
            if (value === 'quick' && prompt) setSelected(defaultSelection(prompt.options));
          }} direction='vertical' data-testid='onboarding-mode'>
            <Radio value='quick'>{t('guid.hubHome.layout.setupQuick', { defaultValue: 'Quick Setup — download recommended apps, keep existing AI settings' })}</Radio>
            <Radio value='custom'>{t('guid.hubHome.layout.setupCustom', { defaultValue: 'Custom Setup — choose apps and optional AI components' })}</Radio>
          </Radio.Group>
          <div className='max-h-40vh overflow-y-auto space-y-12px'>
            <ComponentCenter compact={mode === 'quick'} active />
            {mode === 'custom' && <div id='component-voice-models'><LocalVoicePanel /></div>}
          </div>
          <div className='flex items-center justify-between gap-8px'>
            <strong>{t('guid.hubHome.layout.setupApps', { defaultValue: 'Recommended applications' })}</strong>
            <Button size='mini' disabled={busy} loading={refreshing} onClick={() => void refreshOptions()}>{t('common.refresh')}</Button>
          </div>
        </div>}
        <div className='hub-onboarding-options' data-testid='hub-onboarding-options'>
          {prompt?.options.map((item) => (
            <label className='hub-onboarding-option' key={item.id}>
              <Checkbox
                checked={item.onDevice || selectedSet.has(item.id)}
                disabled={busy || refreshing || !item.available || item.onDevice || (isFirstLogin && mode === 'quick')}
                onChange={(checked) => setSelected((current) =>
                  checked ? [...current.filter((id) => id !== item.id), item.id] : current.filter((id) => id !== item.id)
                )}
              />
              <span>{item.name}</span>
              {item.onDevice && <small>{t('guid.hubHome.layout.installedPackage')}</small>}
              {!item.available && !item.onDevice && (
                <small title={t('guid.hubHome.layout.packageUnavailableHint', { defaultValue: 'Chưa có package đã ký tương thích với phiên bản Tomny hiện tại' })}>
                  {t('guid.hubHome.layout.packageUnavailable', { defaultValue: 'Chưa có bản tương thích' })}
                </small>
              )}
            </label>
          ))}
        </div>
        {failed.length > 0 && (
          <div className='hub-onboarding-errors' role='alert'>
            {failed.map((error) => <p key={error}>{error}</p>)}
          </div>
        )}
        {installing && (
          <p className='hub-onboarding-progress' role='status'>
            {t('guid.hubHome.layout.installingPackage', { name: installing, defaultValue: `Đang cài đặt ${installing}…` })}
          </p>
        )}
        <div className='hub-onboarding-actions'>
          <Button disabled={busy || refreshing} onClick={notNow}>
            {t(isFirstLogin ? 'guid.hubHome.layout.skip' : 'guid.hubHome.sync.suggestDecline')}
          </Button>
          <Button type='primary' disabled={refreshing} loading={busy} onClick={() => void confirm()}>
            {t(isFirstLogin ? 'guid.hubHome.layout.installSelected' : 'guid.hubHome.sync.suggestConfirm')}
          </Button>
        </div>
      </Modal>
      {prompt === null && extrasCount > 0 && noticeOpen && (
        <div className='hub-library-notice' role='status' data-testid='hub-library-extras-notice'>
          <span>{t('guid.hubHome.sync.extrasNotice', { count: extrasCount })}</span>
          <Button size='mini' onClick={() => setNoticeOpen(false)}>
            {t('guid.hubHome.layout.skip')}
          </Button>
        </div>
      )}
    </>
  );
};

/**
 * Legacy restore builder kept only for its existing unit test (tests/unit/package-manager/cloudPackageLibrary.test.ts).
 * The mounted prompts above use decideLibraryPrompt instead; remove this with the cloud client cleanup (T12).
 */
export const buildRestorePrompt = (
  cloud: readonly { package_id: string; name: string }[],
  local: readonly PackageListing[],
  catalog: readonly PackageListing[]
): { kind: 'first-login' | 'restore'; options: { id: string; name: string; available: boolean }[] } | null => {
  const installed = new Set(local.filter(isPackageListingInstalled).map((item) => item.manifest.id));
  const available = new Set(catalog.filter(isAvailableSignedAppPackage).map((item) => item.manifest.id));
  if (cloud.length === 0 && installed.size > 0) return null;
  if (cloud.length > 0) {
    const missing = cloud.filter((item) => available.has(item.package_id) && !installed.has(item.package_id));
    return missing.length > 0
      ? { kind: 'restore', options: missing.map((item) => ({ id: item.package_id, name: item.name, available: true })) }
      : null;
  }
  return {
    kind: 'first-login',
    options: DEFAULT_ONBOARDING_APPS.map((item) => ({
      id: item.id,
      name: item.name,
      available: available.has(item.id),
    })),
  };
};
