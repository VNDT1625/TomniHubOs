/**
 * Start, Stop, status and log of one `service` or source/compose `launcher` connection (docs/platform/repotopackage-design.md
 * S4). Nothing here approves anything: a connection must already be on, which went through the approval dialog that shows
 * the exact command, and Start runs only when the person presses it.
 */
import { Button, Tag } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageConnectionView, PackageServiceRequest } from '@/common/types/platform/packageConnections';
import { PackageServiceLog } from './PackageServiceLog';
import {
  connectionIdOf,
  kindOfConnection,
  sameService,
  usePackageServices,
  type ServiceStartOutcome,
} from './usePackageServices';

const K = 'guid.hubHome.connections.';

type Props = Readonly<{
  packageId: string;
  item: PackageConnectionView;
  /** Another request of the page is in flight. */
  locked: boolean;
}>;

export const PackageServiceControls: React.FC<Props> = ({ packageId, item, locked }) => {
  const { t } = useTranslation();
  const { services, start, stop } = usePackageServices();
  const [working, setWorking] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [outcome, setOutcome] = useState<ServiceStartOutcome>();
  const request: PackageServiceRequest = {
    packageId,
    connectionId: connectionIdOf(item.key),
    kind: kindOfConnection(item.kind),
  };
  const entry = services.find((candidate) => sameService(candidate, request));
  const state = entry?.state ?? 'stopped';
  const color = state === 'running' ? 'green' : state === 'error' ? 'red' : state === 'starting' ? 'orange' : undefined;

  const run = async (action: () => Promise<void>): Promise<void> => {
    setWorking(true);
    try {
      await action();
    } finally {
      setWorking(false);
    }
  };

  if (!item.enabled) return <small>{t(K + 'serviceTurnOnFirst')}</small>;
  return (
    <div className='hub-service-controls' data-testid={`service-controls-${item.key}`}>
      <Tag color={color} data-testid={`service-state-${item.key}`}>
        {t(K + 'serviceState.' + state)}
      </Tag>
      {entry?.error ? <small role='alert'>{entry.error}</small> : null}
      {outcome === 'unsupported' ? <small role='alert'>{t(K + 'serviceUnsupported')}</small> : null}
      {outcome === 'failed' && !entry?.error ? <small role='alert'>{t(K + 'serviceStartFailed')}</small> : null}
      {entry === undefined || state === 'error' ? (
        <Button
          type='primary'
          size='small'
          loading={working}
          disabled={locked || working}
          onClick={() =>
            void run(async () => {
              setOutcome(undefined);
              setOutcome(await start(request));
            })
          }
        >
          {t(K + 'serviceStart')}
        </Button>
      ) : null}
      {entry !== undefined ? (
        <Button
          size='small'
          status='danger'
          disabled={locked || working}
          onClick={() =>
            void run(async () => {
              setOutcome(undefined);
              await stop(request);
            })
          }
        >
          {t(K + 'serviceStop')}
        </Button>
      ) : null}
      {entry !== undefined ? (
        <Button size='small' aria-expanded={showLog} onClick={() => setShowLog((current) => !current)}>
          {t(K + (showLog ? 'serviceHideLogs' : 'serviceLogs'))}
        </Button>
      ) : null}
      {entry !== undefined && showLog ? <PackageServiceLog entry={entry} /> : null}
    </div>
  );
};
