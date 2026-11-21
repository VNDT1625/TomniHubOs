/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Folder name shown for a workspace path. Only the last path segment is shown, so a full path or a
 * conversation id never appears as the workspace label.
 */
export const workspaceFolderName = (folder: string): string => {
  const trimmed = folder.trim().replace(/[\\/]+$/, '');
  return trimmed.split(/[\\/]/).pop() || trimmed || folder;
};
