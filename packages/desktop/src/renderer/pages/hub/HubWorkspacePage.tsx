import { HUB_APPS, parseRecentHubApps, type HubAppDefinition } from '@/renderer/pages/guid/HubHome/catalog';

import { useManagerStore } from '@/renderer/pages/manager/useManagerStore';
import type { PackageListing } from '@/common/packages';
import type { PublisherSubmissionNativeReceipt } from '@/common/types/platform/electron';
import {
  createStudioCompatibilityLegacyFallbackDestination,
  isStudioPackageGateNavigationState,
} from '@/common/packages/studioCompatibility';
import { Alert, Button, Card, Input, Message, Modal, Select, Tag } from '@arco-design/web-react';
import { EXTENSION_CATEGORIES, EXTENSION_FORMATS, extensionTags, storeCategories, type StoreCategory } from '@/common/integrations/extensions/compatibility';
import { AllApplication, Calendar, DashboardOne, Notes, Plus, Refresh, Right, Search, Time } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { isElectronDesktop } from '@/renderer/utils/platform';
import styles from './HubWorkspacePage.module.css';
import storeStyles from './StoreExperience.module.css';
import { STORE_CATEGORY_INFO, describePackage, packageMatchesQuery, listingStatus } from './storePresentation';
import { getFirstRunnablePackageModule, PackageAppHost } from './PackageAppHost';
import { isPackageListingInstalled } from './installedPackageApps';
import { packageClient } from './packageClient';
import StoreProductDetail from './StoreProductDetail';
import { requestPackagePermissionUpdateConsent } from './StoreProductDetail/permissionConsent';
import { requestPackageInstallPermissionConsent } from './StoreProductDetail/packageInstallConsent';
import { useAllCronJobs } from '@/renderer/pages/cron/useCronJobs';
import { StoreControls, type StoreFilter } from '@/renderer/pages/integrations/store/StoreControls';
import { LocalBuiltUpdateCheck } from '@/renderer/pages/integrations/store/LocalBuiltUpdateCheck';
import { ExtensionsTab, storeViewForPath } from '@/renderer/pages/integrations/extensions/ExtensionsTab';

export type HubWorkspaceKind = 'management' | 'store' | 'history' | 'package-app';

type HubWorkspacePageProps = {
  kind: HubWorkspaceKind;
  packageId?: string;
  moduleId?: string;
};

const RECENT_APPS_STORAGE_KEY = 'tomni.hub.recentApps';
/**
 * Search eligibility remains authoritative in the package service. This is a
 * display-only defensive order that puts already installed matches first.
 */
export const orderStorePackageListings = (listings: PackageListing[]): PackageListing[] =>
  listings.toSorted((left, right) => {
    const installationOrder = Number(right.state === 'installed') - Number(left.state === 'installed');
    if (installationOrder !== 0) return installationOrder;
    return left.manifest.id < right.manifest.id ? -1 : left.manifest.id > right.manifest.id ? 1 : 0;
  });

/** First-party legacy/internal entries are not discovery products. Keep existing installations manageable. */
const NON_DISCOVERY_PACKAGE_IDS = new Set(['com.tomni.company', 'com.tomni.studio', 'com.tomni.runtime-pilot']);

/** Browse the service's catalog, not the onboarding recommendations. */
export const isVisibleStorePackage = (listing: PackageListing): boolean => {
  if (listing.trust === 'local-built' || listing.installedTrust === 'local-built') return isPackageListingInstalled(listing);
      if (listing.manifest.publisherId === 'com.tomni' && NON_DISCOVERY_PACKAGE_IDS.has(listing.manifest.id)) {
    return listing.installedManifest !== undefined;
  }
  return listing.delivery === 'downloaded-package';
};

export const requiresPaidStoreActivation = (listing: PackageListing): boolean =>
  listing.offer?.active === true && listing.offer.price.amountMinor > 0;

const readRecentApps = (): HubAppDefinition[] => {
  if (typeof window === 'undefined') return [];
  const ids = parseRecentHubApps(window.localStorage.getItem(RECENT_APPS_STORAGE_KEY));
  return ids.map((id) => HUB_APPS.find((app) => app.id === id)).filter((app): app is HubAppDefinition => Boolean(app));
};

