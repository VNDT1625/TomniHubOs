/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure helpers of the Blender connect flow (docs/platform/connectors-design.md section 4.4): what the pinned add-on
 * is called, which Blender versions it supports, where Blender keeps its settings, and the small Python script that
 * installs and enables the add-on from inside Blender. Nothing here runs a program or touches a file.
 *
 * UNVERIFIED on a real Blender: `INSTALL_SCRIPT` and the folder rules follow the Blender Python API documentation and
 * the upstream installer, but no Blender exists on the machine where this was written.
 */

import path from 'node:path';

/** Python module name of the add-on file `blender_mcp.py`. */
export const ADDON_MODULE = 'blender_mcp';
/** `bl_info["name"]` of the pinned add-on, returned by its `get_addon_info` command. */
export const ADDON_NAME = 'MCP for Blender';
/**
 * `ADDON_PROTOCOL_VERSION` inside the pinned `addon.py` (commit 7a0373ec, matching server `mcp-for-blender` 2.1.9
 * `EXPECTED_ADDON_PROTOCOL_VERSION`). A test reads the vendored file and fails if this number drifts from it.
 */
export const ADDON_PROTOCOL_VERSION = 13;
/**
 * Oldest Blender that can load the pinned add-on. Its `bl_info` says 3.0, but the file uses `match` statements, which
 * need Python 3.10, shipped from Blender 3.1.
 */
export const MIN_BLENDER_VERSION: Readonly<{ major: number; minor: number }> = { major: 3, minor: 1 };
/** Prefix of the one result line the install script prints. */
export const RESULT_PREFIX = 'TOMNI_CONNECT_RESULT ';

export type BlenderVersion = Readonly<{ major: number; minor: number }>;

const VERSION_TEXT = /Blender\s+(\d{1,2})\.(\d{1,2})(?:\.\d{1,2})?/u;
const VERSION_IN_PATH = /Blender[ _-]?(\d{1,2})\.(\d{1,2})/iu;

/** Reads `Blender 4.2.3 LTS` from the output of `blender --version`. */
export const parseBlenderVersion = (text: string): BlenderVersion | undefined => {
  const match = VERSION_TEXT.exec(text);
  return match === null ? undefined : { major: Number(match[1]), minor: Number(match[2]) };
};

/** Reads `4.2` from a path such as `...\Blender Foundation\Blender 4.2\blender.exe`; never runs anything. */
export const versionFromPath = (value: string): BlenderVersion | undefined => {
  const match = VERSION_IN_PATH.exec(value);
  return match === null ? undefined : { major: Number(match[1]), minor: Number(match[2]) };
};

export const formatVersion = (version: BlenderVersion): string => `${version.major}.${version.minor}`;

export const compareVersions = (left: BlenderVersion, right: BlenderVersion): number =>
  left.major === right.major ? left.minor - right.minor : left.major - right.major;

export const isSupportedBlender = (version: BlenderVersion): boolean =>
  compareVersions(version, MIN_BLENDER_VERSION) >= 0;

/** The newest installation by the version in its path; ties and unknown versions keep the earlier entry. */
export const pickNewest = (candidates: readonly string[]): string | undefined => {
  let best: string | undefined;
  let bestVersion: BlenderVersion | undefined;
  for (const candidate of candidates) {
    const version = versionFromPath(candidate);
    if (best === undefined) {
      best = candidate;
      bestVersion = version;
    } else if (version !== undefined && (bestVersion === undefined || compareVersions(version, bestVersion) > 0)) {
      best = candidate;
      bestVersion = version;
    }
  }
  return best;
};

/** Folder under which Blender keeps one directory per version (`4.2`, `5.0`), or `undefined` when it cannot be told. */
export const blenderConfigBase = (
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string
): string | undefined => {
  if (platform === 'win32') {
    const appData = env['APPDATA'];
    return appData !== undefined && path.win32.isAbsolute(appData)
      ? path.win32.join(appData, 'Blender Foundation', 'Blender')
      : undefined;
  }
  if (!path.posix.isAbsolute(home)) return undefined;
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'Blender');
  const configHome = env['XDG_CONFIG_HOME'];
  const root =
    configHome !== undefined && path.posix.isAbsolute(configHome) ? configHome : path.posix.join(home, '.config');
  return path.posix.join(root, 'blender');
};

