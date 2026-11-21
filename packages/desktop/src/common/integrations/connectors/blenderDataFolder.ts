/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The person's control over the folder the Blender agent may read and write (docs/platform/blender-full-control-design.md
 * section 3.9, task T21). The renderer sends one path chosen in the system folder dialog, or `null` to go back to the
 * default; Main validates it again, creates the sub-folders, stores it and answers with the folder now in force.
 * Nothing here lets the renderer name a file, a command or a second folder.
 */

/** Config key (see `IConfigStorageRefer`). Main re-validates the value on every read, so a hand-edited value is harmless. */
export const BLENDER_DATA_FOLDER_CONFIG_KEY = 'connectors.blender.dataFolder';

export const BLENDER_DATA_FOLDER_CHANNELS = {
  get: 'core.connectors.blender.data-folder.get',
  set: 'core.connectors.blender.data-folder.set',
} as const;

/** Longest path string the setter accepts from the renderer. */
export const MAX_DATA_FOLDER_REQUEST_CHARS = 4096;

/** Stable error codes; the renderer branches on these, never on message text. */
export type BlenderDataFolderErrorCode =
  | 'DENIED'
  | 'INVALID_REQUEST'
  | 'INVALID_PATH'
  | 'NOT_ABSOLUTE'
  | 'NETWORK_PATH'
  | 'DRIVE_ROOT'
  | 'TOO_LONG'
  | 'PROTECTED_LOCATION'
  | 'NOT_FOUND'
  | 'NOT_A_DIRECTORY'
  | 'NOT_WRITABLE'
  | 'UNRESOLVABLE'
  | 'LAYOUT_FAILED'
  | 'FAILED';

export type BlenderDataFolderResult<T> = { ok: true; data: T } | { ok: false; error: BlenderDataFolderErrorCode };

/** Narrows a failure; the repository's compiler settings do not narrow on `ok` in the negative branch. */
export const isBlenderDataFolderFailure = <T>(
  result: BlenderDataFolderResult<T>
): result is { ok: false; error: BlenderDataFolderErrorCode } => result.ok === false;

/** Sub-folders created inside the data folder. */
export const BLENDER_DATA_SUBFOLDERS = ['exports', 'references', 'checkpoints', 'renders'] as const;
export type BlenderDataSubfolder = (typeof BLENDER_DATA_SUBFOLDERS)[number];

/**
 * - `default`: `Documents/Tomni/Blender` of the operating system's Documents folder.
 * - `custom`: the folder the person chose in Settings.
 * - `fallback`: `<userData>/connectors/blender/data`, used only when the default cannot be created.
 */
export type BlenderDataFolderSource = 'default' | 'custom' | 'fallback';

/**
 * - `configuredInvalid`: the saved choice no longer passes validation (deleted, moved, now a protected place), so the
 *   default is in force until the person chooses again.
 * - `defaultUnavailable`: the default folder could not be created, so the fallback is in force.
 */
export type BlenderDataFolderNotice = 'configuredInvalid' | 'defaultUnavailable';

export type BlenderDataFolderStatus = {
  /** The folder in force, resolved (links and short names expanded). */
  path: string;
  source: BlenderDataFolderSource;
  /** What the person saved, when they saved one. */
  configuredPath?: string;
  notice?: BlenderDataFolderNotice;
};

/** Answer to a change. Files in the previous folder are never moved or deleted; `previousPath` lets the UI say so. */
export type BlenderDataFolderChange = {
  status: BlenderDataFolderStatus;
  previousPath?: string;
};

export type BlenderDataFolderNativeAPI = {
  get: () => Promise<BlenderDataFolderResult<BlenderDataFolderStatus>>;
  /** `path: null` clears the choice and returns to the default folder. */
  set: (request: { path: string | null }) => Promise<BlenderDataFolderResult<BlenderDataFolderChange>>;
};
