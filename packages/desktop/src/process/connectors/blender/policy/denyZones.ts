/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Folders the Blender bridge may never read or write, whatever the person's roots say (design 3.9 "Vùng cấm cứng"):
 * the operating system, Tomni's own data, Blender's configuration and add-ons, credential stores and browser profiles.
 * A path inside one is refused even when it also lies inside an allowed root, with one exception the gate applies:
 * a root that was itself placed inside a zone by Tomni (the fallback data folder under `<userData>`).
 *
 * This list is a floor, not a promise that everything private is covered; the rest is the allowed-roots rule.
 */

import path from 'node:path';
import { blenderConfigBase } from '../../connect/blenderEnv';
import type { PathResolver } from './pathResolver';
import { parsePathSyntax, type PathPlatform } from './pathSyntax';

export type DenyZoneInput = Readonly<{
  /** Operating system, to tell macOS from Linux for the Blender configuration folder. */
  os: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  /** The person's home folder. */
  homeDir: string;
  /** Electron `userData` of Tomni. */
  userData: string;
  /** Extra folders the caller knows about, for example the Blender install folder it detected. */
  extra?: readonly string[];
}>;

const HOME_SECRET_FOLDERS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.config/gcloud',
  '.config/gh',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.git-credentials',
  '.mozilla',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  'Library/Keychains',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/Firefox',
  'Library/Application Support/BraveSoftware',
] as const;

const WINDOWS_LOCAL_APP_SECRETS = [
  'Google/Chrome/User Data',
  'Microsoft/Edge/User Data',
  'BraveSoftware',
  'Vivaldi',
  'Opera Software',
  'Microsoft/Credentials',
  'Microsoft/Vault',
] as const;
const WINDOWS_ROAMING_APP_SECRETS = [
  'Mozilla/Firefox',
  'Opera Software',
  'Microsoft/Credentials',
  'Microsoft/Protect',
  'Microsoft/SystemCertificates',
] as const;

const POSIX_SYSTEM_FOLDERS = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/usr',
  '/root',
  '/System',
  '/Library',
  '/private/etc',
] as const;

/**
 * The deny zones as normalised spellings of the platform. The caller resolves them (links, short names) before
 * handing them to the gate; an unresolvable zone is kept as written, which only makes the gate stricter.
 */
export const buildDenyZones = (input: DenyZoneInput): string[] => {
  const { os, env, homeDir, userData } = input;
  const platform: PathPlatform = os === 'win32' ? 'win32' : 'posix';
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const zones: string[] = [userData, ...(input.extra ?? [])];
  const configBase = blenderConfigBase(os, env, homeDir);
  if (configBase !== undefined) {
    // The folder that holds every Blender version, so preferences, add-ons and startup scripts are all inside.
    zones.push(platform === 'win32' ? join(configBase, '..') : configBase);
  }
  if (platform === 'win32') {
    const systemDrive = env['SystemDrive'] ?? 'C:';
    zones.push(
      env['SystemRoot'] ?? env['windir'] ?? `${systemDrive}\\Windows`,
      env['ProgramFiles'] ?? `${systemDrive}\\Program Files`,
      env['ProgramFiles(x86)'] ?? `${systemDrive}\\Program Files (x86)`,
      env['ProgramW6432'] ?? `${systemDrive}\\Program Files`,
      env['ProgramData'] ?? `${systemDrive}\\ProgramData`,
      `${systemDrive}\\System Volume Information`,
      `${systemDrive}\\$Recycle.Bin`
    );
    const local = env['LOCALAPPDATA'] ?? join(homeDir, 'AppData', 'Local');
    const roaming = env['APPDATA'] ?? join(homeDir, 'AppData', 'Roaming');
    for (const name of WINDOWS_LOCAL_APP_SECRETS) zones.push(join(local, name));
    for (const name of WINDOWS_ROAMING_APP_SECRETS) zones.push(join(roaming, name));
  } else {
    zones.push(...POSIX_SYSTEM_FOLDERS);
  }
  for (const name of HOME_SECRET_FOLDERS) zones.push(join(homeDir, name));
  const normalized: string[] = [];
  for (const zone of zones) {
    const parsed = parsePathSyntax(zone, platform);
    if (parsed.ok && !normalized.includes(parsed.path)) normalized.push(parsed.path);
  }
  return normalized;
};

/**
 * Adds the resolved spelling of every zone (links, short names) next to the written one, so a zone is still caught when
 * the path arrives through its real location. A zone that cannot be resolved stays as written.
 */
export const resolveDenyZones = async (zones: readonly string[], resolver: PathResolver): Promise<string[]> => {
  const out: string[] = [];
  const add = (zone: string): void => {
    if (!out.includes(zone)) out.push(zone);
  };
  for (const zone of zones) {
    add(zone);
    try {
      const resolved = await resolver(zone);
      if (resolved !== undefined) add(resolved.canonical);
    } catch {
      // Keep the written spelling only.
    }
  }
  return out;
};
