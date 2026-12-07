/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PackageListing } from '@/common/packages';
import type { PackageSurfaceAiAccessConsentDisplay } from '@/common/types/platform/electron';
import { Alert, Button, Card, Message, Modal, Spin, Tag } from '@arco-design/web-react';
import { ApplicationOne, CheckOne, Left, Lock, Shield } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getFirstRunnablePackageModule } from '../PackageAppHost';
import { isPackageListingInstalled } from '../installedPackageApps';
import { packageClient } from '../packageClient';
import { PackageSecretsSection } from './PackageSecretsSection';
import SkillDocumentModal from '@/renderer/components/skills/SkillDocumentModal';
import { PackageConnectionsSection } from './connections/PackageConnectionsSection';
import { ConnectorSetupSection } from './connectors/ConnectorSetupSection';
import styles from './StoreProductDetail.module.css';
import storeStyles from '../StoreExperience.module.css';
import { canEnablePackageListing, describePackage, STORE_CATEGORY_INFO } from '../storePresentation';
import { requestPackagePermissionUpdateConsent } from './permissionConsent';
import PackagePermissionDisclosure from './PackagePermissionDisclosure';
import PackageSettingsSection from './PackageSettingsSection';
import { requestPackageInstallPermissionConsent } from './packageInstallConsent';

/** The Hub shell refreshes its app list when the installed package set changes. */
const notifyPackagesChanged = (): void => {
  window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
};

type StoreProductDetailProps = {
  packageId: string;
  onBack: () => void;
  onOpen: (packageId: string, moduleId: string) => void;
};

const formatPackageSize = (bytes: number | undefined, locale: string): string => {
  if (!bytes || bytes <= 0) return '—';
  const megabytes = bytes / (1024 * 1024);
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: megabytes >= 1 ? 'megabyte' : 'kilobyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(megabytes >= 1 ? megabytes : bytes / 1024);
};

/** Formats a signed integer-minor offer for display only; commerce decisions stay in Main. */
const formatOfferPrice = (amountMinor: number, currency: string, locale: string): string => {
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
  return formatter.format(amountMinor / 10 ** fractionDigits);
};

