/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * App-first connector settings. Showing a Blender card never starts an executable, adds a
 * server, or installs a package. Installation goes through signed Store admission; pairing
 * and the exact package tool approval remain owned by Main.
 */
import { Button, Modal } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageListing } from '@/common/packages';
import type { PackageConnectionView } from '@/common/types/platform/packageConnections';
import type { ConnectorRunState } from '@/common/packages/adapter/connectorSetup';
import { isPackageListingInstalled } from '@/renderer/pages/hub/installedPackageApps';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import { requestPackagePermissionUpdateConsent } from '@/renderer/pages/hub/StoreProductDetail/permissionConsent';
import { requestPackageInstallPermissionConsent } from '@/renderer/pages/hub/StoreProductDetail/packageInstallConsent';
import { PackageConnectionsSection } from '@/renderer/pages/hub/StoreProductDetail/connections/PackageConnectionsSection';
import { ConnectDialog } from '@/renderer/pages/hub/StoreProductDetail/connectors/ConnectDialog';

const BLENDER_PACKAGE = 'com.tomni.connector.blender';
const BLENDER_CONNECTION = 'blender-mcp';
const BLENDER_KEY = `mcp:${BLENDER_CONNECTION}`;
const K = 'settings.capabilitiesTab.';
const RemoteConnectorCatalog = React.lazy(() =>
  import('./RemoteConnectorCatalog').then((module) => ({ default: module.RemoteConnectorCatalog }))
);

type InstalledConnector = Readonly<{
  packageId: string;
  name: string;
  connections: readonly PackageConnectionView[];
}>;

