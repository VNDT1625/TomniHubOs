/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Guided first-run setup of a connector (docs/platform/connectors-design.md section 4.4, work item C8).
 *
 * Everything here only reads: it looks for the target app with the installed-app probe, searches PATH for the
 * runner, hashes the add-on file inside the package and connects to the loopback port without sending a byte. It
 * never starts the app, never starts the add-on's server, never installs anything and never writes into the app's own
 * folders. `status` reports where each step stands and `connectInputs` hands the verified facts of one connection to the
 * connect flow (`connect/service.ts`), which acts only after the person confirmed its dialog.
 */

import { readdir } from 'node:fs/promises';

import path from 'node:path';
import type { AdapterConnection, ConnectorAddon, ConnectorMetadata, FixedEnvEntry } from '@/common/packages/adapter';
import { CONNECTOR_SETUP_STEPS, loopbackMcpPort } from '@/common/packages/adapter';
import type {
  ConnectorSetupStatus,
  ConnectorSetupStepStatus,
  ConnectorStepState,
} from '@/common/packages/adapter/connectorSetup';
import type { LoadedPackage } from '@process/integrations/connections/core/registry';
import type { InstalledAppProbe } from '@process/integrations/runtime/installedAppProbe';
import { verifyAddonFile } from './addonIntegrity';
import { probeLoopbackListener, type LoopbackReport } from './loopbackProbe';

export type ConnectorSetupDeps = Readonly<{
  loadPackage: (packageId: string) => Promise<LoadedPackage | undefined>;
  /** Whether the connection with this key is on (`mcp:<id>`). */
  isEnabled: (packageId: string, key: string) => Promise<boolean>;
  probe: InstalledAppProbe;
  /** The executable the person linked for a launcher connection, if any (read only). */
  linkedExecutable: (packageId: string, launcherId: string) => Promise<string | undefined>;
  commandExists: (command: string) => Promise<boolean>;
  readPackageFile: (loaded: LoadedPackage, relativePath: string) => Promise<Buffer>;
  /** Extra places to look for the app, for example `Blender Foundation\Blender 4.2\blender.exe`. Optional. */
  moreCandidates?: (executable: string) => Promise<readonly string[]>;
  loopback?: (port: number) => Promise<LoopbackReport>;
}>;

/** The facts of one connector connection the connect flow needs; all derived in Main from the signed package. */
export type ConnectInputs = Readonly<{
  packageId: string;
  connectionId: string;
  title: string;
  command: string;
  commandFound: boolean;
  args: readonly string[];
  fixedEnv: readonly FixedEnvEntry[];
  port: number;
  addon: ConnectorAddon;
  /** Reads the add-on file through the package reader (rejects traversal and symlinks that leave the package). */
    readAddon: () => Promise<Buffer>;
  /** Package-local folder, only after a full signed-tree hash matched (never renderer-controlled). */
  addonFolder?: string;

  /** File name of the target app (`blender.exe`) from the package's installed-app launcher, if it has one. */
  appExecutable: string | undefined;
  /** The executable the person linked, only when it still verifies. */
  linkedPath: string | undefined;
  /** Installations found by the read-only probe, each verified. */
  candidates: readonly string[];
}>;

type ConnectorShape = {
  id: string;
  title: string;
  command?: string;
  args?: string[];
  url?: string;
  fixedEnv?: FixedEnvEntry[];
  connector?: ConnectorMetadata;
  toolClasses?: Record<string, string>;
};

const MAX_FOLDER_ENTRIES = 32;

/** The first `launcher` connection that targets an installed app: its id and executable file name. */
const installedLauncherOf = (loaded: LoadedPackage): { id: string; executable: string } | undefined => {
  for (const candidate of loaded.adapter.connections) {
    if (candidate.kind === 'launcher' && candidate.target.kind === 'installed') {
      return { id: candidate.id, executable: candidate.target.executable };
    }
  }
  return undefined;
};

