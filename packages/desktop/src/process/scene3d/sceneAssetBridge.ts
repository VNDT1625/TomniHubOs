/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';

import { publishSceneAssets, startSceneAssetServer } from './sceneAssetServer';
import { resolveSceneAssets } from './sceneAssetService';

/**
 * Registers the scene asset channel. The renderer supplies catalog ids only;
 * Main resolves, verifies, and publishes opaque loopback URLs.
 */
export const initSceneAssetBridge = (): void => {
  ipcBridge.sceneAsset.resolve.provider(async (params) => {
    await startSceneAssetServer();
    const resolved = await resolveSceneAssets(params?.assetIds);
    const urls = publishSceneAssets(resolved);
    return {
      assets: resolved
        .map((asset) => {
          const url = urls[asset.id];
          return url ? { id: asset.id, url, bytes: asset.bytes, triangles: asset.triangles } : null;
        })
        .filter((asset): asset is NonNullable<typeof asset> => asset !== null),
    };
  });
};
