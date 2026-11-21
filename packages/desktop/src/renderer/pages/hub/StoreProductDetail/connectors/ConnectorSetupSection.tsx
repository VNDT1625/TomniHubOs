/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Guided first-run setup of a connector (docs/platform/connectors-design.md section 4.4). The status list only reads:
 * Main checks for the app, the runner, the add-on hash and the loopback port, and this panel shows where each step
 * stands. The Connect button opens `ConnectDialog`, the single confirmation after which Main installs the pinned
 * add-on, starts the app and verifies the connection by itself. This panel never receives a path, command or secret
 * from Main and sends none: it names a package and a connection by id and nothing else. Styling lives in tomni-ui.css.
 */

import { Button } from '@arco-design/web-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectorSetupStatus } from '@/common/packages/adapter/connectorSetup';
import { ConnectDialog } from './ConnectDialog';

const K = 'guid.hubHome.connectors.';

type Props = Readonly<{ packageId: string; autoConnect?: boolean }>;

/** `app-found-link-needed` -> `appFoundLinkNeeded`: the i18n key of a hint code. */
const hintKey = (code: string): string =>
  code.replaceAll(/-([a-z])/gu, (_match, letter: string) => letter.toUpperCase());

const STEP_KEYS: Readonly<Record<string, string>> = {
  'detect-app': 'step.detectApp',
  'check-runner': 'step.checkRunner',
  'install-addon': 'step.installAddon',
  'start-server': 'step.startServer',
  verify: 'step.verify',
  keys: 'step.keys',
};

const shortHash = (value: string): string => `${value.slice(0, 12)}...${value.slice(-6)}`;

