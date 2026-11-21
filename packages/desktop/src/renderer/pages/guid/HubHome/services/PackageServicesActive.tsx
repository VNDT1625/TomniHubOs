/**
 * Sidebar "Active": package services that were started and not stopped (docs/platform/repotopackage-design.md S17, 10.11).
 * Display only: a failed read draws nothing and shows no error, as for every Active row. Each row has a log view and a
 * Stop button; starting a service is done on its package page, after the person approved what it runs.
 */
import { Square } from 'lucide-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageServiceEntry } from '@/common/types/platform/packageConnections';
import { PackageServiceLog } from '@renderer/pages/hub/StoreProductDetail/connections/PackageServiceLog';
import { usePackageServices } from '@renderer/pages/hub/StoreProductDetail/connections/usePackageServices';

const K = 'guid.hubHome.connections.';
/** Maps a service state onto the status colours the Active rows already use. */
const DISPLAY: Record<PackageServiceEntry['state'], 'working' | 'idle' | 'error'> = {
  starting: 'working',
  running: 'idle',
  error: 'error',
};

const keyOf = (entry: PackageServiceEntry): string =>
  `${entry.kind ?? 'service'}:${entry.packageId}:${entry.connectionId}`;

export const PackageServicesActive: React.FC = () => {
  const { t } = useTranslation();
  const { services, stop } = usePackageServices();
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  if (services.length === 0) return null;

  const toggle = (key: string): void =>
    setShown((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className='hub-workspace-group' data-testid='hub-active-services'>
      <div className='hub-active-group-label'>{t(K + 'serviceActiveTitle')}</div>
      {services.map((entry) => {
        const key = keyOf(entry);
        const stateText = t(K + 'serviceState.' + entry.state);
        return (
          <React.Fragment key={key}>
            <div className='hub-active-row' data-hub-status={DISPLAY[entry.state]}>
              <button
                type='button'
                className='hub-nav-item hub-nav-item--nested'
                data-testid={`hub-active-service-${key}`}
                aria-expanded={shown.has(key)}
                title={`${entry.title} · ${stateText}${entry.error ? ` · ${entry.error}` : ''}`}
                aria-label={`${entry.title}, ${stateText}. ${t(K + 'serviceLogs')}`}
                onClick={() => toggle(key)}
              >
                <span className='hub-status-dot' aria-hidden='true' />
                <span className='hub-n-label hub-status-name'>{entry.title}</span>
                <span className='hub-active-detail'>{stateText}</span>
              </button>
              <button
                type='button'
                className='hub-active-close'
                data-testid={`hub-active-service-stop-${key}`}
                title={t(K + 'serviceStopNamed', { name: entry.title })}
                aria-label={t(K + 'serviceStopNamed', { name: entry.title })}
                onClick={(event) => {
                  event.stopPropagation();
                  void stop({
                    packageId: entry.packageId,
                    connectionId: entry.connectionId,
                    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
                  });
                }}
              >
                <Square size={12} strokeWidth={1.75} aria-hidden='true' />
              </button>
            </div>
            {shown.has(key) ? <PackageServiceLog entry={entry} /> : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};
