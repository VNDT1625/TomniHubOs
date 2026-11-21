/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The connect flow of a local-app connector (docs/platform/connectors-design.md section 4.4), in the owner's order:
 *
 * 1. `check` reads the environment (runner, app, add-on, port) and returns a plan. It changes nothing and runs no
 *    program that could change anything.
 * 2. The renderer shows ONE confirmation dialog built from the plan. Nothing happens on Cancel.
 * 3. `start` accepts only a live, single-use `planId` that still matches what Main sees now, then runs everything
 *    automatically: pin check, fetch of the pinned server package, install and enable of the pinned add-on, start of
 *    the app (the add-on opens its own loopback server), and an identity probe. Each step reports its state; a failure
 *    stops the run with a stable code the UI turns into a message and a manual fallback.
 *
 * Per-call consent for code and destructive tools is a separate gate (`gate.ts`) and is untouched. Turning the MCP
 * connection itself on stays with the existing connection approval.
 *
 * Execution-path definition (AGENTS.md section 6) is in connectors-design.md section 10. The programs run through
 * `ConnectPorts`; this file only sequences them.
 */

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { hashDirectoryTree } from '@process/integrations/connections/hosts/exec/sourceTree';
import type {
  ConnectorFailureCode,
  ConnectorPlan,
  ConnectorRunState,
  ConnectorRunStepId,
  ConnectorRunStepState,
} from '@/common/packages/adapter/connectorSetup';
import { CONNECTOR_RUN_STEPS } from '@/common/packages/adapter/connectorSetup';
import { sha256Hex, verifyAddonFile } from '../addonIntegrity';
import type { ConnectInputs } from '../setup';
import {
  ADDON_MODULE,
  formatVersion,
  isSupportedBlender,
  parseBlenderVersion,
  pickNewest,
  versionFromPath,
  type BlenderVersion,
} from './blenderEnv';
import type { ConnectAuditEvent, ConnectPorts } from './types';

const PLAN_TTL_MS = 10 * 60 * 1000;
const MAX_PLANS = 8;
const MAX_RUNS = 8;
const START_WAIT_MS = 60_000;
const START_POLL_MS = 500;
const VERIFY_ATTEMPTS = 6;
const VERIFY_POLL_MS = 1000;

export type ConnectTiming = Readonly<{
  planTtlMs: number;
  startWaitMs: number;
  startPollMs: number;
  verifyAttempts: number;
  verifyPollMs: number;
}>;

/**
 * The pairing step of a connector whose bridge authenticates Main (design 3.7, task T9). `prepare` runs only on a run that
 * is about to install the add-on and makes a fresh pairing secret in memory; the run commits it once the add-on is in
 * place and aborts it on any failure or cancel, so a failed Connect leaves the previous pairing untouched. It returns
 * undefined for a package that does not pair. Giving the secret to the installer is the provisioning step (task T10).
 */
export type ConnectPending = Readonly<{
  commit: () => Promise<void>;
  abort: () => void;
  withProvisionFile?: <T>(directory: string, use: (filePath: string) => Promise<T>) => Promise<T>;
}>;
export type ConnectPairing = Readonly<{
  prepare: (target: Readonly<{ packageId: string; connectionId: string }>) => ConnectPending | undefined;
}>;

export type ConnectServiceDeps = Readonly<{
  inputs: (packageId: string, connectionId: string) => Promise<ConnectInputs | 'not-found' | 'not-connector'>;
  ports: ConnectPorts;
  /** Content-free receipt of each step. Never throws into the flow. */
  audit?: (event: ConnectAuditEvent) => void;
  now?: () => number;
  newId?: () => string;
  timing?: Partial<ConnectTiming>;
  /** Optional: rotates the bridge pairing secret on a run that installs the add-on. */
  pairing?: ConnectPairing;
}>;

export type StartResult =
  | Readonly<{ ok: true; runId: string }>
  | Readonly<{ ok: false; error: 'not-found' | 'not-connector' | 'plan-expired' | 'busy' }>;