const HubWorkspacePage: React.FC<HubWorkspacePageProps> = ({ kind, packageId, moduleId }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const isPackageApp = kind === 'package-app' && Boolean(packageId) && Boolean(moduleId);
  const packageGateNavigationState = isStudioPackageGateNavigationState(location.state) ? location.state : undefined;
  const returnFromStorePackage = useCallback((): void => {
    if (!packageGateNavigationState) {
      navigate('/store');
      return;
    }
    navigate(createStudioCompatibilityLegacyFallbackDestination(packageGateNavigationState.navigationSearch), {
      state: packageGateNavigationState.navigationState,
    });
  }, [navigate, packageGateNavigationState]);
  const returnFromPackageApp = useCallback((): void => {
    if (!packageId) {
      navigate('/store');
      return;
    }
    navigate(`/store/package/${encodeURIComponent(packageId)}`);
  }, [navigate, packageId]);
  const openStorePackageModule = useCallback(
    (id: string, idModule: string): void => {
      const destination = `/apps/${encodeURIComponent(id)}/${encodeURIComponent(idModule)}`;
      if (packageGateNavigationState) {
        navigate(destination, { state: packageGateNavigationState });
        return;
      }
      navigate(destination);
    },
    [navigate, packageGateNavigationState]
  );
  const manager = useManagerStore();
  const { jobs: cronJobs } = useAllCronJobs();
  const [query, setQuery] = useState('');

  const recentApps = useMemo(readRecentApps, []);
  const titleKey =
    kind === 'management'
      ? 'guid.hubHome.shell.nav.manage'
      : kind === 'store'
        ? 'guid.hubHome.shell.store'
        : 'guid.hubHome.shell.nav.history';

  const subtitleKey = kind === 'management' ? 'manager.workspace.overviewSubtitle' : 'guid.hubHome.recentSubtitle';

  const isStoreList = kind === 'store' && !packageId;
  const searchKey = 'guid.hubHome.shell.searchPlaceholder';

  const visibleApps = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const source = recentApps.length > 0 ? recentApps : HUB_APPS.slice(0, 4);
    if (!normalizedQuery) return source;
    return source.filter((app) => t(app.labelKey).toLocaleLowerCase().includes(normalizedQuery));
  }, [query, recentApps, t]);

  return (
    <div className={`hub-page ${isPackageApp ? 'hub-page--package' : ''}`} data-testid={`hub-${kind}-page`}>
      {!isPackageApp && !isStoreList && (
        <header className='hub-page-heading'>
          <div>
            <h1>{t(titleKey)}</h1>
            {kind !== 'store' && <p>{t(subtitleKey)}</p>}
          </div>
          {kind !== 'store' && (
            <Button
              type='primary'
              icon={<Plus theme='outline' size={15} fill='currentColor' />}
              onClick={() => navigate(kind === 'management' ? '/manager/workspace' : '/studio')}
            >
              {t(kind === 'management' ? 'manager.tasks.create' : 'studio.create.action')}
            </Button>
          )}
        </header>
      )}

      {!packageId && !isPackageApp && kind !== 'store' && (
        <Input
          allowClear
          className='hub-page-search'
          prefix={<Search theme='outline' size={15} fill='currentColor' />}
          placeholder={t(searchKey)}
          value={query}
          onChange={setQuery}
        />
      )}

      {isPackageApp && packageId && moduleId ? (
        <PackageAppHost packageId={packageId} moduleId={moduleId} onBack={returnFromPackageApp} allowSandboxedWeb />
      ) : kind === 'store' && packageId ? (
        <StoreProductDetail packageId={packageId} onBack={returnFromStorePackage} onOpen={openStorePackageModule} />
      ) : kind === 'store' ? (
        <StoreContent />
      ) : kind === 'management' ? (
        <ManagementContent
          query={query}
          taskCount={manager.data.tasks.length}
          noteCount={manager.data.notes.length}
          eventCount={manager.data.events.length}
          coreCount={cronJobs.length || (isElectronDesktop() ? 1 : 0)}
          onOpenScheduled={() => navigate('/scheduled')}
          onOpen={() => navigate('/manager/workspace')}
        />
      ) : (
        <HistoryContent apps={visibleApps} onNavigate={navigate} />
      )}
    </div>
  );
};

