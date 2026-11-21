/**
 * Launcher host (T5.6). An installed app is never selected or launched by a repository:
 * the person must bind a real executable via the native dialog first.
 * Turning on a launcher is an approval of its identity; it never starts a process.
 */
import path from 'node:path';

import { ADAPTER_PROCESS_PROGRAMS } from '@/common/packages/adapter';
import {
  composeDownArgs,
  composeProjectName,
  composeUpArgs,
  COMPOSE_DOWN_TIMEOUT_MS,
  COMPOSE_UP_TIMEOUT_MS,
} from '@process/integrations/runtime/launcherRun/composeEndpoint';
import { MAX_COMPOSE_BYTES, scanComposeFile } from '@process/integrations/runtime/launcherRun/composeScan';
import { resolveCwdInsidePackage } from '@process/integrations/runtime/repoProcessCwd';
import { createNativeInstalledAppProbe, type InstalledAppProbe } from '@process/integrations/runtime/installedAppProbe';
import { createLauncherBindings, type LauncherBindings } from '@process/integrations/runtime/launcherBindings';
import { getRuntimeProbe } from '../../core/runtimeProbe';
import type { PackageServiceProcessControl } from './serviceHost';
import {
  defineConnectionHost,
  type AnyConnectionHost,
  type ConnectionOf,
  type HostContext,
  type HostCheck,
  type ApprovalSubject,
} from '../../core/types';

type Launcher = ConnectionOf<'launcher'>;
const releaseLink = (target: Launcher['target']): string | undefined =>
  target.kind === 'installed' && target.release
    ? `https://github.com/${target.release.owner}/${target.release.repo}/releases/latest`
    : target.kind === 'installed'
      ? target.downloadUrl
      : undefined;
export type LauncherHostDeps = Readonly<{
  probe?: InstalledAppProbe;
  bindings?: LauncherBindings;
  programProbe?: (program: string) => Promise<HostCheck>;
  /** Stops what a `source` or `compose` launcher started; bound later because it needs the registry. */
  control?: PackageServiceProcessControl;
}>;

/** The folder a `source` launcher runs in, and the programs Electron runs by itself. */
const SOURCE_FOLDER = 'source';
const BUNDLED_PROGRAMS: ReadonlySet<string> = new Set(['node']);
const MAX_ENTRY_FILES = 50;

const commandLine = (argv: readonly string[]): string => argv.join(' ');
const minutes = (ms: number): string => String(Math.round(ms / 60_000));

const composeText = async (context: HostContext, file: string): Promise<string> =>
  (await context.readPackageFile(file)).subarray(0, MAX_COMPOSE_BYTES).toString('utf8');