/** What `assess` learned; the bytes and path stay inside Main. */
type Assessment = Readonly<{
  inputs: ConnectInputs;
  blockers: ConnectorFailureCode[];
  blenderPath: string | undefined;
  pathVersion: BlenderVersion | undefined;
  addonBytes: Buffer | undefined;
  serverPackage: string;
  running: boolean;
  busy: boolean;
  install: Awaited<ReturnType<ConnectPorts['addonInstallState']>>;
  fingerprint: string;
}>;

type StoredPlan = Readonly<{ packageId: string; connectionId: string; fingerprint: string; expiresAt: number }>;

type Run = {
  state: ConnectorRunState;
  packageId: string;
  connectionId: string;
  controller: AbortController;
  finished: boolean;
};

const serverPackageOf = (args: readonly string[]): string => {
  const fromIndex = args.indexOf('--from');
  return (fromIndex >= 0 ? args[fromIndex + 1] : args.find((arg) => !arg.startsWith('-'))) ?? '';
};

const asRecord = (entries: ConnectInputs['fixedEnv']): Record<string, string> =>
  Object.fromEntries(entries.map((entry) => [entry.name, entry.value]));

type StageResult = 'done' | 'skipped' | Readonly<{ code: ConnectorFailureCode }>;

export const createConnectService = (deps: ConnectServiceDeps) => {
  const { ports } = deps;
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const timing: ConnectTiming = {
    planTtlMs: PLAN_TTL_MS,
    startWaitMs: START_WAIT_MS,
    startPollMs: START_POLL_MS,
    verifyAttempts: VERIFY_ATTEMPTS,
    verifyPollMs: VERIFY_POLL_MS,
    ...deps.timing,
  };
  const plans = new Map<string, StoredPlan>();
  const runs = new Map<string, Run>();

  const record = (event: ConnectAuditEvent): void => {
    try {
      deps.audit?.(event);
    } catch {
      // A receipt problem must never change what the flow does.
    }
  };

  /** Reads everything the plan shows. Pure reads: no program that changes anything runs here. */
  const assess = async (inputs: ConnectInputs): Promise<Assessment> => {
    const blenderPath = inputs.linkedPath ?? pickNewest(inputs.candidates);
    const pathVersion = blenderPath === undefined ? undefined : versionFromPath(blenderPath);
    let addonBytes: Buffer | undefined;
    try {
      addonBytes = await inputs.readAddon();
    } catch {
      addonBytes = undefined;
    }
    const bytes = addonBytes;
    const addonCheck = await verifyAddonFile(async () => {
      if (bytes === undefined) throw new Error('missing');
      return bytes;
    }, inputs.addon);
    const [running, listener, install] = await Promise.all([
      blenderPath === undefined ? Promise.resolve(false) : ports.isBlenderRunning(),
      ports.listener(inputs.port),
      ports.addonInstallState(
        inputs.addon.sha256,
        pathVersion === undefined ? undefined : formatVersion(pathVersion),
        inputs.addon.dir === undefined ? 'blender_mcp' : 'tomni_bridge'
      ),
    ]);
    const blockers: ConnectorFailureCode[] = [];
    if (!inputs.commandFound) blockers.push('runner-missing');
    if (blenderPath === undefined) blockers.push('blender-not-found');
    else if (pathVersion !== undefined && !isSupportedBlender(pathVersion)) blockers.push('blender-too-old');
        if (!addonCheck.ok) blockers.push('addon-unverified');
    if (inputs.addon.dir !== undefined) {
      const folderCheck = inputs.addonFolder === undefined
        ? undefined
        : await hashDirectoryTree(inputs.addonFolder);
      if (!folderCheck?.ok || folderCheck.digest !== inputs.addon.dirSha256)
        blockers.push('addon-unverified');
    }
    if (running && !listener.reachable) blockers.push('blender-running');
    const serverPackage = serverPackageOf(inputs.args);
    const fingerprint = sha256Hex(
      Buffer.from(
        JSON.stringify([
          inputs.packageId,
          inputs.connectionId,
          blenderPath ?? '',
          inputs.addon.sha256,
          inputs.port,
          inputs.command,
          inputs.args,
          inputs.fixedEnv,
          blockers,
        ])
      )
    );
    return {
      inputs,
      blockers,
      blenderPath,
      pathVersion,
      addonBytes: addonCheck.ok ? addonBytes : undefined,
      serverPackage,
      running,
      busy: listener.reachable,
      install,
      fingerprint,
    };
  };

  const prunePlans = (): void => {
    const limit = now();
    for (const [id, plan] of plans) if (plan.expiresAt <= limit) plans.delete(id);
    while (plans.size >= MAX_PLANS) {
      const oldest = plans.keys().next();
      if (oldest.done === true) break;
      plans.delete(oldest.value);
    }
  };

  const pruneRuns = (): void => {
    for (const [id, run] of runs) {
      if (runs.size < MAX_RUNS) break;
      if (run.finished) runs.delete(id);
    }
  };

  const publicPlan = (assessment: Assessment, planId: string): ConnectorPlan => ({
    planId,
    packageId: assessment.inputs.packageId,
    connectionId: assessment.inputs.connectionId,
    title: assessment.inputs.title,
    blockers: assessment.blockers,
    runner: { command: assessment.inputs.command, found: assessment.inputs.commandFound },
    serverPackage: assessment.serverPackage,
    ...(assessment.blenderPath === undefined
      ? {}
      : {
          blender: {
            path: assessment.blenderPath,
            ...(assessment.pathVersion === undefined ? {} : { version: formatVersion(assessment.pathVersion) }),
          },
        }),
    blenderRunning: assessment.running,
    addon: {
      version: assessment.inputs.addon.version,
      sha256: assessment.inputs.addon.sha256,
      folder: assessment.install.folder,
      state: assessment.install.state,
    },
    port: { number: assessment.inputs.port, busy: assessment.busy },
  });

  const check = async (
    packageId: string,
    connectionId: string
  ): Promise<ConnectorPlan | 'not-found' | 'not-connector'> => {
    const inputs = await deps.inputs(packageId, connectionId);
    if (typeof inputs === 'string') return inputs;
    const assessment = await assess(inputs);
    prunePlans();
    const planId = newId();
    plans.set(planId, {
      packageId,
      connectionId,
      fingerprint: assessment.fingerprint,
      expiresAt: now() + timing.planTtlMs,
    });
    return publicPlan(assessment, planId);
  };

  const emptyState = (runId: string): ConnectorRunState => ({
    runId,
    status: 'running',
    steps: CONNECTOR_RUN_STEPS.map((id) => ({ id, state: 'pending' as const })),
  });

  const execute = async (run: Run, assessment: Assessment): Promise<void> => {
    const { signal } = run.controller;
    const { inputs } = assessment;
    const { state } = run;
    const executable = assessment.blenderPath;
    const addon = assessment.addonBytes;
    // Written inside step closures, so it lives in an object that flow analysis does not narrow.
    const found: { version?: BlenderVersion; serving: boolean } = { serving: false };
    // The fresh pairing secret of this run, alive from just before the install until it is committed or dropped.
    let pairing: ConnectPending | undefined;
    const mark = (id: ConnectorRunStepId, next: ConnectorRunStepState): void => {
      const step = state.steps.find((entry) => entry.id === id);
      if (step !== undefined) step.state = next;
    };
    const event = (step: string, outcome: ConnectAuditEvent['outcome'], code?: string): void =>
      record({
        runId: state.runId,
        packageId: run.packageId,
        connectionId: run.connectionId,
        step,
        outcome,
        ...(code === undefined ? {} : { code }),
      });
    const stop = (step: ConnectorRunStepId, code: ConnectorFailureCode): false => {
      // Every failure and cancel passes through here, so an uncommitted secret never outlives a failed run.
      pairing?.abort();
      mark(step, 'failed');
      state.failure = { step, code };
      state.status = code === 'cancelled' ? 'cancelled' : 'failed';
      event(step, code === 'cancelled' ? 'cancelled' : 'failed', code);
      return false;
    };
    const stage = async (id: ConnectorRunStepId, work: () => Promise<StageResult>): Promise<boolean> => {
      if (signal.aborted) return stop(id, 'cancelled');
      mark(id, 'running');
      event(id, 'started');
      let result: StageResult;
      try {
        result = await work();
      } catch {
        result = { code: 'unexpected' };
      }
      if (signal.aborted) return stop(id, 'cancelled');
      if (typeof result !== 'string') return stop(id, result.code);
      mark(id, result);
      event(id, result === 'done' ? 'done' : 'skipped');
      return true;
    };

        if (executable === undefined || addon === undefined || assessment.blockers.includes('addon-unverified')) {
      stop('check', executable === undefined ? 'blender-not-found' : 'addon-unverified');
      return;
    }

        const proceed =

      (await stage('check', async () => {
        const text = await ports.blenderVersionText(executable, signal);
        const parsed = text === undefined ? undefined : parseBlenderVersion(text);
        if (parsed === undefined) return { code: 'blender-not-found' };
        if (!isSupportedBlender(parsed)) return { code: 'blender-too-old' };
        found.version = parsed;
        if ((await ports.listener(inputs.port)).reachable) {
          const identity = await ports.identity(inputs.port, signal);
          if (identity.kind !== 'ours') return { code: 'port-busy' };
          found.serving = true;
        } else if (await ports.isBlenderRunning()) {
          return { code: 'blender-running' };
        }
        return 'done';
      })) &&
      (await stage('download', async () =>
        (await ports.warmRunner({
          command: inputs.command,
          args: inputs.args,
          fixedEnv: asRecord(inputs.fixedEnv),
          signal,
        }))
          ? 'done'
          : { code: 'download-failed' }
      ));
    if (!proceed) return;

    if (found.serving) {
      mark('install-addon', 'skipped');
      mark('enable-addon', 'skipped');
      mark('start-server', 'skipped');
    } else {
      try {
        pairing = deps.pairing?.prepare({ packageId: inputs.packageId, connectionId: inputs.connectionId });
      } catch {
        stop('install-addon', 'unexpected');
        return;
      }
            // Only the signed Tomni folder requires pairing. Without a private provisioning
      // path, there must not be a bridge capable of serving unauthenticated requests.
      if (inputs.addon.dir !== undefined && pairing?.withProvisionFile === undefined) {
        stop('install-addon', 'addon-unverified');
        return;
      }
      mark('install-addon', 'running');
      event('install-addon', 'started');
      let outcome: Awaited<ReturnType<ConnectPorts['installAndEnable']>>;
      try {
                const install = (provisionFile?: string) =>
          ports.installAndEnable({
            executable,
            addon,
            sha256: inputs.addon.sha256,
            module: inputs.addon.dir === undefined ? ADDON_MODULE : 'tomni_bridge',
            version: found.version!,
            signal,
            ...(inputs.addon.dir === undefined ? {} : {
              addonDirectory: inputs.addonFolder,
              addonDirSha256: inputs.addon.dirSha256,
              ...(provisionFile === undefined ? {} : { provisionFile }),
            }),
          });
        outcome = found.version === undefined
          ? { ok: false, stage: 'install', installed: false }
          : inputs.addon.dir === undefined
            ? await install()
            : await pairing!.withProvisionFile!(os.tmpdir(), (file) => install(file));
      } catch {
        outcome = { ok: false, stage: 'install', installed: false };
      }
      if (signal.aborted) {
        stop('install-addon', 'cancelled');
        return;
      }
      if (outcome.ok === false) {
        if (outcome.installed) {
          mark('install-addon', 'done');
          event('install-addon', 'done');
          stop('enable-addon', 'enable-failed');
        } else {
          stop('install-addon', outcome.stage === 'enable' ? 'enable-failed' : 'install-failed');
        }
        return;
      }
      mark('install-addon', 'done');
      event('install-addon', 'done');
      mark('enable-addon', 'done');
      event('enable-addon', 'done');
      if (pairing !== undefined) {
        // The add-on holds the new secret now: make it the pairing. Failing here leaves the add-on paired to a secret
        // Main does not keep, which the next Connect replaces.
        try {
          await pairing.commit();
        } catch {
          stop('enable-addon', 'unexpected');
          return;
        }
      }

      const started = await stage('start-server', async () => {
        if (!(await ports.launchApp(executable))) return { code: 'start-failed' };
        const deadline = now() + timing.startWaitMs;
        while (now() < deadline) {
          // oxlint-disable-next-line no-await-in-loop -- sequential polling of one port
          await ports.sleep(timing.startPollMs, signal);
          if (signal.aborted) return { code: 'cancelled' };
          // oxlint-disable-next-line no-await-in-loop -- sequential polling of one port
          if ((await ports.listener(inputs.port)).reachable) return 'done';
        }
        return { code: 'start-failed' };
      });
      if (!started) return;
    }

    const verified = await stage('verify', async () => {
      for (let attempt = 0; attempt < timing.verifyAttempts; attempt += 1) {
        if (attempt > 0) {
          // oxlint-disable-next-line no-await-in-loop -- the add-on answers only once Blender's main loop runs
          await ports.sleep(timing.verifyPollMs, signal);
          if (signal.aborted) return { code: 'cancelled' };
        }
        // oxlint-disable-next-line no-await-in-loop -- sequential retries of one probe
        const identity = await ports.identity(inputs.port, signal);
        if (identity.kind === 'not-ours') return { code: 'identity-failed' };
        if (identity.kind === 'ours') {
          // oxlint-disable-next-line no-await-in-loop -- single follow-up check
          const report = await ports.listener(inputs.port);
          if (report.exposedOn.length > 0) return { code: 'port-exposed' };
          if (identity.blenderVersion !== undefined) state.blenderVersion = identity.blenderVersion;
          return 'done';
        }
      }
      return { code: 'identity-failed' };
    });
    if (verified) state.status = 'succeeded';
  };

  const start = async (packageId: string, connectionId: string, planId: string): Promise<StartResult> => {
    const stored = plans.get(planId);
    // A plan is single use whatever happens next.
    plans.delete(planId);
    if (
      stored === undefined ||
      stored.expiresAt <= now() ||
      stored.packageId !== packageId ||
      stored.connectionId !== connectionId
    ) {
      return { ok: false, error: 'plan-expired' };
    }
    for (const run of runs.values()) {
      if (!run.finished && run.packageId === packageId && run.connectionId === connectionId) {
        return { ok: false, error: 'busy' };
      }
    }
    const inputs = await deps.inputs(packageId, connectionId);
    if (typeof inputs === 'string') return { ok: false, error: inputs };
    const assessment = await assess(inputs);
    // What Main sees now must be what the person confirmed.
    if (assessment.fingerprint !== stored.fingerprint || assessment.blockers.length > 0) {
      return { ok: false, error: 'plan-expired' };
    }
    pruneRuns();
    const runId = newId();
    const run: Run = {
      state: emptyState(runId),
      packageId,
      connectionId,
      controller: new AbortController(),
      finished: false,
    };
    runs.set(runId, run);
    void execute(run, assessment)
      .catch((): void => {
        run.state.status = 'failed';
        run.state.failure = { step: 'check', code: 'unexpected' };
      })
      .finally(() => {
        run.finished = true;
      });
    return { ok: true, runId };
  };

  return {
    check,
    start,
    progress: (runId: string): ConnectorRunState | undefined => {
      const run = runs.get(runId);
      return run === undefined ? undefined : structuredClone(run.state);
    },
    cancel: (runId: string): boolean => {
      const run = runs.get(runId);
      if (run === undefined || run.finished) return false;
      run.controller.abort();
      return true;
    },
    dispose: (): void => {
      for (const run of runs.values()) run.controller.abort();
      plans.clear();
    },
  };
};

export type ConnectService = ReturnType<typeof createConnectService>;
