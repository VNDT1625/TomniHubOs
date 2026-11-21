/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The real implementation of the connect ports (docs/platform/connectors-design.md section 4.4 and section 10). These
 * are the only places of the flow that run a program, write outside the package or start the app. Rules that hold for
 * every port here:
 *
 * - The program and its arguments are built in this file or derived in Main from the signed package, never taken from
 *   the renderer. A Blender executable must be named `blender` or `blender.exe`; the runner must be `uvx`.
 * - No shell is used. Children get an allowlisted environment (the same one an MCP stdio server gets) and no secret.
 * - Every child has a timeout and is killed when the run is cancelled; output is bounded.
 * - Nothing is written outside a private temporary folder, except by Blender itself into its own add-ons folder and
 *   preferences, and only after the file's SHA-256 matched the signed pin (checked here, in the script, and on the
 *   installed copy).
 *
 * UNVERIFIED on a real Blender and a real `uvx` (none was available): the commands follow the Blender command line
 * and Python API documentation and the upstream installer. Windows is the target; other platforms are best effort.
 */

import { execFile, spawn } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hashDirectoryTree } from '@process/integrations/connections/hosts/exec/sourceTree';
import { BRIDGE_INSTALL_SCRIPT } from '../blender/setup/bridgeInstaller';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stdioServerEnv } from '@process/resources/nativePlatform/mcpDrivers';
import { probeLoopbackListener } from '../loopbackProbe';
import {
  ADDON_MODULE,
  addonsFolder,
  blenderConfigBase,
  formatVersion,
  INSTALL_SCRIPT,
  parseInstallResult,
  safeToSavePreferences,
  versionFolders,
  versionFromPath,
  type BlenderVersion,
} from './blenderEnv';
import { probeAddonIdentity } from './identity';
import type { ConnectPorts, IdentityResult, InstallOutcome, InstallRequest } from './types';
import { sha256Hex } from '../addonIntegrity';

const VERSION_TIMEOUT_MS = 20_000;
const TASKLIST_TIMEOUT_MS = 15_000;
const WARM_TIMEOUT_MS = 240_000;
const INSTALL_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_ADDON_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VERSION_FOLDERS = 12;
const BLENDER_FILE_NAME = /^blender(?:\.exe)?$/iu;
/** Variables a graphical Blender needs beyond the MCP stdio allowlist. */
const BLENDER_EXTRA_ENV: readonly string[] = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  'BLENDER_USER_CONFIG',
  'BLENDER_USER_SCRIPTS',
  'BLENDER_USER_DATAFILES',
  'BLENDER_USER_EXTENSIONS',
];

type ExecResult = Readonly<{ ok: boolean; stdout: string }>;

const execText = (
  file: string,
  args: readonly string[],
  options: Readonly<{
    timeout: number;
    env: NodeJS.ProcessEnv;
    signal: AbortSignal;
    cwd?: string;
    encoding?: BufferEncoding;
  }>
): Promise<ExecResult> =>
  new Promise<ExecResult>((resolve) => {
    if (options.signal.aborted) {
      resolve({ ok: false, stdout: '' });
      return;
    }
    execFile(
      file,
      [...args],
      {
        timeout: options.timeout,
        env: options.env,
        signal: options.signal,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: options.encoding ?? 'utf8',
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      },
      (error, stdout) => resolve({ ok: error === null, stdout: typeof stdout === 'string' ? stdout : '' })
    );
  });

export type NodePortsOptions = Readonly<{
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  tmpdir?: string;
  /** Main-only HMAC identity check for the Tomni bridge, never a plain TCP probe. */
  bridgeIdentity?: (port: number, signal: AbortSignal) => Promise<IdentityResult>;
}>;

