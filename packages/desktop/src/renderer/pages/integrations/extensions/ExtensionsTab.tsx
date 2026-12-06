/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Store → tab "Tiện ích" (design S2, T4.6): lists the browser extensions of installed packages and turns them on or
 * off through the connection IPC. Turning on runs through the approval Main owns (describe → approvalHash → enable,
 * with a native dialog for code). A loaded extension also gets its pin, site access level and removal, which Main
 * stores and checks.
 */
import { Alert, Button, Input, Select, Tag } from '@arco-design/web-react';
import {
  extensionTarget,
  EXTENSION_FORMATS,
  extensionCompatibilityStatus,
} from '@/common/integrations/extensions/compatibility';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SiteAccessMode } from '@/common/integrations/extensions/siteAccess';
import type { ExtensionStripItem } from '@/common/integrations/extensions/stripContract';
import type { PackageConnectionView } from '@/common/types/platform/packageConnections';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import type { PackageContributionState } from '@/common/packages';
import { LocalBuiltUpdateCheck } from '../store/LocalBuiltUpdateCheck';
import { useExtensionStrip } from '@/renderer/components/layout/Titlebar/extensions/useExtensionStrip';

const K = 'guid.hubHome.storeImport.ext.';
const EXTENSION_KEY_PREFIX = 'extension:';
const SITE_MODES: readonly SiteAccessMode[] = ['on-click', 'on-site', 'all-sites'];

export type ExtensionRow = Readonly<{ packageId: string; view: PackageConnectionView }>;
export type ExtensionsTabProps = Readonly<{ packageIds: readonly string[] }>;

/** The Store view a path names: `/store/extensions` is the Extensions tab; everything else is the Packages view. */
export const storeViewForPath = (pathname: string): 'packages' | 'extensions' =>
  pathname.replace(/\/+$/u, '') === '/store/extensions' ? 'extensions' : 'packages';

/** The loaded extension of a connection row, if the extension host has it loaded now. */
const loadedItemOf = (items: readonly ExtensionStripItem[], row: ExtensionRow): ExtensionStripItem | undefined =>
  items.find(
    (item) => item.packageId === row.packageId && `${EXTENSION_KEY_PREFIX}${item.connectionId}` === row.view.key
  );

