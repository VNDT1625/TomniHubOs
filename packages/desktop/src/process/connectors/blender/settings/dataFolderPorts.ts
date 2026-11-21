/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Builds the real-disk ports of the Blender data folder from values Electron provides (design 3.9, task T21). It takes
 * plain values instead of importing Electron, so a test can drive it and the main process stays the only caller of
 * `app.getPath`. The deny zones are resolved once, here.
 */

import { buildDenyZones, resolveDenyZones } from '../policy/denyZones';
import { createNodeDataRootFs, platformOf, type DataRootPorts } from '../policy/dataRoots';
import { createFsResolver } from '../policy/pathResolver';

export type ElectronPathSources = Readonly<{
  os: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  /** `app.getPath('documents')`, which already follows a redirected or OneDrive Documents folder. */
  documentsDir: () => string | undefined;
  /** `app.getPath('userData')` */
  userData: string;
  /** Folders the caller wants refused too, such as a detected Blender install folder. */
  extraZones?: readonly string[];
}>;

export const createBlenderDataRootPorts = async (source: ElectronPathSources): Promise<DataRootPorts> => {
  const resolver = createFsResolver(platformOf(source.os));
  const zones = await resolveDenyZones(
    buildDenyZones({
      os: source.os,
      env: source.env,
      homeDir: source.homeDir,
      userData: source.userData,
      ...(source.extraZones === undefined ? {} : { extra: source.extraZones }),
    }),
    resolver
  );
  return {
    os: source.os,
    documentsDir: source.documentsDir,
    homeDir: source.homeDir,
    userData: source.userData,
    zones,
    resolver,
    fs: createNodeDataRootFs(),
  };
};