const StoreContent: React.FC = () => {
  const { t, i18n } = useTranslation();
  const vi = (i18n?.language ?? 'en').startsWith('vi');
  const tr = (vn:string,en:string)=>vi?vn:en;
  const [developerView,setDeveloperView]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const navigate = useNavigate();
  const [packages, setPackages] = useState<PackageListing[]>([]);
  const [storeFilter, setStoreFilter] = useState<StoreFilter>('all');
  // `/store/extensions` (the header's Manage extensions) opens the Extensions tab; the tab buttons keep working.
  const location = useLocation();
    const [category,setCategory] = useState<StoreCategory|'all'>(() => storeViewForPath(location.pathname)==='extensions'?'extensions':'all');
  const [storeQuery,setStoreQuery] = useState('');
  const [target,setTarget] = useState('all');
  const [format,setFormat] = useState('all');
  const [manageExtensions,setManageExtensions] = useState(storeViewForPath(location.pathname)==='extensions');
  useEffect(() => {
    const extensions=storeViewForPath(location.pathname)==='extensions';
    setCategory(extensions?'extensions':'all');
    setManageExtensions(extensions);
    setDeveloperView(false);
  }, [location.pathname]);
  const chooseCategory=(value:StoreCategory|'all'):void=>{
    setCategory(value);setTarget('all');setFormat('all');setManageExtensions(false);setDeveloperView(false);
  };
  const surfaceOptions=useMemo(()=>[...new Set(packages.flatMap(item=>extensionTags(item.manifest.tags).map(ext=>ext.targetHost).filter((value):value is string=>Boolean(value))))].sort(),[packages]);
  const installedPackageIds = useMemo(
    () => packages.filter(isPackageListingInstalled).map((item) => item.manifest.id),
    [packages]
  );
  const visiblePackages = useMemo(
    () =>
            packages.filter(
        (item) =>
          isVisibleStorePackage(item) &&
          (category==='all'||storeCategories(item.manifest).includes(category)) &&
          packageMatchesQuery(item.manifest,storeQuery) &&
          (category!=='extensions'||(target==='all'&&format==='all')||extensionTags(item.manifest.tags).some(ext=>(target==='all'||ext.targetHost===target)&&(format==='all'||ext.format===format))) &&
          (storeFilter === 'all' ||
          (storeFilter === 'installed' && isPackageListingInstalled(item)) ||
                    (storeFilter === 'updates' && item.updateAvailable))
      ),
        [packages, storeFilter, category, storeQuery, target, format]
  );
  const [busyId, setBusyId] = useState<string>();

  const [refreshing, setRefreshing] = useState(false);
  const [submittingPublisherPackage, setSubmittingPublisherPackage] = useState(false);
  const [publisherSubmissionReceipt, setPublisherSubmissionReceipt] = useState<PublisherSubmissionNativeReceipt>();
  const [error, setError] = useState<string>();
  const loadEpoch = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const epoch = ++loadEpoch.current;
    try {
      setError(undefined);
            const listings = await packageClient.list();
      if (epoch !== loadEpoch.current) return;
      setPackages(orderStorePackageListings(listings.filter((item) => item.delivery === 'downloaded-package')));
      setLoaded(true);
    } catch (loadError) {
      if (epoch !== loadEpoch.current) return;
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout((): void => {
      void load();
    }, 180);
    const reloadWhenVisible = (): void => {
      if (document.visibilityState === 'visible') void load();
    };
        window.addEventListener('focus', reloadWhenVisible);
    window.addEventListener('tomni-packages-changed', reloadWhenVisible);
        const off = packageClient.onContributionsChanged?.(() => void load()) ?? (() => undefined);
    document.addEventListener('visibilitychange', reloadWhenVisible);
    return () => {
      loadEpoch.current += 1;
      window.clearTimeout(timeout);
            window.removeEventListener('focus', reloadWhenVisible);
      window.removeEventListener('tomni-packages-changed', reloadWhenVisible);
      off();
      document.removeEventListener('visibilitychange', reloadWhenVisible);
    };
  }, [load]);

  const refreshCatalog = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await packageClient.refresh();
      await load();
      Message.success(t('common.refreshSuccess'));
    } catch (refreshError) {
      const message = refreshError instanceof Error ? refreshError.message : String(refreshError);
      setError(message);
      Message.error(message);
    } finally {
      setRefreshing(false);
    }
  };

  const installOrUpdate = async (item: PackageListing): Promise<void> => {
    setBusyId(item.manifest.id);
    setError(undefined);
    try {
      const id = item.manifest.id;
      if (!item.installedVersion && !(await requestPackageInstallPermissionConsent(item.manifest.permissions, t))) return;
      const permissionConsentId = await requestPackagePermissionUpdateConsent(id, t);
      if (permissionConsentId === null) return;
      if (permissionConsentId) await packageClient.install(id, permissionConsentId);
      else await packageClient.install(id);
      await load();
      window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
    } catch (operationError) {
      const message = operationError instanceof Error ? operationError.message : String(operationError);
      setError(message);
      Message.error(message);
    } finally {
      setBusyId(undefined);
    }
  };

  const removePackage = async (item: PackageListing): Promise<void> => {
    setBusyId(item.manifest.id);
    setError(undefined);
    try {
      await packageClient.uninstall(item.manifest.id);
      await load();
      window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
    } catch (operationError) {
      const message = operationError instanceof Error ? operationError.message : String(operationError);
      // The removal may have partly or fully applied before the error: resync both views from the service.
      await load();
      window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
      setError(message);
      Message.error(message);
    } finally {
      setBusyId(undefined);
    }
  };

  const submitPublisherPackage = async (): Promise<void> => {
    const publisherSubmission = window.electronAPI?.publisherSubmission;
    if (!publisherSubmission) {
      Message.error(t('guid.hubHome.storeDetail.publisherSubmissionUnavailable'));
      return;
    }

    setSubmittingPublisherPackage(true);
    try {
      const result = await publisherSubmission.pickAndSubmit({ idempotencyKey: globalThis.crypto.randomUUID() });
      if (result.ok) {
        setPublisherSubmissionReceipt(result.receipt);
        Message.success(t('guid.hubHome.storeDetail.publisherSubmissionSuccess'));
        return;
      }
      const failureCode = 'code' in result ? result.code : undefined;
      if (failureCode === 'PUBLISHER_SUBMISSION_CANCELLED') {
        Message.info(t('guid.hubHome.storeDetail.publisherSubmissionCancelled'));
        return;
      }
      Message.error(
        t(
          failureCode === 'PUBLISHER_SUBMISSION_ACCOUNT_REQUIRED' || failureCode === 'PUBLISHER_SUBMISSION_UNAVAILABLE'
            ? 'guid.hubHome.storeDetail.publisherSubmissionUnavailable'
            : 'guid.hubHome.storeDetail.publisherSubmissionFailed'
        )
      );
    } catch {
      Message.error(t('guid.hubHome.storeDetail.publisherSubmissionFailed'));
    } finally {
      setSubmittingPublisherPackage(false);
    }
  };

  const confirmRemoval = (item: PackageListing): void => {
    Modal.confirm({
      title: t('guid.hubHome.storeDetail.removeTitle', { name: item.manifest.name }),
      content: t('guid.hubHome.storeDetail.removeDescription'),
      okText: t('common.remove'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: () => removePackage(item),
    });
  };

    const allVisible = packages.filter(isVisibleStorePackage);
  const installedCount = allVisible.filter(isPackageListingInstalled).length;
  const updateCount = allVisible.filter(item=>item.updateAvailable).length;
  const chooseView = (value:StoreFilter|'developer')=>{
    setDeveloperView(value==='developer');
    setManageExtensions(false);
    setCategory('all');setTarget('all');setFormat('all');setStoreQuery('');
    if(value!=='developer')setStoreFilter(value);
  };
  return (
    <div className={storeStyles.store}>
      <header className={storeStyles.hero}>
        <div>
          <span className={storeStyles.kicker}>TOMNY / STORE</span>
          <h1>{tr('Mở rộng không gian làm việc','Extend your workspace')}</h1>
          <p>{tr('Khám phá ứng dụng, công cụ và năng lực mới cho AI của bạn.','Discover apps, tools and new capabilities for your AI.')}</p>
        </div>
        <div className='flex items-center gap-8px'>
          <Button
            type='secondary'
            icon={<Refresh theme='outline' size='14' />}
            loading={refreshing}
            onClick={() => void refreshCatalog()}
          >
            {t('common.refresh')}
          </Button>
          <Button
            type='primary'
            shape='circle'
            icon={<Plus theme='outline' size={16} fill='currentColor' />}
            loading={submittingPublisherPackage}
            disabled={submittingPublisherPackage}
            aria-label={t('guid.hubHome.storeDetail.publisherSubmission')}
            title={t('guid.hubHome.storeDetail.publisherSubmission')}
            data-testid='store-publisher-submit'
            onClick={() => void submitPublisherPackage()}
          />
        </div>
      </header>
      {publisherSubmissionReceipt ? (
        <Alert
          data-testid='store-publisher-submission-result'
          type={publisherSubmissionReceipt.status === 'auto-approved' ? 'success' : 'warning'}
          title={
            publisherSubmissionReceipt.status === 'auto-approved'
              ? t('guid.hubHome.storeDetail.publisherSubmissionTechnicalPass')
              : t('guid.hubHome.storeDetail.publisherSubmissionHumanReview')
          }
          content={
            publisherSubmissionReceipt.review.findings.length === 0 ? undefined : (
              <ul>
                {publisherSubmissionReceipt.review.findings.map((finding) => (
                  <li key={finding.code} data-testid={`store-publisher-review-finding-${finding.code}`}>
                    <strong>{finding.code}</strong>: {finding.evidence} {finding.remediation}
                  </li>
                ))}
              </ul>
            )
          }
          className='mb-12px'
        />
      ) : null}
            <nav className={storeStyles.mainNav} aria-label={tr('Khu vực Store','Store sections')}>
        {([
          ['all',tr('Khám phá','Discover'),allVisible.length],
          ['installed',tr('Thư viện','Library'),installedCount],
          ['updates',tr('Cập nhật','Updates'),updateCount],
          ['developer',tr('Nhà phát triển','Developer'),null],
        ] as const).map(([value,label,count])=><button type='button' key={value} data-testid={'store-section-'+value} aria-pressed={value==='developer'?developerView:!developerView&&storeFilter===value} onClick={()=>chooseView(value)}>{label}{count!==null&&<span>{count}</span>}</button>)}
      </nav>
      <div hidden={developerView}>
      <nav className={storeStyles.categories} data-testid='store-views' aria-label={tr('Loại package','Package categories')}>
                {(['all',...EXTENSION_CATEGORIES] as const).map(value=>(
                    <button type='button' key={value} aria-pressed={category===value} onClick={()=>chooseCategory(value)} data-testid={'store-view-'+(value==='all'?'packages':value)} className={storeStyles.category}>
            <span className={storeStyles.categoryMark} style={{background:value==='all'?'#64748b':STORE_CATEGORY_INFO[value].color}}>{value==='all'?'ALL':STORE_CATEGORY_INFO[value].mark}</span>
            <span className={storeStyles.categoryCopy}><strong>{value==='all'?tr('Tất cả','All'):vi?STORE_CATEGORY_INFO[value].vi:STORE_CATEGORY_INFO[value].en}</strong><small>{value==='all'?tr('Mọi package','All packages'):vi?STORE_CATEGORY_INFO[value].viDescription:STORE_CATEGORY_INFO[value].enDescription}</small></span>
          </button>
        ))}
      </nav>
      {category==='extensions'&&<nav className='hub-store-views'>
        <Button type={!manageExtensions?'primary':'secondary'} onClick={()=>setManageExtensions(false)}>{t('guid.storeCatalog.discover')}</Button>
        <Button type={manageExtensions?'primary':'secondary'} onClick={()=>setManageExtensions(true)}>{t('guid.storeCatalog.manage')}</Button>
      </nav>}
      {category==='extensions'&&manageExtensions?<ExtensionsTab packageIds={installedPackageIds}/>:<>
                <div className={storeStyles.searchBar}>
          <Input aria-label={tr('Tìm package','Search packages')} allowClear value={storeQuery} onChange={setStoreQuery} placeholder={t('guid.hubHome.shell.searchPlaceholder')}/>
          {category==='extensions'&&<>
            <Select aria-label={t('guid.storeCatalog.surface')} value={target} onChange={setTarget}
              options={[{value:'all',label:t('guid.storeCatalog.allSurfaces')},...surfaceOptions.map(value=>({value,label:value}))]}/>
            <Select aria-label={t('guid.storeCatalog.format')} value={format} onChange={setFormat}
              options={[{value:'all',label:t('guid.storeCatalog.allFormats')},...EXTENSION_FORMATS.map(value=>({value,label:value}))]}/>
          </>}
        </div>
              </>}
      </div>
      <div hidden={!developerView} className={storeStyles.developerPanel}>
        <h2>{tr('Công cụ nhà phát triển','Developer tools')}</h2>
        <p>{tr('Nhập mã nguồn, tiện ích và quản lý chữ ký cục bộ. Các package tạo trên máy không tự động được phát hành lên Store.','Import source code, extensions and manage local signing. Local packages are not automatically published to the Store.')}</p>
        <StoreControls hideFilters
          filter={storeFilter}
          onFilter={setStoreFilter}
          onImported={async () => {
            await load();
            window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
          }}
          onKeyRevoked={async () => {
            await load();
            window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
          }}
          onOpenDetails={(id) => navigate(`/store/package/${encodeURIComponent(id)}`)}
                />
            </div>
      {error && <Alert type='error' content={error} closable onClose={() => setError(undefined)} />}
      {developerView || (category==='extensions'&&manageExtensions) ? null : !loaded&&!error ? <div role='status' className={styles.emptyState}>{tr('Đang tải danh mục…','Loading catalog…')}</div> : visiblePackages.length === 0 ? (
        <div className={styles.emptyState}>
          <span>{t(packages.length ? 'guid.hubHome.storeImport.noMatches' : 'guid.hubHome.storeDetail.empty')}</span>
          {error && (
            <Button type='secondary' onClick={() => void load()}>
              {t('common.retry')}
            </Button>
          )}
        </div>
      ) : (
                <section aria-label={tr('Kết quả package','Package results')}>
        <div className={storeStyles.resultHeading}><h2>{storeFilter==='installed'?tr('Thư viện của bạn','Your library'):storeFilter==='updates'?tr('Bản cập nhật','Updates'):tr('Khám phá package','Discover packages')}</h2><span>{visiblePackages.length} package</span></div>
        <div className={storeStyles.grid}>
          {visiblePackages.map((item) => {
            const installed = isPackageListingInstalled(item);
            const runnableModule = getFirstRunnablePackageModule(item);
                        const requiresPayment = requiresPaidStoreActivation(item);
            const presentation=describePackage(item.manifest);
            const info=STORE_CATEGORY_INFO[presentation.category];
            const status=listingStatus(item);
            const stateKey = item.updateAvailable
              ? 'guid.hubHome.storeDetail.updateAvailable'
              : !item.compatible
                ? 'guid.hubHome.storeDetail.incompatible'
                : item.state === 'quarantined'
                  ? 'guid.hubHome.storeDetail.quarantined'
                  : item.state === 'needs-download'
                    ? 'guid.hubHome.storeDetail.needsDownload'
                  : item.state === 'failed'
                    ? 'common.failed'
                    : installed
                      ? 'guid.hubHome.storeDetail.installed'
                      : 'guid.hubHome.storeDetail.available';
            return (
              <Card
                key={item.manifest.id}
                className={storeStyles.productCard}
                bordered
                hoverable
                role='link'
                tabIndex={0}
                aria-label={t('guid.hubHome.storeDetail.viewDetails', { name: item.manifest.name })}
                onClick={() => navigate(`/store/package/${encodeURIComponent(item.manifest.id)}`)}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    navigate(`/store/package/${encodeURIComponent(item.manifest.id)}`);
                  }
                }}
              >
                <div className={styles.packageHeader}>
                                    <span className={storeStyles.productMark} style={{background:info.color}} aria-hidden='true'>{info.mark}</span>
                  <Tag
                    color={status==='blocked'?'red':status==='repair'||status==='update'?'orange':status==='ready'?'green':status==='disabled'?'gray':'arcoblue'}
                  >
                    {status==='disabled'?tr('Đã tắt','Disabled'):status==='blocked'&&(item.revoked||item.installedTrust==='unsigned-revoked')?tr('Đã thu hồi','Revoked'):status==='working'?tr('Đang xử lý','Working'):t(stateKey)}
                  </Tag>
                  {item.installedTrust === 'local-built' && (
                    <Tag color='purple' data-testid={`store-local-built-${item.manifest.id}`}>
                      {t('guid.hubHome.storeImport.localBuilt')}
                    </Tag>
                  )}
                  {item.installedTrust === 'unsigned-revoked' && (
                    <Tag color='red' data-testid={`store-unsigned-revoked-${item.manifest.id}`}>
                      {t('guid.hubHome.localKey.revoked')}
                    </Tag>
                  )}
                </div>
                <strong className={styles.packageName}>{item.manifest.name}</strong>
                <span className={storeStyles.publisher}>{item.manifest.publisherId} · v{item.manifest.version}</span>
                <p className={styles.packageDescription}>{item.manifest.description}</p>
                {item.installedTrust === 'unsigned-revoked' && (
                  <p className={styles.packageDescription} role='status'>
                    {t('guid.hubHome.localKey.revokedNotice')}
                  </p>
                )}
                {item.installedTrust === 'local-built' && installed && (
                  <LocalBuiltUpdateCheck packageId={item.manifest.id} />
                )}
                <div className={styles.packageMeta}>
                                    <span>{item.manifest.type}</span>
                  {storeCategories(item.manifest).map(value=><Tag key={value}>{vi?STORE_CATEGORY_INFO[value].vi:STORE_CATEGORY_INFO[value].en}</Tag>)}
                  {extensionTags(item.manifest.tags).map(ext=><Tag key={ext.targetHost+':'+ext.format}>{ext.targetHost} · {ext.format}</Tag>)}
                  <span>v{item.manifest.version}</span>
                  <span>{t('guid.hubHome.storeDetail.moduleCount', { count: item.manifest.modules.length })}</span>
                </div>
                                <div className={storeStyles.capabilities}>
                  <span><b>{tr('Nơi dùng','Use in')}</b>{presentation.targets.join(', ')||presentation.moduleTitles.slice(0,2).join(', ')|| (presentation.category==='themes'?tr('Giao diện Tomny','Tomny appearance'):tr('Xem chi tiết','See details'))}</span>
                  <span><b>AI</b>{presentation.operations.length?tr('Có khai báo quyền AI','AI access declared'):tr('Chưa khai báo AI trực tiếp','No direct AI declaration')}</span>
                  <span><b>{tr('Quyền','Permissions')}</b>{presentation.permissions} · {presentation.dependencies} {tr('phụ thuộc','dependencies')}</span>
                </div>
                <div className={styles.packageActions}>
                  {installed && item.enabled && item.compatible && !item.revoked && item.installedTrust!=='unsigned-revoked' && runnableModule && (
                    <Button
                      type={item.updateAvailable ? 'secondary' : 'primary'}
                      long
                      className='capitalize'
                      onClick={(event) => {
                        event.stopPropagation();
                        navigate(
                          `/apps/${encodeURIComponent(item.manifest.id)}/${encodeURIComponent(runnableModule.id)}`
                        );
                      }}
                    >
                      {t('manager.palette.open')}
                    </Button>
                  )}
                  <Button
                    type={installed && !item.updateAvailable ? 'secondary' : 'primary'}
                    status={installed && !item.updateAvailable ? 'danger' : undefined}
                    long
                    loading={busyId === item.manifest.id}
                    disabled={
                      (busyId !== undefined && busyId !== item.manifest.id) ||
                      (!installed && (!item.compatible || requiresPayment || item.revoked || item.state==='quarantined')) || (item.updateAvailable && (item.revoked || !item.compatible))
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (installed && !item.updateAvailable) confirmRemoval(item);
                      else void installOrUpdate(item);
                    }}
                  >
                    {t(
                      installed && !item.updateAvailable
                        ? 'common.remove'
                        : item.updateAvailable
                          ? 'guid.hubHome.storeDetail.update'
                          : item.installedVersion
                            ? 'guid.hubHome.storeDetail.reinstall'
                            : 'common.download'
                    )}
                  </Button>
                </div>
              </Card>
            );
          })}
                </div>
        </section>
      )}
    </div>
  );
};