export const ExtensionsTab: React.FC<ExtensionsTabProps> = ({ packageIds }) => {
  const { t } = useTranslation();
  const strip = useExtensionStrip();
  const [rows, setRows] = useState<ExtensionRow[]>([]);
  const [contributions, setContributions] = useState<PackageContributionState>();
  const [surfaceError, setSurfaceError] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void packageClient
        .contributions()
        .then((state) => {
          if (live) {
            setContributions(state);
            setSurfaceError(false);
          }
        })
        .catch(() => {
          if (live) setSurfaceError(true);
        });
    };
    if (typeof packageClient.contributions !== 'function') return;
    refresh();
    const dispose =
      typeof packageClient.onContributionsChanged === 'function'
        ? packageClient.onContributionsChanged(refresh)
        : undefined;
    return () => {
      live = false;
      dispose?.();
    };
  }, []);
  const [error, setError] = useState<string>();
  const [busyKey, setBusyKey] = useState<string>();
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState('all');
  const [format, setFormat] = useState('all');
  const epoch = useRef(0);
  const rowKey = (row: ExtensionRow): string => row.packageId + ':' + row.view.key;
  const targetOf = (view: PackageConnectionView): string =>
    extensionTarget({ format: view.format ?? '', targetHost: view.targetHost }) ?? 'unknown';

  const modeLabel = (mode: SiteAccessMode): string => {
    if (mode === 'on-site') return t('browser.extensionStrip.siteOnSite');
    if (mode === 'all-sites') return t('browser.extensionStrip.siteAllSites');
    return t('browser.extensionStrip.siteOnClick');
  };

  const load = useCallback(async () => {
    const api = window.electronAPI?.packageConnections;
    if (!api) {
      setError(t(K + 'unavailable'));
      return;
    }
    const revision = ++epoch.current;
    const next: ExtensionRow[] = [];
    let failed = false;
    for (const packageId of packageIds) {
      // oxlint-disable-next-line no-await-in-loop -- a few installed packages; one IPC call at a time.
      const response = await api.list({ packageId });
      if (response.ok) {
        for (const view of response.data) {
          if (view.kind === 'extension') next.push({ packageId, view });
        }
      } else failed = true;
    }
    if (revision !== epoch.current) return;
    setRows(next);
    if (failed) setError(t(K + 'unavailable'));
  }, [packageIds, t]);

  useEffect(() => {
    void load().catch(() => setError(t(K + 'unavailable')));
    return () => {
      epoch.current += 1;
    };
  }, [load, t]);

  const toggle = async (row: ExtensionRow): Promise<void> => {
    const api = window.electronAPI?.packageConnections;
    if (!api) return;
    setBusyKey(rowKey(row));
    setError(undefined);
    try {
      if (row.view.enabled) {
        const disabled = await api.disable({ packageId: row.packageId, connectionKey: row.view.key });
        if (disabled.ok === false) setError(t(K + 'errorCode', { code: disabled.error }));
      } else {
        const described = await api.describe({ packageId: row.packageId, connectionKey: row.view.key });
        if (described.ok === false) {
          setError(t(K + 'errorCode', { code: described.error }));
          return;
        }
        const enabled = await api.enable({
          packageId: row.packageId,
          connectionKey: row.view.key,
          approvalHash: described.data.approvalHash,
        });
        if (enabled.ok === false) setError(t(K + 'errorCode', { code: enabled.error }));
      }
      await load();
      await strip.refresh();
    } catch {
      setError(t(K + 'unavailable'));
    } finally {
      setBusyKey(undefined);
    }
  };

  const removeRow = async (row: ExtensionRow): Promise<void> => {
    setBusyKey(rowKey(row));
    try {
      await strip.uninstall(row.packageId);
      await load();
    } catch {
      setError(t(K + 'unavailable'));
    } finally {
      setBusyKey(undefined);
    }
  };

  const ide = contributions?.snapshot.subtabs ?? [];
  const targets = [...new Set([...rows.map((row) => targetOf(row.view)), ...(ide.length ? ['ide'] : [])])].sort();
  const visible = rows.filter(
    (row) =>
      (target === 'all' || targetOf(row.view) === target) &&
      (format === 'all' || row.view.format === format) &&
      [row.view.title, row.packageId].join(' ').toLowerCase().includes(query.toLowerCase().trim())
  );
  const visibleIde =
    (target === 'all' || target === 'ide') && (format === 'all' || format === 'surface-extension-v1')
      ? ide.filter((item) => [item.title, item.packageId].join(' ').toLowerCase().includes(query.toLowerCase().trim()))
      : [];

  return (
    <section className='hub-extensions-tab' data-testid='extensions-tab'>
      <div className='hub-store-views'>
        <Input allowClear value={query} onChange={setQuery} placeholder={t('guid.hubHome.shell.searchPlaceholder')} />
        <Select
          aria-label={t('guid.storeCatalog.surface')}
          value={target}
          onChange={setTarget}
          options={[
            { value: 'all', label: t('guid.storeCatalog.allSurfaces') },
            ...targets.map((value) => ({ value, label: value })),
          ]}
        />
        <Select
          aria-label={t('guid.storeCatalog.format')}
          value={format}
          onChange={setFormat}
          options={[
            { value: 'all', label: t('guid.storeCatalog.allFormats') },
            ...EXTENSION_FORMATS.map((value) => ({ value, label: value })),
          ]}
        />
      </div>
      {visible.length === 0 && visibleIde.length === 0 && <div className='hub-extensions-empty'>{t(K + 'empty')}</div>}
      {error && <Alert type='error' content={error} closable onClose={() => setError(undefined)} />}
      {strip.actionFailed && <Alert type='error' content={t('browser.extensionStrip.actionFailed')} closable />}
      {surfaceError && (
        <Alert
          type='warning'
          content={t(K + 'surfaceUnavailable', { defaultValue: 'Unable to read Surface contributions' })}
        />
      )}
      <div
        className='settings-list-scroll'
        role='region'
        aria-label={t('settings.capabilitiesTab.extensions', { defaultValue: 'Extensions' })}
        tabIndex={visible.length || visibleIde.length ? 0 : undefined}
      >
        {visibleIde.length > 0 && (
          <div data-testid='ide-extension-contributions'>
            <h3>{t(K + 'ideContributions', { defaultValue: 'IDE extensions' })}</h3>
            <ul className='hub-extensions-list'>
              {visibleIde.map((item) => (
                <li className='hub-extensions-row' key={item.key}>
                  <strong>{item.titleKey ? t(item.titleKey, { defaultValue: item.title }) : item.title}</strong>
                  <Tag>IDE</Tag>
                  <div>
                    {item.packageId} · {item.packageVersion}
                  </div>
                  <div>
                    {t(K + 'managedByPackage', { defaultValue: 'Managed through the installed package lifecycle' })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ul className='hub-extensions-list'>
          {visible.map((row) => {
            const { packageId, view } = row;
            const item = loadedItemOf(strip.items, row);
            const compatibility = extensionCompatibilityStatus(view);
            return (
              <li
                key={`${packageId}:${view.key}`}
                className='hub-extensions-row'
                data-testid={`extension-row-${view.key}`}
              >
                <div className='hub-extensions-head'>
                  <strong>{view.title}</strong>
                  <Tag color={view.enabled ? 'green' : 'gray'}>{view.enabled ? t(K + 'on') : t(K + 'off')}</Tag>
                  <Tag>{targetOf(view)}</Tag>
                  {view.format && <Tag>{view.format}</Tag>}
                  {view.needsBuild && <Tag color='orange'>{t('guid.storeCatalog.needsBuild')}</Tag>}
                  <Tag
                    color={
                      compatibility === 'loaded'
                        ? 'green'
                        : compatibility === 'partial'
                          ? 'orange'
                          : compatibility === 'unsupported' || compatibility === 'error'
                            ? 'red'
                            : 'gray'
                    }
                  >
                    {
                      {
                        loaded: t('guid.extensionCompatibility.loaded'),
                        partial: t('guid.extensionCompatibility.partial'),
                        unsupported: t('guid.extensionCompatibility.unsupported'),
                        unchecked: t('guid.extensionCompatibility.unchecked'),
                        error: t('guid.extensionCompatibility.error'),
                      }[compatibility]
                    }
                  </Tag>
                </div>
                <div className='hub-extensions-meta'>
                  <span>{packageId}</span>
                  {view.reason && <span className='hub-extensions-reason'>{view.reason}</span>}
                  {view.lastError && <span className='hub-extensions-error'>{view.lastError}</span>}
                  {!!view.unsupportedApis?.length && (
                    <span className='hub-extensions-reason'>
                      {t('guid.extensionCompatibility.missingApis')}: {view.unsupportedApis.join(', ')}
                    </span>
                  )}
                </div>
                {/^com\.community\.chrome\.[a-p]{32}$/u.test(packageId) && (
                  <LocalBuiltUpdateCheck
                    packageId={packageId}
                    autoCheck={visible.indexOf(row) < 20}
                    onUpdated={() => void load()}
                  />
                )}
                <div className='hub-extensions-actions'>
                  <Button
                    size='small'
                    loading={busyKey === rowKey(row)}
                    disabled={
                      Boolean(busyKey) || (!view.enabled && (view.status === 'unsupported' || view.needsBuild === true))
                    }
                    onClick={() => void toggle(row)}
                  >
                    {view.enabled ? t(K + 'turnOff') : t(K + 'turnOn')}
                  </Button>
                  {item !== undefined && (
                    <>
                      <Button
                        size='small'
                        type={item.pinned ? 'primary' : 'secondary'}
                        aria-pressed={item.pinned}
                        data-testid={`extension-pin-${view.key}`}
                        onClick={() => void strip.togglePin(item.id)}
                      >
                        {item.pinned ? t('browser.extensionStrip.unpin') : t('browser.extensionStrip.pin')}
                      </Button>
                      <span className='hub-extensions-site-label'>{t('browser.extensionStrip.siteAccess')}</span>
                      {SITE_MODES.map((mode) => (
                        <Button
                          key={mode}
                          size='small'
                          type={item.siteAccess === mode ? 'primary' : 'secondary'}
                          aria-pressed={item.siteAccess === mode}
                          data-testid={`extension-site-${mode}-${view.key}`}
                          onClick={() => void strip.setSiteAccess(item.id, mode)}
                        >
                          {modeLabel(mode)}
                        </Button>
                      ))}
                    </>
                  )}
                  <Button
                    size='small'
                    status='danger'
                    loading={busyKey === rowKey(row)}
                    data-testid={`extension-remove-${view.key}`}
                    onClick={() => void removeRow(row)}
                  >
                    {t('browser.extensionStrip.uninstall')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};