const ConnectorsSettingsTab: React.FC = () => {
  const { t } = useTranslation();
  const [catalogBlender, setCatalogBlender] = useState<PackageListing>();
  const [connectors, setConnectors] = useState<InstalledConnector[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();

  const generation = useRef(0);
  const load = useCallback(async (refreshCatalog = false): Promise<void> => {
    const current = ++generation.current;
    setLoading(true);
    try {
      // Connector identity remains visible even when its signed Store artifact is unavailable.
      const listings = refreshCatalog ? await packageClient.refresh() : await packageClient.list();
      const blender = listings.find((item) => item.manifest.id === BLENDER_PACKAGE);
      const api = window.electronAPI?.packageConnections;
      const installed = listings.filter(isPackageListingInstalled);
      const results =
        api === undefined
          ? []
          : await Promise.all(
              installed.map(async (item): Promise<InstalledConnector | undefined> => {
                const manifest = item.installedManifest ?? item.manifest;
                const response = await api.list({ packageId: manifest.id }).catch((): undefined => undefined);
                if (response?.ok !== true) return undefined;
                const connections: PackageConnectionView[] = response.data.filter(
                  (connection: PackageConnectionView) => connection.kind === 'mcp'
                );
                if (connections.length === 0) return undefined;
                return { packageId: manifest.id, name: manifest.name, connections };
              })
            );
      if (current !== generation.current) return;
      setCatalogBlender(blender);
      setConnectors(results.filter((item): item is InstalledConnector => item !== undefined));
      setError(undefined);
    } catch {
      if (current === generation.current) setError(t(K + 'connectorsUnavailable'));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
    const refresh = (): void => {
      void load();
    };

    window.addEventListener('tomni-packages-changed', refresh);
    return () => {
      generation.current++;

      window.removeEventListener('tomni-packages-changed', refresh);
    };
  }, [load]);

  const installedBlender = catalogBlender !== undefined && isPackageListingInstalled(catalogBlender);
  const blenderConnection = connectors
    .find((item) => item.packageId === BLENDER_PACKAGE)
    ?.connections.find((item) => item.key === BLENDER_KEY);
  const hasBlenderSupport = installedBlender && catalogBlender.enabled && !catalogBlender.revoked;
  const blenderReady = hasBlenderSupport && blenderConnection?.enabled === true;

  const approveToolAccess = async (): Promise<void> => {
    const api = window.electronAPI?.packageConnections;
    if (!api) {
      setError(t(K + 'connectorsUnavailable'));
      return;
    }
    const described = await api.describe({ packageId: BLENDER_PACKAGE, connectionKey: BLENDER_KEY });
    if (described.ok === false) {
      setError(t(K + 'connectorsActionFailed', { code: described.error }));
      return;
    }
    Modal.confirm({
      title: t(K + 'connectorsGrantTitle'),
      content: (
        <div className='flex flex-col gap-8px' data-testid='blender-connection-approval'>
          <p>{t(K + 'connectorsGrantHint')}</p>
          <ul className='flex flex-col gap-4px'>
            {described.data.lines.map((line, index) => (
              <li key={index}>
                <strong>{line.label}:</strong> {line.value}
              </li>
            ))}
          </ul>
        </div>
      ),
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        const enabled = await api.enable({
          packageId: BLENDER_PACKAGE,
          connectionKey: BLENDER_KEY,
          approvalHash: described.data.approvalHash,
        });
        if (enabled.ok === false) {
          setError(t(K + 'connectorsActionFailed', { code: enabled.error }));
        }
        await load();
      },
    });
  };

  const connectBlender = async (): Promise<void> => {
    setError(undefined);
    if (!window.electronAPI?.connectors || !window.electronAPI.packageConnections) {
      setError(t(K + 'connectorsUnavailable'));
      return;
    }
    if (installedBlender) {
      if (catalogBlender?.revoked || !catalogBlender?.compatible) {
        setError(t(K + 'connectorsNotTrusted'));
        return;
      }
      if (!catalogBlender?.enabled) {
        setBusy(true);
        try {
          await packageClient.enable(BLENDER_PACKAGE);
          await load();
        } catch {
          setError(t(K + 'connectorsDisabled'));
          return;
        } finally {
          setBusy(false);
        }
      }
      setConnecting(true);
      return;
    }
    if (!catalogBlender) {
      setError(t(K + 'connectorsNotPublished'));
      return;
    }
    if (
      catalogBlender.revoked ||
      !catalogBlender.compatible ||
      !['signed-store', 'signed-first-party'].includes(catalogBlender.trust)
    ) {
      setError(t(K + 'connectorsNotTrusted'));
      return;
    }
    // The Store catalog entry is only display/proposal metadata; Main verifies the signed
    // artifact and prompts for transaction authorization again when install() is called.
    Modal.confirm({
      title: t(K + 'connectorsInstallTitle'),
      content: (
        <div className='flex flex-col gap-8px' data-testid='blender-support-install-confirm'>
          <p>{t(K + 'connectorsInstallDescription')}</p>
          <p>{t(K + 'connectorsPublisher', { publisher: catalogBlender.manifest.publisherId })}</p>
        </div>
      ),
      okText: t(K + 'connectorsInstallContinue'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        setBusy(true);
        try {
          if (!catalogBlender.installedVersion && !(await requestPackageInstallPermissionConsent(catalogBlender.manifest.permissions, t))) return;
          const permissionConsentId = await requestPackagePermissionUpdateConsent(BLENDER_PACKAGE, t);
          if (permissionConsentId === null) return;
          const installed = await packageClient.install(BLENDER_PACKAGE, permissionConsentId);
          if (!isPackageListingInstalled(installed)) throw new Error('INSTALL_NOT_READY');
          if (!installed.enabled) await packageClient.enable(BLENDER_PACKAGE);
          await load();
          setConnecting(true);
        } catch (cause) {
          setError(
            t(K + 'connectorsActionFailed', {
              code: cause instanceof Error ? cause.message : 'INSTALL_FAILED',
            })
          );
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const onConnected = (run: ConnectorRunState): void => {
    setConnecting(false);
    void load();
    if (run.status === 'succeeded' && !blenderConnection?.enabled) {
      // The authenticated local bridge is not the same approval as letting Tomny call
      // its tools. Main supplies the exact tool connection approval for this second step.
      void approveToolAccess().catch(() => setError(t(K + 'connectorsUnavailable')));
    }
  };

  return (
    <div className='flex flex-col gap-20px min-h-0' data-testid='connectors-settings-tab'>
      <header className='settings-panel settings-capability-header'>
        <h2 className='settings-panel__heading'>{t(K + 'connectors')}</h2>
        <p className='text-12px text-t-secondary'>{t(K + 'connectorsDescription')}</p>
      </header>

      <section
        className='settings-stack settings-list-scroll'
        tabIndex={0}
        aria-label={t(K + 'connectors')}
        data-testid='connector-apps'
      >
        <div className='settings-panel settings-action-strip' data-testid='connector-blender'>
          <div className='flex flex-col gap-4px min-w-0'>
            <strong className='text-14px text-t-primary'>Blender</strong>
            <span className='text-12px text-t-secondary'>
              {loading && !catalogBlender
                ? t('common.loading')
                : !catalogBlender
                  ? t(K + 'connectorsNotPublished')
                  : blenderReady
                    ? t(K + 'connectorsEnabled')
                    : installedBlender
                      ? t(K + 'connectorsNeedsSetup')
                      : t(K + 'connectorsAvailable')}
            </span>
          </div>
                    {!catalogBlender && (
            <Button size='small' disabled={loading || busy} data-testid='connector-blender-refresh' onClick={() => void load(true)}>
              {t('common.retry')}
            </Button>
          )}
          <Button
            type='primary'
            size='small'
            disabled={busy || loading || !catalogBlender}
            loading={busy}
            data-testid='connector-blender-connect'
            onClick={() => void connectBlender()}
          >
            {t(K + (blenderReady ? 'connectorsReconnect' : 'connectorsConnect'))}
          </Button>
        </div>

        {connectors
          .filter((item) => item.packageId !== BLENDER_PACKAGE)
          .map((item) => (
            <div
              key={item.packageId}
              className='settings-panel flex flex-col gap-8px'
              data-testid={`connector-package-${item.packageId}`}
            >
              <div className='settings-action-strip'>
                <strong className='text-13px text-t-primary'>{item.name}</strong>
                <Button
                  size='small'
                  onClick={() => setSelectedId((current) => (current === item.packageId ? undefined : item.packageId))}
                >
                  {t(K + 'connectorsManage')}
                </Button>
              </div>
              {selectedId === item.packageId ? <PackageConnectionsSection packageId={item.packageId} /> : null}
            </div>
          ))}
      </section>

      <React.Suspense fallback={<p role='status'>{t('common.loading')}</p>}>
        <RemoteConnectorCatalog />
      </React.Suspense>
      {error ? (
        <p role='alert' className='text-13px text-t-secondary' data-testid='connectors-error'>
          {error}
        </p>
      ) : null}
      {loading ? (
        <p role='status' className='text-13px text-t-secondary'>
          {t('common.loading')}
        </p>
      ) : null}
      {connecting ? (
        <ConnectDialog
          packageId={BLENDER_PACKAGE}
          connectionId={BLENDER_CONNECTION}
          onClose={() => {
            setConnecting(false);
            void load();
          }}
          onFinished={onConnected}
        />
      ) : null}
    </div>
  );
};

export default ConnectorsSettingsTab;
