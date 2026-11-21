/**
 * Live output of one program of a package service. Main already masked secrets and sends only the newest lines; this
 * only displays them. Used by the package page and by the sidebar Active section.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageServiceEntry, PackageServiceRequest } from '@/common/types/platform/packageConnections';
import { useServiceLog } from './usePackageServices';

const K = 'guid.hubHome.connections.';

type Props = Readonly<{ entry: PackageServiceEntry }>;

export const PackageServiceLog: React.FC<Props> = ({ entry }) => {
  const { t } = useTranslation();
  const programs = entry.programs ?? [];
  const [chosen, setChosen] = useState<string>();
  const serviceId = chosen ?? programs[0]?.id;
  const request: PackageServiceRequest = {
    packageId: entry.packageId,
    connectionId: entry.connectionId,
    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
  };
  const lines = useServiceLog(request, serviceId);
  return (
    <div className='hub-service-log-box'>
      {programs.length > 1 ? (
        <div className='hub-service-log-tabs' role='tablist'>
          {programs.map((program) => (
            <button
              key={program.id}
              type='button'
              role='tab'
              aria-selected={program.id === serviceId}
              className='hub-service-log-tab'
              onClick={() => setChosen(program.id)}
            >
              {program.id}
            </button>
          ))}
        </div>
      ) : null}
      <pre
        className='hub-service-log'
        role='log'
        aria-label={t(K + 'serviceLogLabel', { name: entry.title })}
        data-testid={`service-log-${entry.connectionId}`}
      >
        {lines.length === 0 ? t(K + 'serviceNoLogs') : lines.map((line) => line.text).join('\n')}
      </pre>
    </div>
  );
};
