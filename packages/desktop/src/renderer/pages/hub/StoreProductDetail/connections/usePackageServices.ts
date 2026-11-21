/**
 * Running package services (docs/platform/repotopackage-design.md S4 and S17). The renderer only names a package and a
 * connection; Main finds the folder, the command and the address. A failed read is a silent skip: the list stays as it was.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PackageServiceEntry,
  PackageServiceKind,
  PackageServiceLogLine,
  PackageServiceRequest,
} from '@/common/types/platform/packageConnections';

/** Dispatched after a start or stop so every list on screen reads again at once. */
export const SERVICES_CHANGED_EVENT = 'tomni-package-services-changed';
const POLL_MS = 3000;
const LOG_POLL_MS = 2000;

/** Outcome of a start the screen can word: Main's reason text is shown from the list, never from the error. */
export type ServiceStartOutcome = 'started' | 'unsupported' | 'failed';

/** The connection id inside a connection key (`${kind}:${id}`). */
export const connectionIdOf = (key: string): string => key.slice(key.indexOf(':') + 1);

export const sameService = (entry: PackageServiceEntry, request: PackageServiceRequest): boolean =>
  entry.packageId === request.packageId &&
  entry.connectionId === request.connectionId &&
  (entry.kind ?? 'service') === (request.kind ?? 'service');

export const kindOfConnection = (kind: string): PackageServiceKind => (kind === 'launcher' ? 'launcher' : 'service');

const announce = (): void => {
  window.dispatchEvent(new Event(SERVICES_CHANGED_EVENT));
};

export const usePackageServices = (): Readonly<{
  services: readonly PackageServiceEntry[];
  start: (request: PackageServiceRequest) => Promise<ServiceStartOutcome>;
  stop: (request: PackageServiceRequest) => Promise<void>;
  refresh: () => Promise<void>;
}> => {
  const [services, setServices] = useState<readonly PackageServiceEntry[]>([]);
  const alive = useRef(true);

  const refresh = useCallback(async (): Promise<void> => {
    const api = window.electronAPI?.packageConnections;
    if (!api) return;
    try {
      const result = await api.servicesList({});
      if (alive.current && result.ok === true) setServices(result.data);
    } catch {
      // Display only: keep what is on screen.
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void refresh();
    }, POLL_MS);
    const onChanged = (): void => void refresh();
    window.addEventListener(SERVICES_CHANGED_EVENT, onChanged);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener(SERVICES_CHANGED_EVENT, onChanged);
    };
  }, [refresh]);

  const start = useCallback(
    async (request: PackageServiceRequest): Promise<ServiceStartOutcome> => {
      const api = window.electronAPI?.packageConnections;
      if (!api) return 'failed';
      let outcome: ServiceStartOutcome = 'failed';
      try {
        const result = await api.servicesStart(request);
        if (result.ok === true) outcome = 'started';
        else if (result.error === 'UNSUPPORTED') outcome = 'unsupported';
      } catch {
        outcome = 'failed';
      }
      await refresh();
      announce();
      return outcome;
    },
    [refresh]
  );

  const stop = useCallback(
    async (request: PackageServiceRequest): Promise<void> => {
      const api = window.electronAPI?.packageConnections;
      if (!api) return;
      try {
        await api.servicesStop(request);
      } catch {
        // The next list read shows what is really running.
      }
      await refresh();
      announce();
    },
    [refresh]
  );

  return { services, start, stop, refresh };
};

/** The newest output of one program, read again while the log is on screen. */
export const useServiceLog = (
  request: PackageServiceRequest,
  serviceId: string | undefined
): readonly PackageServiceLogLine[] => {
  const [lines, setLines] = useState<readonly PackageServiceLogLine[]>([]);
  const { packageId, connectionId, kind } = request;
  useEffect(() => {
    if (serviceId === undefined) return undefined;
    let active = true;
    const read = async (): Promise<void> => {
      const api = window.electronAPI?.packageConnections;
      if (!api) return;
      try {
        const result = await api.servicesLogs({
          packageId,
          connectionId,
          serviceId,
          ...(kind === undefined ? {} : { kind }),
        });
        if (active && result.ok === true) setLines(result.data);
      } catch {
        // Display only.
      }
    };
    void read();
    const timer = window.setInterval(() => {
      void read();
    }, LOG_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [packageId, connectionId, kind, serviceId]);
  return lines;
};
