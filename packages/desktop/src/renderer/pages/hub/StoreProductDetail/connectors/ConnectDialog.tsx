/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The one confirmation dialog of the Connect flow (docs/platform/connectors-design.md section 4.4).
 *
 * 1. On open it asks Main to read the environment (`connectCheck`); that changes nothing.
 * 2. It states what pressing Continue will do, including every download, the write into the app's folders, starting
 *    the app and opening the loopback port. Cancel closes the dialog and nothing has happened.
 * 3. Continue sends only the plan id. Main then runs every step on its own; this dialog shows each step's state and,
 *    on a failure, a stable code turned into text with a manual fallback.
 *
 * The renderer never sends a path, a command, a port or a hash: Main derives them from the signed package. Styling
 * lives in tomni-ui.css.
 */

import { Button, Modal } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectorPlan, ConnectorRunState, ConnectorRunStepId } from '@/common/packages/adapter/connectorSetup';

const K = 'guid.hubHome.connectors.connect.';
const POLL_MS = 700;

const STEP_KEYS: Readonly<Record<ConnectorRunStepId, string>> = {
  check: 'step.check',
  download: 'step.download',
  'install-addon': 'step.installAddon',
  'enable-addon': 'step.enableAddon',
  'start-server': 'step.startServer',
  verify: 'step.verify',
};

type Phase = 'checking' | 'confirm' | 'running' | 'finished' | 'error';

type Props = Readonly<{
  packageId: string;
  connectionId: string;
  onClose: () => void;
  /** Called once a run ended (success or failure) so the panel can read the status again. */
  onFinished?: (result: ConnectorRunState) => void;
}>;

const shortHash = (value: string): string => `${value.slice(0, 12)}...${value.slice(-6)}`;

/** `runner-missing` -> `runnerMissing`: the i18n key of a failure code. */
const failureKey = (code: string): string =>
  `failure.${code.replaceAll(/-([a-z])/gu, (_match, letter: string) => letter.toUpperCase())}`;