/** Looks in `<ProgramFiles>\<vendor>\<product> *\<executable>` without running anything. Windows only. */
export const createVersionedFolderCandidates =
  (
    env: Readonly<Record<string, string | undefined>>,
    platform: NodeJS.Platform,
    vendorFolder: string,
    list: (folder: string) => Promise<readonly string[]> = (folder) => readdir(folder).catch((): string[] => [])
  ) =>
  async (executable: string): Promise<readonly string[]> => {
    if (platform !== 'win32') return [];
    const roots = [env['ProgramFiles'], env['ProgramW6432'], env['ProgramFiles(x86)']].filter(
      (root): root is string => root !== undefined && path.win32.isAbsolute(root)
    );
    const found: string[] = [];
    for (const root of new Set(roots)) {
      const vendor = path.win32.join(root, vendorFolder);
      // oxlint-disable-next-line no-await-in-loop -- at most three fixed folders
      const names = (await list(vendor)).slice(0, MAX_FOLDER_ENTRIES);
      for (const name of names) found.push(path.win32.join(vendor, name, executable));
    }
    return found;
  };

const stateOf = (value: boolean): ConnectorStepState => (value ? 'done' : 'todo');

export const createConnectorSetup = (deps: ConnectorSetupDeps) => {
  const loopback = deps.loopback ?? ((port: number) => probeLoopbackListener(port));
  const connectionOf = (loaded: LoadedPackage, connectionId: string): ConnectorShape | undefined => {
    const found: AdapterConnection | undefined = loaded.adapter.connections.find(
      (candidate) => candidate.kind === 'mcp' && candidate.id === connectionId
    );
    return found === undefined ? undefined : (found as unknown as ConnectorShape);
  };

  const discoverApp = async (
    packageId: string,
    loaded: LoadedPackage
  ): Promise<{ executable: string | undefined; linkedPath: string | undefined; candidates: string[] }> => {
    const launcher = installedLauncherOf(loaded);
    if (launcher === undefined) return { executable: undefined, linkedPath: undefined, candidates: [] };
    const { executable } = launcher;
    const linked = await deps.linkedExecutable(packageId, launcher.id);
    const linkedPath = linked !== undefined && (await deps.probe.verify(executable, linked)) ? linked : undefined;
    const more = (await deps.moreCandidates?.(executable)) ?? [];
    const verified = await Promise.all(
      more.map(async (candidate) => ((await deps.probe.verify(executable, candidate)) ? candidate : ''))
    );
    const candidates = [...new Set([...(await deps.probe.find(executable)), ...verified.filter(Boolean)])].slice(0, 12);
    return { executable, linkedPath, candidates };
  };

  return {
    /** Verified facts of one connector connection for the connect flow. Reads only. */
    connectInputs: async (
      packageId: string,
      connectionId: string
    ): Promise<ConnectInputs | 'not-found' | 'not-connector'> => {
      const loaded = await deps.loadPackage(packageId);
      if (loaded === undefined) return 'not-found';
      const connection = connectionOf(loaded, connectionId);
      if (connection === undefined) return 'not-found';
      const addon = connection.connector?.addon;
      const port = connection.connector?.localPorts?.[0];
      const command = connection.command;
      if (addon === undefined || port === undefined || command === undefined) return 'not-connector';
      const app = await discoverApp(packageId, loaded);
      return {
        packageId,
        connectionId,
        title: connection.title,
        command,
                commandFound: command === 'node' ? true : await deps.commandExists(command),
        args: connection.args ?? [],
        fixedEnv: connection.fixedEnv ?? [],
        port,
        addon,
                readAddon: () => deps.readPackageFile(loaded, addon.file),
        ...(addon.dir === undefined || addon.dirSha256 === undefined
          ? {}
          : { addonFolder: path.resolve(loaded.packageDirectory, addon.dir) }),
        appExecutable: app.executable,
        linkedPath: app.linkedPath,
        candidates: app.candidates,
      };
    },

    /** The add-on file of a connector as an absolute path, for the "show in folder" control. Main-derived. */
    addonPath: async (packageId: string, connectionId: string): Promise<string | undefined> => {
      const loaded = await deps.loadPackage(packageId);
      const addon = loaded === undefined ? undefined : connectionOf(loaded, connectionId)?.connector?.addon;
      if (loaded === undefined || addon === undefined) return undefined;
      const resolved = path.resolve(loaded.packageDirectory, addon.file);
      const relative = path.relative(loaded.packageDirectory, resolved);
      return relative.startsWith('..') || path.isAbsolute(relative) ? undefined : resolved;
    },

    status: async (
      packageId: string,
      connectionId: string,
      options: Readonly<{ probe: boolean }>
    ): Promise<ConnectorSetupStatus | 'not-found' | 'not-connector'> => {
      const loaded = await deps.loadPackage(packageId);
      if (loaded === undefined) return 'not-found';
      const connection = connectionOf(loaded, connectionId);
      if (connection === undefined) return 'not-found';
      const metadata = connection.connector;
      if (metadata === undefined) return 'not-connector';

      const app = await discoverApp(packageId, loaded);
      const appCandidates = app.candidates;
      const appLinked = app.linkedPath !== undefined;
      const command = connection.command ?? '';
            // Signed Node connectors use the runtime bundled with Tomni.
      const runnerFound = command === 'node' || (command !== '' && (await deps.commandExists(command)));
      const addonCheck =
        metadata.addon === undefined
          ? undefined
          : await verifyAddonFile((file) => deps.readPackageFile(loaded, file), metadata.addon);
      const port =
        metadata.localPorts?.[0] ?? (connection.url === undefined ? undefined : loopbackMcpPort(connection.url));
      const report = options.probe && port !== undefined ? await loopback(port) : undefined;
      const enabled = await deps.isEnabled(packageId, `mcp:${connectionId}`);

      const byStep = new Map<string, Omit<ConnectorSetupStepStatus, 'id'>>([
        [
          'detect-app',
          {
            state: stateOf(appLinked),
            ...(appLinked ? {} : { code: appCandidates.length > 0 ? 'app-found-link-needed' : 'app-not-found' }),
          },
        ],
        ['check-runner', { state: stateOf(runnerFound), ...(runnerFound ? {} : { code: 'runner-missing' }) }],
        [
          'install-addon',
          addonCheck === undefined
            ? { state: 'unknown' }
            : addonCheck.ok === false
              ? { state: 'blocked', code: `addon-${addonCheck.code}` }
              : { state: 'unknown', code: 'addon-verified-install-needed' },
        ],
        [
          'start-server',
          report === undefined
            ? { state: 'unknown' }
            : { state: stateOf(report.reachable), ...(report.reachable ? {} : { code: 'port-closed' }) },
        ],
        [
          'verify',
          report?.reachable === true && enabled
            ? { state: 'unknown', code: 'identity-unchecked' }
            : { state: 'todo', code: enabled ? 'port-closed' : 'connection-off' },
        ],
        ['keys', { state: 'unknown', code: 'optional' }],
      ]);
      const wanted = new Set<string>(metadata.setupSteps ?? CONNECTOR_SETUP_STEPS);
      const steps: ConnectorSetupStepStatus[] = CONNECTOR_SETUP_STEPS.filter((id) => wanted.has(id)).map((id) => ({
        id,
        ...(byStep.get(id) ?? { state: 'unknown' as const }),
      }));

      return {
        packageId,
        connectionId,
        title: connection.title,
        command: [command, ...(connection.args ?? [])].join(' ').trim(),
        fixedEnv: (connection.fixedEnv ?? []).map(({ name, value }) => ({ name, value })),
        ...(port === undefined ? {} : { localPort: port }),
        steps,
        appCandidates,
        appLinked,
        runnerFound,
        ...(metadata.addon === undefined || addonCheck === undefined
          ? {}
          : {
              addon: {
                path: metadata.addon.file,
                version: metadata.addon.version,
                sha256: metadata.addon.sha256,
                check: addonCheck.ok === false ? addonCheck.code : ('ok' as const),
              },
            }),
        ...(report === undefined
          ? {}
          : { loopback: { reachable: report.reachable, exposedOnNetwork: report.exposedOn.length > 0 } }),
        hasCodeExecution: Object.values(connection.toolClasses ?? {}).includes('code-execution'),
        enabled,
      };
    },
  };
};