/** Where the legacy add-on file of one Blender version lives. */
export const addonsFolder = (base: string, version: BlenderVersion): string => {
  const joiner = base.includes('\\') ? path.win32 : path.posix;
  return joiner.join(base, formatVersion(version), 'scripts', 'addons');
};

/**
 * False when saving preferences from a background run would cost the person Blender's one-time "import settings from
 * the previous version" offer: this version has no saved preferences yet but another version does.
 */
export const safeToSavePreferences = (
  entries: Readonly<{ hasUserPrefs: boolean; otherVersions: readonly string[] }>
): boolean => entries.hasUserPrefs || entries.otherVersions.length === 0;

/** Version folder names (`4.2`) among directory entries. */
export const versionFolders = (names: readonly string[]): string[] =>
  names.filter((name) => /^\d{1,2}\.\d{1,2}$/u.test(name));

export type InstallScriptResult = Readonly<{
  installed: boolean;
  enabled: boolean;
  alreadyEnabled: boolean;
  error?: string;
}>;

/** Reads the single result line the install script prints; `undefined` when Blender never reported one. */
export const parseInstallResult = (stdout: string): InstallScriptResult | undefined => {
  for (const line of stdout.split(/\r?\n/u)) {
    if (!line.startsWith(RESULT_PREFIX)) continue;
    try {
      const raw: unknown = JSON.parse(line.slice(RESULT_PREFIX.length));
      if (typeof raw !== 'object' || raw === null) return undefined;
      const record = raw as Record<string, unknown>;
      return {
        installed: record['installed'] === true,
        enabled: record['enabled'] === true,
        alreadyEnabled: record['already'] === true,
        ...(typeof record['error'] === 'string' ? { error: record['error'].slice(0, 200) } : {}),
      };
    } catch {
      return undefined;
    }
  }
  return undefined;
};

/**
 * Runs inside `blender --background --python <file> -- <staged add-on> <sha256> <module>`. It never opens a socket and
 * never uses the network. Steps: re-check the staged file against the pinned hash, copy it into the add-ons folder
 * Blender itself names (`bpy.utils.user_resource('SCRIPTS', path='addons')`, keeping a `.bak` of a different old file),
 * check the installed copy against the hash again, enable the add-on and save the user preferences so it stays on.
 * The add-on then starts its own local server (it does so by itself when Blender opens with it enabled).
 */
export const INSTALL_SCRIPT = `import hashlib
import json
import os
import shutil
import sys

result = {"installed": False, "enabled": False, "already": False}
try:
    import bpy
    import addon_utils

    arguments = sys.argv[sys.argv.index("--") + 1:]
    source, expected, module = arguments[0], arguments[1], arguments[2]

    def digest(file_path):
        with open(file_path, "rb") as handle:
            return hashlib.sha256(handle.read()).hexdigest()

    if digest(source) != expected:
        raise RuntimeError("staged add-on does not match the pinned hash")
    folder = bpy.utils.user_resource("SCRIPTS", path="addons", create=True)
    target = os.path.join(folder, module + ".py")
    if not (os.path.isfile(target) and digest(target) == expected):
        if os.path.isfile(target):
            shutil.copy2(target, target + ".bak")
        shutil.copyfile(source, target)
    if digest(target) != expected:
        raise RuntimeError("installed add-on does not match the pinned hash")
    result["installed"] = True
    addon_utils.modules(refresh=True)
    if module in bpy.context.preferences.addons:
        result["already"] = True
        result["enabled"] = True
    else:
        loaded = addon_utils.enable(module, default_set=True, persistent=True)
        result["enabled"] = loaded is not None
        if result["enabled"]:
            bpy.ops.wm.save_userpref()
        else:
            result["error"] = "Blender could not load the add-on"
except Exception as error:
    result["error"] = str(error)[:200]
print("${RESULT_PREFIX.trim()} " + json.dumps(result))
`;