export const ConnectDialog: React.FC<Props> = ({ packageId, connectionId, onClose, onFinished }) => {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>('checking');
  const [plan, setPlan] = useState<ConnectorPlan>();
  const [run, setRun] = useState<ConnectorRunState>();
  const [errorCode, setErrorCode] = useState<string>();
  const alive = useRef(true);
  const runId = useRef<string | undefined>(undefined);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const api = window.electronAPI?.connectors;
    if (api?.connectCheck === undefined) {
      setErrorCode('UNAVAILABLE');
      setPhase('error');
      return;
    }
    void api.connectCheck({ packageId, connectionId }).then(
      (result) => {
        if (!alive.current) return;
        if (result.ok === false) {
          setErrorCode(result.error);
          setPhase('error');
        } else {
          setPlan(result.data);
          setPhase('confirm');
        }
      },
      () => {
        if (!alive.current) return;
        setErrorCode('FAILED');
        setPhase('error');
      }
    );
  }, [packageId, connectionId]);

  const follow = useCallback(
    async (id: string): Promise<void> => {
      const api = window.electronAPI?.connectors;
      if (api === undefined) return;
      while (alive.current) {
        // oxlint-disable-next-line no-await-in-loop -- sequential polling of one run
        const result = await api.connectProgress({ runId: id });
        if (!alive.current) return;
        if (result.ok === false) {
          setErrorCode(result.error);
          setPhase('error');
          return;
        }
        setRun(result.data);
        if (result.data.status !== 'running') {
          setPhase('finished');
          onFinished?.(result.data);
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- sequential polling of one run
        await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
      }
    },
    [onFinished]
  );

  const proceed = async (): Promise<void> => {
    const api = window.electronAPI?.connectors;
    if (api === undefined || plan === undefined) return;
    setPhase('running');
    const started = await api.connectStart({ packageId, connectionId, planId: plan.planId });
    if (started.ok === false) {
      setErrorCode(started.error);
      setPhase('error');
      return;
    }
    runId.current = started.data.runId;
    await follow(started.data.runId);
  };

  const stopRun = async (): Promise<void> => {
    const id = runId.current;
    if (id !== undefined) await window.electronAPI?.connectors?.connectCancel({ runId: id });
  };

  const blocked = plan !== undefined && plan.blockers.length > 0;
  const title = t(K + 'dialog.title', { name: plan?.title ?? '' });

  return (
    <Modal
      visible
      title={title}
      footer={null}
      maskClosable={false}
      closable={phase !== 'running'}
      onCancel={onClose}
      className='connector-connect'
    >
      <div className='connector-connect__body' data-testid='connector-connect-dialog' data-phase={phase}>
        {phase === 'checking' ? <p className='connector-connect__note'>{t(K + 'checking')}</p> : null}

        {phase === 'error' ? (
          <>
            <p className='connector-connect__failure' role='alert'>
              {t(K + 'error', { code: errorCode ?? 'FAILED' })}
            </p>
            <div className='connector-connect__actions'>
              <Button onClick={onClose} data-testid='connect-close'>
                {t(K + 'close')}
              </Button>
            </div>
          </>
        ) : null}

        {phase === 'confirm' && plan !== undefined ? (
          <>
            <p className='connector-connect__note'>{t(K + 'dialog.intro')}</p>
            {blocked ? (
              <ul className='connector-connect__blockers' role='alert'>
                {plan.blockers.map((code) => (
                  <li key={code} data-testid={`connect-blocker-${code}`}>
                    {t(K + failureKey(code))}
                  </li>
                ))}
              </ul>
            ) : null}
            <ul className='connector-connect__list' data-testid='connect-plan'>
              {plan.blender === undefined ? null : (
                <li>{t(K + 'dialog.blender', { path: plan.blender.path, version: plan.blender.version ?? '' })}</li>
              )}
              <li>{t(K + 'dialog.download', { package: plan.serverPackage })}</li>
              <li>
                {t(plan.addon.state === 'current' ? K + 'dialog.installCurrent' : K + 'dialog.install', {
                  version: plan.addon.version,
                  hash: shortHash(plan.addon.sha256),
                  folder: plan.addon.folder,
                })}
              </li>
              <li>{t(K + 'dialog.enable')}</li>
              <li>{t(K + 'dialog.start')}</li>
              <li>{t(K + 'dialog.port', { port: plan.port.number })}</li>
              {plan.port.busy ? <li>{t(K + 'dialog.portBusy', { port: plan.port.number })}</li> : null}
              <li>{t(K + 'dialog.consent')}</li>
            </ul>
            <div className='connector-connect__actions'>
              <Button onClick={onClose} data-testid='connect-cancel'>
                {t(K + 'cancel')}
              </Button>
              <Button type='primary' disabled={blocked} onClick={() => void proceed()} data-testid='connect-continue'>
                {t(K + 'continue')}
              </Button>
            </div>
          </>
        ) : null}

        {(phase === 'running' || phase === 'finished') && run !== undefined ? (
          <>
            <ol className='connector-connect__steps' data-testid='connect-steps'>
              {run.steps.map((step) => (
                <li className='connector-connect__step' data-state={step.state} key={step.id}>
                  <span>{t(K + STEP_KEYS[step.id])}</span>
                  <span className='connector-setup__badge'>{t(K + `state.${step.state}`)}</span>
                </li>
              ))}
            </ol>
            {run.status === 'succeeded' ? (
              <p className='connector-connect__success' role='status'>
                {t(K + 'success', { version: run.blenderVersion ?? '' })}
              </p>
            ) : null}
            {run.failure === undefined ? null : (
              <p className='connector-connect__failure' role='alert' data-testid='connect-failure'>
                {t(K + failureKey(run.failure.code))}
              </p>
            )}
          </>
        ) : null}
        {phase === 'running' && run === undefined ? (
          <p className='connector-connect__note'>{t(K + 'starting')}</p>
        ) : null}
        {phase === 'running' ? (
          <div className='connector-connect__actions'>
            <Button onClick={() => void stopRun()} data-testid='connect-stop'>
              {t(K + 'stop')}
            </Button>
          </div>
        ) : null}
        {phase === 'finished' ? (
          <div className='connector-connect__actions'>
            <Button type='primary' onClick={onClose} data-testid='connect-close'>
              {t(K + 'close')}
            </Button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
};
