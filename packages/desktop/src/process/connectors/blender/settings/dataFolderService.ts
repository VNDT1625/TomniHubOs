/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Owns the Blender data folder setting (design 3.9, task T21): reads the saved choice, resolves the folder in force,
 * validates and stores a new choice, and tells listeners when the folder changed so the roots held by the bridge can be
 * replaced (`roots.set`, over the admin channel that task T9 adds). Calls run one at a time. Changing the folder never
 * moves or deletes anything in the old one.
 */

import {
  type BlenderDataFolderChange,
  type BlenderDataFolderResult,
  type BlenderDataFolderStatus,
} from '@/common/integrations/connectors/blenderDataFolder';
import {
  resolveDataFolder,
  validateDataFolderChoice,
  type DataFolderResolution,
  type DataRootPorts,
} from '../policy/dataRoots';

export type DataFolderStore = {
  /** The saved value, whatever it is; the service never trusts its type or content. */
  read: () => Promise<unknown>;
  /** `undefined` clears the choice. */
  write: (value: string | undefined) => Promise<void>;
};

export type BlenderDataFolderService = {
  status: () => Promise<BlenderDataFolderResult<BlenderDataFolderStatus>>;
  /** The folder in force with its sub-folders, or undefined when nothing could be created. */
  resolution: () => Promise<DataFolderResolution | undefined>;
  set: (path: string | null) => Promise<BlenderDataFolderResult<BlenderDataFolderChange>>;
  /** Called after a change that moved the folder in force. Returns an unsubscribe function. */
  subscribe: (listener: (resolution: DataFolderResolution) => void) => () => void;
};

export const createBlenderDataFolderService = (options: {
  /** Builds the ports once (the deny zones need an asynchronous resolve); the service awaits it on every call. */
  getPorts: () => Promise<DataRootPorts>;
  store: DataFolderStore;
}): BlenderDataFolderService => {
  const { getPorts, store } = options;
  const listeners = new Set<(resolution: DataFolderResolution) => void>();
  let tail: Promise<unknown> = Promise.resolve();

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch((): undefined => undefined);
    return run;
  };
  const current = async (): Promise<DataFolderResolution | undefined> =>
    resolveDataFolder(await store.read(), await getPorts());

  return {
    status: () =>
      serial(async () => {
        const resolution = await current();
        return resolution === undefined ? { ok: false, error: 'LAYOUT_FAILED' } : { ok: true, data: resolution.status };
      }),
    resolution: () => serial(current),
    set: (path) =>
      serial(async () => {
        const before = await current();
        if (path === null) {
          await store.write(undefined);
        } else {
          const checked = await validateDataFolderChoice(path, await getPorts());
          if (checked.ok === false) return { ok: false, error: checked.error };
          await store.write(checked.path);
        }
        const after = await current();
        if (after === undefined) return { ok: false, error: 'LAYOUT_FAILED' };
        const moved = before !== undefined && before.status.path !== after.status.path;
        if (moved || before === undefined) {
          for (const listener of listeners) {
            try {
              listener(after);
            } catch {
              // A listener must not break the setting.
            }
          }
        }
        return {
          ok: true,
          data: { status: after.status, ...(moved ? { previousPath: before.status.path } : {}) },
        };
      }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