export const createNodeConnectPorts = (options: NodePortsOptions = {}): ConnectPorts => {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const base = blenderConfigBase(platform, env, home);

  const blenderEnv = (extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv => {
    const passed: Record<string, string> = {};
    for (const name of BLENDER_EXTRA_ENV) {
      const value = env[name];
      if (value !== undefined) passed[name] = value;
    }
    // The pinned add-on checks GitHub `main` for a newer file on start; the pin must not move under the person.
    return stdioServerEnv({ ...passed, ...extra, BLENDERMCP_NO_UPDATE_CHECK: '1' }, env);
  };
  const isBlenderExecutable = (executable: string): boolean =>
    path.isAbsolute(executable) && BLENDER_FILE_NAME.test(path.basename(executable));
  const listDirectory = (folder: string): Promise<string[]> => readdir(folder).catch((): string[] => []);

  const readCapped = async (file: string): Promise<Buffer | undefined> => {
    try {
      if ((await stat(file)).size > MAX_ADDON_FILE_BYTES) return undefined;
      return await readFile(file);
    } catch {
      return undefined;
    }
  };

  const preferencesSafe = async (version: BlenderVersion): Promise<boolean> => {
    if (base === undefined) return true;
    const own = formatVersion(version);
    const names = versionFolders(await listDirectory(base)).slice(0, MAX_VERSION_FOLDERS);
    const hasUserPrefs = (await readCapped(path.join(base, own, 'config', 'userpref.blend'))) !== undefined;
    return safeToSavePreferences({ hasUserPrefs, otherVersions: names.filter((name) => name !== own) });
  };

  return {
    blenderVersionText: async (executable, signal) => {
      if (!isBlenderExecutable(executable)) return undefined;
      const result = await execText(executable, ['--version'], {
        timeout: VERSION_TIMEOUT_MS,
        env: blenderEnv(),
        signal,
      });
      return result.ok ? result.stdout : undefined;
    },

    isBlenderRunning: async () => {
      const signal = new AbortController().signal;
      if (platform === 'win32') {
        const systemRoot = env['SystemRoot'] ?? env['SYSTEMROOT'];
        if (systemRoot === undefined || !path.win32.isAbsolute(systemRoot)) return false;
        const tasklist = path.win32.join(systemRoot, 'System32', 'tasklist.exe');
        const result = await execText(tasklist, ['/FI', 'IMAGENAME eq blender.exe', '/NH'], {
          timeout: TASKLIST_TIMEOUT_MS,
          env: stdioServerEnv({}, env),
          signal,
          encoding: 'latin1',
        });
        return result.ok && result.stdout.toLowerCase().includes('blender.exe');
      }
      const result = await execText('pgrep', ['-xi', 'blender'], {
        timeout: TASKLIST_TIMEOUT_MS,
        env: stdioServerEnv({}, env),
        signal,
      });
      return result.ok;
    },

    addonInstallState: async (sha256, versionText, module = 'blender_mcp') => {
      if (base === undefined) return { state: 'unknown', folder: '' };
      const wanted = versionText === undefined ? undefined : versionFromPath(`Blender ${versionText}`);
      const folders =
        wanted === undefined
          ? versionFolders(await listDirectory(base))
              .slice(0, MAX_VERSION_FOLDERS)
              .map((name): BlenderVersion => {
                const [major = '0', minor = '0'] = name.split('.');
                return { major: Number(major), minor: Number(minor) };
              })
          : [wanted];
      const shown = addonsFolder(base, wanted ?? folders[0] ?? { major: 0, minor: 0 });
      const display =
        wanted === undefined && folders.length === 0 ? path.join(base, '<version>', 'scripts', 'addons') : shown;
      let state: 'missing' | 'current' | 'different' = 'missing';
      for (const version of folders) {
        // oxlint-disable-next-line no-await-in-loop -- at most twelve fixed version folders
        const entry =
          module === 'tomni_bridge'
            ? path.join(addonsFolder(base, version), 'tomni_bridge', '__init__.py')
            : path.join(addonsFolder(base, version), `${ADDON_MODULE}.py`);
        // oxlint-disable-next-line no-await-in-loop -- at most twelve fixed Blender version folders
        const bytes = await readCapped(entry);
        if (bytes === undefined) continue;
        if (sha256Hex(bytes) === sha256) {
          state = 'current';
          break;
        }
        state = 'different';
      }
      return { state, folder: display };
    },

    installAndEnable: async (request: InstallRequest): Promise<InstallOutcome> => {
      if (!isBlenderExecutable(request.executable) || sha256Hex(request.addon) !== request.sha256) {
        return { ok: false, stage: 'install', installed: false };
      }
      if (!(await preferencesSafe(request.version))) return { ok: false, stage: 'enable', installed: false };
      if (request.addonDirectory !== undefined) {
        if (
          request.module !== 'tomni_bridge' ||
          request.provisionFile === undefined ||
          request.addonDirSha256 === undefined
        )
          return { ok: false, stage: 'install', installed: false };
        const sourceHash = await hashDirectoryTree(request.addonDirectory);
        if (!sourceHash.ok || sourceHash.digest !== request.addonDirSha256)
          return { ok: false, stage: 'install', installed: false };
        let staging: string | undefined;
        try {
          staging = await mkdtemp(path.join(options.tmpdir ?? os.tmpdir(), 'tomni-bridge-'));
          const stagedDir = path.join(staging, 'tomni_bridge');
          await cp(request.addonDirectory, stagedDir, {
            recursive: true,
            force: false,
            errorOnExist: true,
            dereference: false,
          });
          const stagedHash = await hashDirectoryTree(stagedDir);
          if (!stagedHash.ok || stagedHash.digest !== request.addonDirSha256)
            return { ok: false, stage: 'install', installed: false };
          const policy = await readCapped(path.join(stagedDir, 'ops-policy.json'));
          if (policy === undefined) return { ok: false, stage: 'install', installed: false };
          const script = path.join(staging, 'install.py');
          await writeFile(script, BRIDGE_INSTALL_SCRIPT, { flag: 'wx', mode: 0o600 });
          const run = await execText(
            request.executable,
            [
              '--background',
              '--python-exit-code',
              '3',
              '--python',
              script,
              '--',
              stagedDir,
              request.sha256,
              sha256Hex(policy),
              request.provisionFile,
            ],
            { timeout: INSTALL_TIMEOUT_MS, env: blenderEnv(), signal: request.signal, cwd: staging }
          );
          const result = parseInstallResult(run.stdout);
          if (!result?.installed || !result.enabled)
            return {
              ok: false,
              stage: result?.installed ? 'enable' : 'install',
              installed: result?.installed === true,
            };
          if (base === undefined) return { ok: false, stage: 'enable', installed: true };
          const installed = await hashDirectoryTree(path.join(addonsFolder(base, request.version), 'tomni_bridge'));
          if (!installed.ok || installed.digest !== request.addonDirSha256)
            return { ok: false, stage: 'enable', installed: true };
          return { ok: true, alreadyEnabled: result.alreadyEnabled };
        } catch {
          return { ok: false, stage: 'install', installed: false };
        } finally {
          if (staging !== undefined)
            await rm(staging, { recursive: true, force: true }).catch((): undefined => undefined);
        }
      }
      let staging: string | undefined;
      try {
        staging = await mkdtemp(path.join(options.tmpdir ?? os.tmpdir(), 'tomni-connect-'));
        const addonFile = path.join(staging, `${ADDON_MODULE}.py`);
        const scriptFile = path.join(staging, 'install.py');
        await writeFile(addonFile, request.addon, { flag: 'wx', mode: 0o600 });
        await writeFile(scriptFile, INSTALL_SCRIPT, { flag: 'wx', mode: 0o600 });
        const run = await execText(
          request.executable,
          [
            '--background',
            '--python-exit-code',
            '3',
            '--python',
            scriptFile,
            '--',
            addonFile,
            request.sha256,
            request.module,
          ],
          { timeout: INSTALL_TIMEOUT_MS, env: blenderEnv(), signal: request.signal, cwd: staging }
        );
        const result = parseInstallResult(run.stdout);
        if (result === undefined || !result.installed) return { ok: false, stage: 'install', installed: false };
        if (!result.enabled) return { ok: false, stage: 'enable', installed: true };
        return { ok: true, alreadyEnabled: result.alreadyEnabled };
      } catch {
        return { ok: false, stage: 'install', installed: false };
      } finally {
        if (staging !== undefined)
          await rm(staging, { recursive: true, force: true }).catch((): undefined => undefined);
      }
    },

    launchApp: (executable) =>
      new Promise<boolean>((resolve) => {
        if (!isBlenderExecutable(executable)) {
          resolve(false);
          return;
        }
        const child = spawn(executable, [], {
          detached: true,
          stdio: 'ignore',
          env: blenderEnv(),
          cwd: path.dirname(executable),
          windowsHide: false,
        });
        child.once('error', () => resolve(false));
        child.once('spawn', () => {
          child.unref();
          resolve(true);
        });
      }),

    warmRunner: async ({ command, args, fixedEnv, signal }) => {
      // The runner of a connector is `uvx`; the real launch adds nothing to these arguments and `--help` is answered
      // by the server's own command line before any server, network or telemetry code runs.
      if (command === 'node') return args.length === 1 && args[0] === 'source/server/index.mjs';
      if (command !== 'uvx') return false;
      const result = await execText(command, [...args, '--help'], {
        timeout: WARM_TIMEOUT_MS,
        env: stdioServerEnv({ ...fixedEnv }, env),
        signal,
      });
      return result.ok;
    },

    listener: (port) => probeLoopbackListener(port),
    identity: (port, signal) => options.bridgeIdentity?.(port, signal) ?? probeAddonIdentity(port, signal),
    sleep: async (milliseconds, signal) => {
      await delay(milliseconds, undefined, { signal }).catch((): undefined => undefined);
    },
  };
};