export const ConnectorSetupSection: React.FC<Props> = ({ packageId, autoConnect = false }) => {
  const { t } = useTranslation();
  const [statuses, setStatuses] = useState<ConnectorSetupStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string>();
    const [connecting, setConnecting] = useState<string>();
  const [autoConnectConsumed, setAutoConnectConsumed] = useState(false);

  const load = useCallback(
    async (probe: boolean): Promise<void> => {
      const api = window.electronAPI;
      if (!api?.connectors || !api.packageConnections) {
        setError(t(K + 'unavailable'));
        setLoading(false);
        return;
      }
      try {
        const listed = await api.packageConnections.list({ packageId });
        if (listed.ok === false) {
          setError(t(K + 'failed', { code: listed.error }));
          return;
        }
        const ids = listed.data.filter((item) => item.kind === 'mcp').map((item) => item.key.slice('mcp:'.length));
        const results = await Promise.all(
          ids.map((connectionId) => api.connectors?.status({ packageId, connectionId, probe }))
        );
        // A connection that is not a connector answers NOT_CONNECTOR and simply has no panel.
        setStatuses(
          results
            .flatMap((result) => (result?.ok === true ? [result.data] : []))
            .filter((status) => status.steps.length > 0)
        );
        setError(undefined);
      } catch {
        setError(t(K + 'unavailable'));
      } finally {
        setLoading(false);
      }
    },
    [packageId, t]
  );

  useEffect(() => {
    void load(false);
    const refresh = (): void => void load(false);
    window.addEventListener('focus', refresh);
    window.addEventListener('tomni-packages-changed', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('tomni-packages-changed', refresh);
    };
  }, [load]);

    // Run the existing setup flow only after successful Store install and the user's confirmation.
  useEffect(() => {
    if (!autoConnect || autoConnectConsumed || statuses.length === 0) return;
    const connector = statuses.find((status) => status.addon?.check === 'ok');
    if (!connector) return;
    setAutoConnectConsumed(true);
    setConnecting(connector.connectionId);
  }, [autoConnect, autoConnectConsumed, statuses]);

  const probe = async (): Promise<void> => {
    setProbing(true);
    try {
      await load(true);
    } finally {
      setProbing(false);
    }
  };

  const reveal = async (status: ConnectorSetupStatus): Promise<void> => {
    await window.electronAPI?.connectors?.revealAddon({
      packageId: status.packageId,
      connectionId: status.connectionId,
    });
  };

  if (loading || (statuses.length === 0 && error === undefined)) return null;
  return (
    <section className='connector-setup' data-testid='connector-setup'>
      {error === undefined ? null : <p className='connector-setup__error'>{error}</p>}
      {statuses.map((status) => (
        <article
          className='connector-setup__card'
          key={status.connectionId}
          data-testid={`connector-${status.connectionId}`}
        >
          <header className='connector-setup__header'>
            <h3>{t(K + 'title')}</h3>
            <p>{t(K + 'intro', { name: status.title })}</p>
          </header>
          {status.hasCodeExecution ? (
            <div className='connector-setup__risk' role='note'>
              <strong>{t(K + 'riskTitle')}</strong>
              <p>{t(K + 'riskBody')}</p>
            </div>
          ) : null}
          <ol className='connector-setup__steps'>
            {status.steps.map((step) => (
              <li className='connector-setup__step' data-state={step.state} key={step.id}>
                <span className='connector-setup__step-title'>{t(K + (STEP_KEYS[step.id] ?? 'step.verify'))}</span>
                <span className='connector-setup__badge'>{t(K + `state.${step.state}`)}</span>
                {step.code === undefined ? null : (
                  <p className='connector-setup__hint'>{t(K + `hint.${hintKey(step.code)}`)}</p>
                )}
                {step.id === 'detect-app' && status.appCandidates.length > 0 ? (
                  <p className='connector-setup__hint'>
                    {t(K + 'appCandidates', { count: status.appCandidates.length })}
                  </p>
                ) : null}
                {step.id === 'start-server' ? <p className='connector-setup__hint'>{t(K + 'serverStart')}</p> : null}
              </li>
            ))}
          </ol>
          <dl className='connector-setup__facts'>
            <dt>{t(K + 'command')}</dt>
            <dd>
              <code>{status.command}</code>
            </dd>
            {status.fixedEnv.length > 0 ? (
              <>
                <dt>{t(K + 'fixedSettings')}</dt>
                <dd>
                  <code>{status.fixedEnv.map((item) => `${item.name}=${item.value}`).join('  ')}</code>
                </dd>
              </>
            ) : null}
            {status.localPort === undefined ? null : (
              <>
                <dt>{t(K + 'localPort')}</dt>
                <dd>
                  <code>127.0.0.1:{status.localPort}</code>
                </dd>
              </>
            )}
            {status.addon === undefined ? null : (
              <>
                <dt>{t(K + 'addon.file')}</dt>
                <dd>
                  <code>{status.addon.path}</code>
                  <span className='connector-setup__hash' title={status.addon.sha256}>
                    sha256 {shortHash(status.addon.sha256)}
                  </span>
                  <p className='connector-setup__hint'>{t(K + 'addon.install')}</p>
                  <Button size='mini' onClick={() => void reveal(status)} data-testid='connector-reveal-addon'>
                    {t(K + 'addon.reveal')}
                  </Button>
                </dd>
              </>
            )}
          </dl>
          <footer className='connector-setup__footer'>
            {status.addon === undefined ? null : (
              <Button
                size='small'
                type='primary'
                onClick={() => setConnecting(status.connectionId)}
                data-testid='connector-connect'
              >
                {t(K + 'connect.button')}
              </Button>
            )}
            <Button size='small' loading={probing} onClick={() => void probe()} data-testid='connector-probe'>
              {t(status.loopback === undefined ? K + 'probe' : K + 'recheck')}
            </Button>
            {status.loopback === undefined ? null : (
              <span className='connector-setup__probe' data-reachable={status.loopback.reachable}>
                {status.loopback.reachable ? t(K + 'reachable', { port: status.localPort }) : t(K + 'hint.portClosed')}
              </span>
            )}
            {status.loopback?.exposedOnNetwork === true ? (
              <p className='connector-setup__risk' role='alert'>
                {t(K + 'exposed')}
              </p>
            ) : null}
          </footer>
        </article>
      ))}
      {connecting === undefined ? null : (
        <ConnectDialog
          packageId={packageId}
          connectionId={connecting}
          onClose={() => setConnecting(undefined)}
          onFinished={() => void load(true)}
        />
      )}
    </section>
  );
};