/** Package-relative files the launcher runs; hashed into the approval. */
const entryFiles = async (context: HostContext, target: Launcher['target']): Promise<string[]> => {
  if (target.kind === 'compose') {
    const folder = path.posix.dirname(target.file);
    const sibling = folder === '.' ? '.env' : `${folder}/.env`;
    const files = [target.file];
    try {
      await context.readPackageFile(sibling);
      files.push(sibling);
    } catch {
      // No .env beside the compose file.
    }
    return files;
  }
  if (target.kind !== 'source') return [];
  const files = new Set<string>();
  for (const token of ['package.json', ...(target.args ?? [])].filter((entry) => !entry.startsWith('-'))) {
    const candidate = `${SOURCE_FOLDER}/${token.replace(/^\.\//u, '')}`;
    if (files.size >= MAX_ENTRY_FILES) break;
    try {
      // oxlint-disable-next-line no-await-in-loop -- a few tokens, checked one after another
      await context.readPackageFile(candidate);
      files.add(candidate);
    } catch {
      // Not a file of the package: an argument such as "run" or "start".
    }
  }
  return [...files].toSorted();
};
const defaultBindings = async (probe: InstalledAppProbe): Promise<LauncherBindings> => {
  const { app } = await import('electron');
  return createLauncherBindings(path.join(app.getPath('userData'), 'launcher-bindings.json'), probe);
};
export const createLauncherHost = (deps: LauncherHostDeps = {}): AnyConnectionHost => {
  const probe = deps.probe ?? createNativeInstalledAppProbe();
  let bindingsPromise: Promise<LauncherBindings> | undefined;
  const bindings = (): Promise<LauncherBindings> =>
    (bindingsPromise ??= deps.bindings ? Promise.resolve(deps.bindings) : defaultBindings(probe));
  const programProbe = deps.programProbe ?? ((name: string) => getRuntimeProbe().programProbe(name));
  const check = async (context: HostContext, connection: Launcher): Promise<HostCheck> => {
    const target = connection.target;
    if (target.kind === 'installed') {
      const linked = await (await bindings()).get(context.packageId, connection.id);
      if (linked && (await probe.verify(target.executable, linked))) return { ok: true };
      // Discovery never silently grants trust or picks the first match. Main's picker is mandatory.
      const candidates = await probe.find(target.executable);
      return {
        ok: false,
        needsInput: true,
        reason: candidates.length
          ? `Found ${candidates.length} possible installation(s) of ${target.executable}. Choose its executable to link this app.`
          : `Could not find ${target.executable}. Choose its executable or download it from the publisher.`,
      };
    }
    if (target.kind === 'compose') {
      let text: string;
      try {
        text = await composeText(context, target.file);
      } catch {
        return { ok: false, reason: 'The package does not contain the declared compose file.' };
      }
      const refused = scanComposeFile(text).problems[0];
      if (refused !== undefined) return { ok: false, reason: `Tomny will not start this compose file: ${refused}` };
      const docker = await programProbe('docker');
      return docker.ok === false
        ? { ok: false, reason: `Docker is needed to run this application and is not available. ${docker.reason}` }
        : { ok: true };
    }
    if (!ADAPTER_PROCESS_PROGRAMS.has(target.command)) {
      return { ok: false, reason: `"${target.command}" is not a program Tomny starts for a package.` };
    }
    try {
      await resolveCwdInsidePackage(context.packageDirectory, SOURCE_FOLDER, connection.id);
    } catch {
      return { ok: false, reason: 'The package has no source folder to run.' };
    }
    return BUNDLED_PROGRAMS.has(target.command) ? { ok: true } : programProbe(target.command);
  };
  const describe = async (context: HostContext, connection: Launcher): Promise<ApprovalSubject> => {
    const target = connection.target;
    if (target.kind === 'installed') {
      const linked = await (await bindings()).get(context.packageId, connection.id);
      return {
        kind: 'launcher',
        title: connection.title,
        lines: [
          { label: 'Type', value: 'Desktop application installed on this computer' },
          { label: 'Executable filename', value: target.executable },
          { label: 'Linked executable (chosen by user)', value: linked ?? 'not linked' },
          { label: 'Download page', value: releaseLink(target) ?? 'not declared' },
          { label: 'When enabled', value: 'The app becomes available to launch; enabling does not start it.' },
        ],
        files: [],
      };
    }
    const STARTS = 'only when you press Start, never when the Hub starts; stops when you press Stop, turn it off, remove the package or quit';
    if (target.kind === 'compose') {
      const text = await composeText(context, target.file).catch(() => '');
      const scan = scanComposeFile(text);
      const composeFile = path.join(context.packageDirectory, target.file);
      const project = composeProjectName(context.packageId, connection.id);
      return {
        kind: 'launcher',
        title: connection.title,
        lines: [
          { label: 'Type', value: 'Docker Compose application (needs Docker)' },
          { label: 'Starts', value: STARTS },
          { label: 'Start command', value: `docker ${commandLine(composeUpArgs(project, composeFile))}` },
          { label: 'Stop command', value: `docker ${commandLine(composeDownArgs(project, composeFile))}` },
          { label: 'Images the file names', value: scan.images.join(', ') || 'none (it builds from the package)' },
          { label: 'Ports (loopback only)', value: scan.ports.join(', ') || 'none' },
          {
            label: 'Runs as',
            value:
              'containers under Docker with the rights Docker has; they can use your network, and the folders the file mounts inside the package',
          },
          { label: 'Variables', value: 'none: only system variables such as PATH; no package secret reaches it' },
          {
            label: 'Limits',
            value: `Start is cancelled after ${minutes(COMPOSE_UP_TIMEOUT_MS)} minutes, Stop after ${minutes(COMPOSE_DOWN_TIMEOUT_MS)}; one of the 6 services allowed at a time; the last 1000 output lines are kept with secrets masked`,
          },
          { label: 'Outgoing network of the containers', value: 'not restricted in this version' },
        ],
        files: await entryFiles(context, target),
      };
    }
    return {
      kind: 'launcher',
      title: connection.title,
      lines: [
        { label: 'Type', value: 'Application run from the package source, without a window' },
        { label: 'Starts', value: STARTS },
        { label: 'Working folder', value: path.join(context.packageDirectory, SOURCE_FOLDER) },
        { label: 'Command', value: commandLine([target.command, ...(target.args ?? [])]) },
        { label: 'Runs as', value: 'a program with your user rights; it can use your files and network' },
        { label: 'Variables', value: 'none: only system variables such as PATH; no package secret reaches it' },
        {
          label: 'Limits',
          value: 'restarted at most 3 times in 5 minutes, then left stopped; Stop ends the whole process tree after 5 seconds',
        },
        { label: 'Outgoing network of the program', value: 'not restricted in this version' },
      ],
      files: await entryFiles(context, target),
    };
  };
  return defineConnectionHost({
    kind: 'launcher',
    check,
    describe,
    enable: async (context, connection) => {
      const available = await check(context, connection);
      if (available.ok === false) throw new Error(available.reason);
      // A launcher is data until an explicit app-open request reaches Main, not an auto-start service.
      return { installed: [`launcher:${context.packageId}:${connection.id}`] };
    },
    // Turning it off stops a source or compose application the person started; an installed app is never ours to stop.
    disable: async (context, connection) => {
      if (connection.target.kind === 'installed') return;
      await deps.control?.stop({ packageId: context.packageId, connectionId: connection.id, kind: 'launcher' });
    },
    // The user-picked executable survives turning a launcher off. Reconciliation must not erase it merely
    // because the connection is disabled. Uninstall cleanup is handled by the package lifecycle.
    reconcile: async ({ keep }) => {
      await deps.control?.reconcile(keep);
    },
  });
};