type ManagementContentProps = {
  query: string;
  taskCount: number;
  noteCount: number;
  eventCount: number;
  coreCount?: number;
  onOpenScheduled?: () => void;
  onOpen: () => void;
};

const ManagementContent: React.FC<ManagementContentProps> = ({
  query,
  taskCount,
  noteCount,
  eventCount,
  coreCount,
  onOpen,
  onOpenScheduled,
}) => {
  const { t } = useTranslation();
  const cards = [
    {
      id: 'tasks',
      title: t('manager.tabs.tasks'),
      description: t('manager.workspace.descriptions.tasks'),
      value: taskCount,
      Icon: DashboardOne,
    },
    {
      id: 'schedule',
      title: t('manager.tabs.schedule'),
      description: t('manager.workspace.descriptions.schedule'),
      value: eventCount,
      Icon: Calendar,
    },
    {
      id: 'notes',
      title: t('manager.tabs.notes'),
      description: t('manager.workspace.descriptions.daily'),
      value: noteCount,
      Icon: Notes,
    },
    {
      id: 'core',
      title: t('manager.workspace.nav.core'),
      description: t('manager.workspace.descriptions.core'),
      value: coreCount ?? 0,
      Icon: Time,
    },
  ].filter((item) => `${item.title} ${item.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));

  return (
    <div className={styles.managementGrid}>
      {cards.map((item) => (
        <Card
          key={item.id}
          className={styles.featureCard}
          bordered
          hoverable
          onClick={() => (item.id === 'core' && onOpenScheduled ? onOpenScheduled() : onOpen())}
        >
          <div className={styles.featureIcon}>
            <item.Icon theme='outline' size={18} fill='currentColor' />
          </div>
          <div className={styles.featureCopy}>
            <strong>{item.title}</strong>
            <p>{item.description}</p>
          </div>
          <span className={styles.featureValue}>{item.value}</span>
          <Right theme='outline' size={14} fill='currentColor' />
        </Card>
      ))}
    </div>
  );
};

type HistoryContentProps = {
  apps: HubAppDefinition[];
  onNavigate: ReturnType<typeof useNavigate>;
};

const HistoryContent: React.FC<HistoryContentProps> = ({ apps, onNavigate }) => {
  const { t } = useTranslation();
  return (
    <div className={styles.activityList}>
      {apps.map((app) => (
        <Card key={app.id} className={styles.activityCard} bordered hoverable>
          <span className={styles.activityIcon}>
            <app.Icon theme='outline' size={17} fill='currentColor' />
          </span>
          <span className={styles.activityCopy}>
            <strong>{t(app.labelKey)}</strong>
            <small>{t(app.descriptionKey)}</small>
          </span>
          <Button type='secondary' onClick={() => onNavigate(app.path)}>
            {t('manager.palette.open')}
          </Button>
        </Card>
      ))}
    </div>
  );
};

export default HubWorkspacePage;