const StoreProductDetail: React.FC<StoreProductDetailProps> = ({ packageId, onBack, onOpen }) => {
  const { t, i18n } = useTranslation();
  const [listing, setListing] = useState<PackageListing>();
  const [loading, setLoading] = useState(true);
  const [viewedSkill, setViewedSkill] = useState<string>();
    const [busy, setBusy] = useState(false);
  const operationLock = useRef(false);
  const [connectBlenderAfterInstall, setConnectBlenderAfterInstall] = useState(false);
  const [error, setError] = useState<string>();
  const [surfaceAiConsents, setSurfaceAiConsents] = useState<readonly PackageSurfaceAiAccessConsentDisplay[]>([]);
  const [surfaceAiBusyOperation, setSurfaceAiBusyOperation] = useState<string>();
  const [failedScreenshots, setFailedScreenshots] = useState<Set<string>>(() => new Set());

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(undefined);
    try {
      const packages = await packageClient.list();
      const nextListing = packages.find((item) => item.manifest.id === packageId);
      setListing(nextListing);
      const accessApi = window.electronAPI?.packageSurfaceAiAccess;
      if (!accessApi || nextListing?.state !== 'installed' || !nextListing.enabled) {
        setSurfaceAiConsents([]);
      } else {
        const result = await accessApi.listConsents({ packageId });
        setSurfaceAiConsents(result.ok ? result.consents : []);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, [packageId]);

  useEffect(() => {
    setFailedScreenshots(new Set());
    void load();
  }, [load]);

  const installed = listing ? isPackageListingInstalled(listing) : false;
  const hasLocalInstall = Boolean(listing?.installedVersion);
  const runnableModule = useMemo(() => (listing ? getFirstRunnablePackageModule(listing) : undefined), [listing]);
  const requiresPayment = Boolean(listing?.offer?.active && listing.offer.price.amountMinor > 0);

    const installOrUpdate = async (autoEnable = false): Promise<boolean> => {
        if (!listing || operationLock.current || !listing.compatible || requiresPayment || listing.revoked) return false;
    operationLock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const id = listing.manifest.id;
      const redownload = listing.state === 'needs-download';
      if (!listing.installedVersion && !(await requestPackageInstallPermissionConsent(listing.manifest.permissions, t))) {
        return false;
      }
      const permissionConsentId = await requestPackagePermissionUpdateConsent(id, t);
            if (permissionConsentId === null) return false;
      const installedListing = permissionConsentId
        ? await packageClient.install(id, permissionConsentId)
        : await packageClient.install(id);
      setListing(installedListing);
      notifyPackagesChanged();
      // Design 4.7.1: a manual re-download enables the package after a successful install. Enable runs admission in
      // Main. A failed check leaves the package installed and disabled, and its error is shown by the catch below.
            if ((redownload || autoEnable) && installedListing.state === 'installed' && !installedListing.enabled) {
        setListing(await packageClient.enable(id));
                notifyPackagesChanged();
      }
      return installedListing.state === 'installed';
    } catch (operationError) {
      const message = operationError instanceof Error ? operationError.message : String(operationError);
      setError(message);
            Message.error(message);
      return false;
        } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };

  /** Only the Store's verified package installer may download Blender support. */
  const connectBlenderSupport = (): void => {
    if (listing?.manifest.id !== 'com.tomni.connector.blender') return;
    Modal.confirm({
      title: 'Tomny Blender Support',
      content: (
        <div data-testid='blender-support-install-confirm'>
          <p>{i18n.language.startsWith('vi')
            ? 'Tải và cài gói Tomny Blender Support để kết nối Blender?'
            : 'Download and install Tomny Blender Support to connect to Blender?'}</p>
          <p>{i18n.language.startsWith('vi')
            ? 'Gói chứa 30 tool, add-on Blender và cầu nối cục bộ có xác thực. Cài đặt Blender và quyền MCP được xác nhận riêng.'
            : 'Includes 30 tools, a Blender add-on and an authenticated local bridge. Blender setup and MCP permissions need separate approval.'}</p>
          <p>{listing.manifest.publisherId} · {formatPackageSize(listing.manifest.artifact?.sizeBytes, i18n.resolvedLanguage || i18n.language)}</p>
        </div>
      ),
      okText: t('guid.hubHome.storeDetail.install'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        if (await installOrUpdate(true)) setConnectBlenderAfterInstall(true);
      },
    });
  };

  const removePackage = async (): Promise<void> => {
        if (!listing || operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      setListing(await packageClient.uninstall(listing.manifest.id));
      notifyPackagesChanged();
    } catch (operationError) {
      const message = operationError instanceof Error ? operationError.message : String(operationError);
      // The removal may have partly or fully applied before the error: resync from the service.
      await load();
      notifyPackagesChanged();
      setError(message);
      Message.error(message);
        } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };

  const updateInstalledPackage = async (operation: (id: string) => Promise<PackageListing>): Promise<void> => {
        if (!listing || operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      setListing(await operation(listing.manifest.id));
      notifyPackagesChanged();
    } catch (operationError) {
      const message = operationError instanceof Error ? operationError.message : String(operationError);
      setError(message);
      Message.error(message);
        } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };

  const confirmRemoval = (): void => {
    if (!listing) return;
    Modal.confirm({
      title: t('guid.hubHome.storeDetail.removeTitle', { name: listing.manifest.name }),
      content: (
        <>
          <p>{t('guid.hubHome.storeDetail.removeDescription')}</p>
          <p data-testid='store-product-uninstall-notice'>
            {t('guid.hubHome.sync.uninstallNotice', { name: listing.manifest.name })}
          </p>
        </>
      ),
      okText: t('common.remove'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: removePackage,
    });
  };

  const requestSurfaceAiAccess = async (operationId: string): Promise<void> => {
    const accessApi = window.electronAPI?.packageSurfaceAiAccess;
    if (!accessApi) {
      Message.error(t('guid.hubHome.storeDetail.aiAccessUnavailable'));
      return;
    }
    setSurfaceAiBusyOperation(operationId);
    try {
      const result = await accessApi.requestChallenge({ packageId, operationId });
      if (!result.ok || !('challenge' in result)) {
        Message.error(t('guid.hubHome.storeDetail.aiAccessUnavailable'));
        return;
      }
      const { challenge } = result;
      Modal.confirm({
        title: t('guid.hubHome.storeDetail.aiAccessConfirmTitle'),
        content: (
          <div className='flex flex-col gap-3' data-testid='store-product-ai-access-challenge'>
            <p className='m-0 text-secondary'>
              {t('guid.hubHome.storeDetail.aiAccessConfirmDescription', {
                operation: challenge.operationId,
                capability: challenge.capability,
              })}
            </p>
            <dl className='m-0 grid grid-cols-[minmax(132px,auto)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm'>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmPackage')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-package'>
                {`${challenge.packageId} · ${challenge.packageVersion}`}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmPublisher')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-publisher'>
                {challenge.publisherId}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmOperation')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-operation'>
                {challenge.operationId}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmCapability')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-capability'>
                {challenge.capability}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmSecretUse')}</dt>
              <dd className='m-0' data-testid='store-product-ai-access-challenge-secret-use'>
                {challenge.secretUse
                  ? t('guid.hubHome.storeDetail.aiAccessConfirmSecretUseYes')
                  : t('guid.hubHome.storeDetail.aiAccessConfirmSecretUseNo')}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmDataClasses')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-data-classes'>
                {challenge.dataClasses.join(', ') || t('guid.hubHome.storeDetail.aiAccessConfirmNone')}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmDestinations')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-destinations'>
                {challenge.destinationIds.join(', ') || t('guid.hubHome.storeDetail.aiAccessConfirmNone')}
              </dd>
              <dt>{t('guid.hubHome.storeDetail.aiAccessConfirmExpiresAt')}</dt>
              <dd className='m-0 break-all' data-testid='store-product-ai-access-challenge-expires-at'>
                <time dateTime={challenge.expiresAt}>{challenge.expiresAt}</time>
              </dd>
            </dl>
          </div>
        ),
        okText: t('guid.hubHome.storeDetail.aiAccessAllow'),
        cancelText: t('common.cancel'),
        onOk: async () => {
          const confirmation = await accessApi.confirmChallenge({ challengeId: challenge.challengeId, approved: true });
          if (!confirmation.ok || !('approved' in confirmation) || !confirmation.approved) {
            Message.error(t('guid.hubHome.storeDetail.aiAccessUnavailable'));
            return;
          }
          Message.success(t('guid.hubHome.storeDetail.aiAccessGranted'));
          await load();
        },
        onCancel: () => {
          void accessApi.confirmChallenge({ challengeId: challenge.challengeId, approved: false });
        },
      });
    } finally {
      setSurfaceAiBusyOperation(undefined);
    }
  };

  const revokeSurfaceAiAccess = async (consentId: string): Promise<void> => {
    const accessApi = window.electronAPI?.packageSurfaceAiAccess;
    if (!accessApi) return;
    setSurfaceAiBusyOperation(consentId);
    try {
      const result = await accessApi.revokeConsent({ consentId });
      if (!result.ok || !('revoked' in result) || !result.revoked) {
        Message.error(t('guid.hubHome.storeDetail.aiAccessUnavailable'));
        return;
      }
      Message.success(t('guid.hubHome.storeDetail.aiAccessRevoked'));
      await load();
    } finally {
      setSurfaceAiBusyOperation(undefined);
    }
  };

  if (loading) {
    return (
      <div className={styles.centerState} data-testid='store-product-loading'>
        <Spin tip={t('common.loading')} />
      </div>
    );
  }

  if (!listing) {
    return (
      <Card className={styles.errorCard} bordered data-testid='store-product-unavailable'>
        <ApplicationOne theme='outline' size={32} fill='currentColor' />
        <strong>{t('guid.hubHome.storeDetail.notFound')}</strong>
        <p>{error}</p>
        <div className={styles.errorActions}>
          <Button type='secondary' icon={<Left theme='outline' size={14} />} onClick={onBack}>
            {t('guid.hubHome.storeDetail.back')}
          </Button>
          <Button type='primary' onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </div>
      </Card>
    );
  }

    const { manifest } = listing;
  const vi = (i18n?.language ?? 'en').startsWith('vi');
  const tr=(vn:string,en:string)=>vi?vn:en;
  const presentation=describePackage(manifest);
  const categoryInfo=STORE_CATEGORY_INFO[presentation.category];
  const AppIcon = ApplicationOne;
    const signedFirstParty = listing.trust === 'signed-first-party';
  const artifactTrust = listing.installedTrust ?? listing.trust;
  const verified = !listing.revoked && (artifactTrust === 'signed-first-party' || artifactTrust === 'signed-store');
  const statusKey = listing.updateAvailable
    ? 'guid.hubHome.storeDetail.updateAvailable'
    : !listing.compatible
      ? 'guid.hubHome.storeDetail.incompatible'
      : listing.state === 'quarantined'
        ? 'guid.hubHome.storeDetail.quarantined'
        : listing.state === 'needs-download'
          ? 'guid.hubHome.storeDetail.needsDownload'
        : installed
          ? 'guid.hubHome.storeDetail.installed'
          : 'guid.hubHome.storeDetail.available';
  const screenshots = (manifest.screenshots ?? []).filter((screenshot) => !failedScreenshots.has(screenshot.url));
  const packageSettings = listing.installedManifest?.contributions?.ide?.settings ?? [];
  const canEnable = canEnablePackageListing(listing);

  const markScreenshotFailed = (url: string): void => {
    setFailedScreenshots((current) => new Set(current).add(url));
  };

  return (
    <article className={styles.detail} data-testid='store-product-detail'>
      <Button type='text' className={styles.backButton} icon={<Left theme='outline' size={14} />} onClick={onBack}>
        {t('guid.hubHome.storeDetail.back')}
      </Button>

            {error && <Alert type='error' content={error} closable onClose={() => setError(undefined)} />}
            {listing.state === 'needs-download' && (
        <div role='status' data-testid='store-product-repair-reason'>
          <Alert type='warning' content={i18n.language.startsWith('vi')
            ? 'Không tìm thấy thư mục tệp cài đặt của phiên bản đã lưu. Package đã tắt để tránh chạy khi thiếu tệp. Chọn Tải lại để Store tải và xác minh chữ ký trước khi bật lại.'
            : 'The installed version folder is missing. The package is disabled to prevent running with missing files. Download again to retrieve and verify the signed package before enabling it.'} />
        </div>
      )}
      {!listing.compatible && (
        <Alert type='warning' content={`Package yêu cầu Tomny ${manifest.engines.tomni}. Phiên bản ứng dụng hiện tại không đáp ứng yêu cầu; hãy cập nhật Tomny hoặc cài bản package tương thích.`} />
      )}
      {listing.revoked && <Alert type='error' content='Chữ ký hoặc quyền tin cậy của package đã bị thu hồi. Không thể bật hoặc cài cho tới khi có bản phát hành hợp lệ.' />}
      {installed && !listing.enabled && (listing.installedTrust ?? listing.trust) === 'dev-signed' && !canEnable && (
        <Alert
          type='error'
          content={tr('Không thể bật package vì bằng chứng nguồn, phiên bản, phạm vi cài đặt hoặc chữ ký build không đầy đủ/không khớp. Hãy cài lại bản Store hợp lệ.', 'This package cannot be enabled because its source, version, install scope or signed build evidence is missing or mismatched. Reinstall a valid Store release.')}
          data-testid='store-product-dev-provenance-blocked'
        />
      )}

      <Card className={styles.heroCard} bordered>
        <div className={styles.hero}>
          <div className={styles.appIcon}>
            <AppIcon theme='outline' size={38} fill='currentColor' />
          </div>
          <div className={styles.identity}>
            <div className={styles.eyebrow}>
              <span>{vi?categoryInfo.vi:categoryInfo.en}</span>
              <span>·</span>
              <span>{manifest.publisherId}</span>
            </div>
            <h2>{manifest.name}</h2>
            <p>{manifest.description}</p>
            <div className={styles.badges}>
              <Tag
                color={
                  listing.updateAvailable ? 'orange' : installed ? 'green' : listing.compatible ? 'arcoblue' : 'red'
                }
              >
                {t(statusKey)}
              </Tag>
                             {verified && <Tag icon={<Shield theme='outline' size={12} />}>{t('guid.hubHome.storeDetail.verified')}</Tag>}
               {artifactTrust === 'local-built' && <Tag color='purple'>Tạo trên máy này · không đồng bộ cloud</Tag>}
               {artifactTrust === 'unsigned-revoked' && <Tag color='red'>Khoá cục bộ đã thu hồi</Tag>}
              <Tag>{manifest.bundleKind}</Tag>
              {listing.offer?.active && (
                <Tag data-testid='store-product-offer'>
                  {t('guid.hubHome.storeDetail.price')}{' '}
                  {formatOfferPrice(
                    listing.offer.price.amountMinor,
                    listing.offer.price.currency,
                    i18n.resolvedLanguage || i18n.language
                  )}
                </Tag>
              )}
            </div>
          </div>
          <div className={styles.heroActions}>
            {installed && listing.enabled && runnableModule && (
              <Button
                type={listing.updateAvailable ? 'secondary' : 'primary'}
                long
                disabled={busy || listing.revoked}
                onClick={() => onOpen(manifest.id, runnableModule.id)}
                data-testid='store-product-open'
              >
                {t('manager.palette.open')}
              </Button>
            )}
                        {!installed && manifest.id === 'com.tomni.connector.blender' && (
              <Button type='primary' long loading={busy} disabled={!listing.compatible || requiresPayment || listing.revoked}
                onClick={connectBlenderSupport} data-testid='blender-support-connect-download'>
                Connect Blender
              </Button>
            )}
            {(!installed || listing.updateAvailable) && (
              <>
                <Button
                  type='primary'
                  long
                  loading={busy}
                  disabled={busy || !listing.compatible || requiresPayment || listing.revoked}

                  onClick={() => void installOrUpdate()}
                  data-testid={listing.state === 'needs-download' ? 'store-product-redownload' : 'store-product-installation'}
                >
                  {t(
                    listing.updateAvailable
                      ? 'guid.hubHome.storeDetail.update'
                      : listing.state === 'needs-download'
                        ? 'guid.hubHome.storeDetail.redownload'
                        : 'guid.hubHome.storeDetail.install'
                  )}
                </Button>
                {requiresPayment && (
                  <span className={styles.paymentNotice} data-testid='store-product-payment-unavailable'>
                    {t('guid.hubHome.storeDetail.paymentUnavailable')}
                  </span>
                )}
              </>
            )}
            {installed && !listing.enabled && (
              <Button
                type='primary'
                long
                loading={busy}
                disabled={busy || !canEnable}
                onClick={() => void updateInstalledPackage(packageClient.enable)}
                data-testid='store-product-enable'
              >
                {t('guid.hubHome.storeDetail.enable')}
              </Button>
            )}
            {installed && listing.enabled && (
              <Button
                type='secondary'
                long
                loading={busy}
                disabled={busy}
                onClick={() => void updateInstalledPackage(packageClient.disable)}
                data-testid='store-product-disable'
              >
                {t('guid.hubHome.storeDetail.disable')}
              </Button>
            )}
            {installed && listing.previousVersion && (
              <Button
                type='secondary'
                long
                disabled={busy}
                onClick={() => void updateInstalledPackage(packageClient.rollback)}
                data-testid='store-product-rollback'
              >
                {t('guid.hubHome.storeDetail.rollback')}
              </Button>
            )}
            {hasLocalInstall && (
              <Button
                type='secondary'
                status='danger'
                long
                disabled={busy}
                onClick={confirmRemoval}
                data-testid='store-product-remove'
              >
                {t('common.remove')}
              </Button>
            )}
          </div>
        </div>

        <div className={styles.metrics}>
          <div>
            <span>{t('common.version')}</span>
            <strong>{manifest.version}</strong>
          </div>
          <div>
            <span>{t('guid.hubHome.storeDetail.size')}</span>
            <strong>{formatPackageSize(manifest.artifact?.sizeBytes, i18n.resolvedLanguage || i18n.language)}</strong>
          </div>
          <div>
            <span>{t('guid.hubHome.storeDetail.compatibility')}</span>
            <strong>{manifest.engines.tomni}</strong>
          </div>
        </div>
      </Card>

            <section className={storeStyles.detailFacts} aria-label={tr('Cách sử dụng package','How to use this package')} data-testid='store-product-usage'>
        <PackagePermissionDisclosure permissions={manifest.permissions} />
        <div className={storeStyles.detailFact}><small>{tr('Nơi sử dụng','Use in')}</small><strong>{presentation.targets.join(', ')||presentation.moduleTitles.join(', ')||tr('Xem thành phần bên dưới','See components below')}</strong><p>{presentation.targets.length?tr('Môi trường đích theo khai báo; Core sẽ kiểm tra tương thích khi sử dụng.','Declared target; Core checks compatibility at runtime.'):vi?categoryInfo.viDescription:categoryInfo.enDescription}</p></div>
        <div className={storeStyles.detailFact}><small>{tr('Kết nối AI','AI access')}</small><strong>{presentation.operations.length?tr('Có khai báo quyền AI','AI access declared'):tr('Chưa khai báo AI trực tiếp','No direct AI declaration')}</strong><p>{presentation.operations.length?presentation.operations.map(op=>op.id).join(', '):tr('Không suy ra quyền Agent từ loại package.','Agent permissions are not inferred from package type.')}</p>{presentation.operations.length>0&&<p>{tr('Cần cấp quyền riêng; cài đặt không tự cấp quyền.','Separate consent required; installation grants no AI access.')}</p>}</div>
        <div className={storeStyles.detailFact}><small>{tr('Bắt đầu','Get started')}</small><strong>{installed?listing.enabled?tr('Đã cài và bật','Installed and enabled'):tr('Đã cài, chưa bật','Installed, disabled'):tr('Cài đặt trước','Install first')}</strong><p>{tr('Mở app hoặc thiết lập các thành phần và quyền trong trang này sau khi cài.','Open the app or configure its components and permissions here after installation.')}</p></div>
      </section>
      {installed && listing.enabled && listing.installedManifest?.aiAccess?.operations.length ? (
        <Card className={styles.sectionCard} bordered data-testid='store-product-ai-access'>
          <div className={styles.sectionHeading}>
            <div>
              <h3>{t('guid.hubHome.storeDetail.aiAccessTitle')}</h3>
              <p>{t('guid.hubHome.storeDetail.aiAccessDescription')}</p>
            </div>
            <Tag color='orange'>{t('guid.hubHome.storeDetail.aiAccessSeparateConsent')}</Tag>
          </div>
          <div className={styles.aiAccessList}>
            {listing.installedManifest.aiAccess.operations.map((operation) => {
              const consent = surfaceAiConsents.find(
                (candidate) =>
                  candidate.operationId === operation.id &&
                  candidate.packageVersion === listing.installedManifest?.version
              );
              return (
                <div className={styles.aiAccessOperation} key={operation.id}>
                  <div>
                    <strong>{operation.id}</strong>
                    <span>{operation.capability}</span>
                  </div>
                  {consent ? (
                    <Button
                      type='secondary'
                      status='danger'
                      size='small'
                      loading={surfaceAiBusyOperation === consent.consentId}
                      onClick={() => void revokeSurfaceAiAccess(consent.consentId)}
                      data-testid={`store-product-ai-revoke-${operation.id}`}
                    >
                      {t('guid.hubHome.storeDetail.aiAccessRevoke')}
                    </Button>
                  ) : (
                    <Button
                      type='primary'
                      size='small'
                      loading={surfaceAiBusyOperation === operation.id}
                      onClick={() => void requestSurfaceAiAccess(operation.id)}
                      data-testid={`store-product-ai-grant-${operation.id}`}
                    >
                      {t('guid.hubHome.storeDetail.aiAccessAllow')}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {installed ? (
        <>
          {packageSettings.length > 0 && (
            <PackageSettingsSection packageId={manifest.id} settings={packageSettings} />
          )}
          <PackageConnectionsSection
            packageId={manifest.id}
            onSecrets={() => document.getElementById('store-package-secrets')?.scrollIntoView({ behavior: 'smooth' })}
            onOpenSkill={(skillKey: string) => setViewedSkill(skillKey.split('/').pop() ?? skillKey)}
          />
                    <ConnectorSetupSection packageId={manifest.id} autoConnect={connectBlenderAfterInstall} />
          {viewedSkill ? (
            <SkillDocumentModal
              name={viewedSkill}
              packageId={manifest.id}
              packageName={manifest.name}
              onClose={() => setViewedSkill(undefined)}
            />
          ) : null}
          <div id='store-package-secrets'>
            <PackageSecretsSection packageId={manifest.id} />
          </div>
        </>
      ) : null}

      {screenshots.length > 0 ? (
        <section
          className={styles.screenshotGallery}
          aria-label={t('guid.hubHome.storeDetail.previewLabel')}
          data-testid='store-product-screenshots'
        >
          {screenshots.map((screenshot, index) => (
            <div key={screenshot.url} className={styles.screenshotFrame}>
              <img
                src={screenshot.url}
                alt={
                  screenshot.alt ??
                  t('guid.hubHome.storeDetail.previewImageAlt', {
                    name: manifest.name,
                    index: index + 1,
                  })
                }
                loading={index === 0 ? 'eager' : 'lazy'}
                onError={() => markScreenshotFailed(screenshot.url)}
              />
            </div>
          ))}
        </section>
      ) : (
        <section
          className={styles.preview}
          aria-label={t('guid.hubHome.storeDetail.whatsInside')}
          data-testid='store-product-capability-preview'
        >
          <div className={styles.previewCopy}>
            <span>{t('guid.hubHome.storeDetail.previewLabel')}</span>
            <h3>{t('guid.hubHome.storeDetail.previewTitle', { name: manifest.name })}</h3>
            <p>{t('guid.hubHome.storeDetail.previewDescription')}</p>
          </div>
          <div className={styles.modulePreview}>
            {manifest.modules.slice(0, 4).map((module, index) => (
              <div key={module.id} className={styles.previewModule}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>{module.title}</strong>
                <small>{module.surface}</small>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className={styles.contentGrid}>
        <div className={styles.primaryColumn}>
          <Card className={styles.sectionCard} bordered>
            <h3>{t('guid.hubHome.storeDetail.about')}</h3>
            <p>{manifest.description}</p>
            <div className={styles.tagList}>
              {manifest.tags.map((tag) => (
                <Tag key={tag}>{tag}</Tag>
              ))}
            </div>
          </Card>

          <Card className={styles.sectionCard} bordered>
            <h3>{t('guid.hubHome.storeDetail.whatsInside')}</h3>
            <div className={styles.moduleList}>
              {manifest.modules.map((module) => (
                <div key={module.id} className={styles.moduleRow}>
                  <span className={styles.moduleIcon}>
                    <ApplicationOne theme='outline' size={17} fill='currentColor' />
                  </span>
                  <div>
                    <strong>{module.title}</strong>
                    <p>{module.surface}</p>
                  </div>
                  {module.pinnable && <CheckOne theme='outline' size={15} className={styles.checkIcon} />}
                </div>
              ))}
            </div>
          </Card>

          <Card className={styles.sectionCard} bordered>
            <h3>{t('guid.hubHome.storeDetail.releaseNotes')}</h3>
            <strong>{t('guid.hubHome.storeDetail.currentRelease', { version: manifest.version })}</strong>
            <p>{t('guid.hubHome.storeDetail.releaseNotesBody')}</p>
          </Card>
        </div>

        <aside className={styles.secondaryColumn}>
          <Card className={styles.sectionCard} bordered>
            <h3>{t('guid.hubHome.storeDetail.developer')}</h3>
            <div className={styles.factList}>
              <div>
                <span>{t('guid.hubHome.storeDetail.publisher')}</span>
                <strong>{manifest.publisherId}</strong>
              </div>
              <div>
                <span>{t('guid.hubHome.storeDetail.packageType')}</span>
                <strong>{manifest.type}</strong>
              </div>
              <div>
                <span>{t('guid.hubHome.storeDetail.trust')}</span>
                <strong>
                  {t(signedFirstParty ? 'guid.hubHome.storeDetail.firstParty' : 'guid.hubHome.storeDetail.storeSigned')}
                </strong>
              </div>
            </div>
          </Card>

          <Card className={styles.sectionCard} bordered>
            <h3>
              <Lock theme='outline' size={16} fill='currentColor' />
              {t('guid.hubHome.storeDetail.permissions')}
            </h3>
            {manifest.permissions.length > 0 ? (
              <div className={styles.permissionList}>
                {manifest.permissions.map((permission) => (
                  <div key={permission}>
                    <CheckOne theme='outline' size={13} fill='currentColor' />
                    <span>{permission}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p>{t('guid.hubHome.storeDetail.noPermissions')}</p>
            )}
          </Card>

          <Card className={styles.sectionCard} bordered>
            <h3>{t('guid.hubHome.storeDetail.dependencies')}</h3>
            {manifest.dependencies.length > 0 ? (
              <div className={styles.factList}>
                {manifest.dependencies.map((dependency) => (
                  <div key={dependency.id}>
                    <strong>{dependency.id}</strong>
                    <span>{dependency.version}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p>{t('guid.hubHome.storeDetail.noDependencies')}</p>
            )}
          </Card>
        </aside>
      </div>
    </article>
  );
};

export default StoreProductDetail;
