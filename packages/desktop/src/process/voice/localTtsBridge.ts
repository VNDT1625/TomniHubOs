/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { getPlatformServices } from '@/common/platform';
import {
  LOCAL_TTS_ENGINES,
  type LocalTtsEngine,
  type LocalTtsSynthesizeRequest,
} from '@/common/types/provider/localVoice';

import { LocalTtsService } from './LocalTtsService';

let service: LocalTtsService | null = null;

const asEngine = (value: unknown): LocalTtsEngine => {
  if (typeof value !== 'string' || !LOCAL_TTS_ENGINES.includes(value as LocalTtsEngine)) {
    throw new Error('LOCAL_TTS_ENGINE_INVALID');
  }
  return value as LocalTtsEngine;
};

const asSynthesizeRequest = (value: unknown): LocalTtsSynthesizeRequest => {
  if (typeof value !== 'object' || value === null) throw new Error('LOCAL_TTS_REQUEST_INVALID');
  const record = value as Record<string, unknown>;
  if (typeof record['text'] !== 'string' || typeof record['language'] !== 'string') {
    throw new Error('LOCAL_TTS_REQUEST_INVALID');
  }
  return record as unknown as LocalTtsSynthesizeRequest;
};

const getService = (): LocalTtsService => {
  if (service) return service;
  service = new LocalTtsService({
    dataDir: getPlatformServices().paths.getDataDir(),
    onChanged: (status) => ipcBridge.localTts.changed.emit(status),
  });
  return service;
};

/** Shared main-process access so other features reuse one resident engine. */
export const getLocalTtsService = (): LocalTtsService => getService();

/**
 * Registers the renderer-facing voice channels. Every provider validates its
 * payload here because the renderer is untrusted; model paths and manifests
 * stay entirely inside the main process.
 */
export const initLocalTtsBridge = (): void => {
  ipcBridge.localTts.getStatus.provider(() => getService().getStatus());
  ipcBridge.localTts.install.provider(async (params) => {
    await getService().install(asEngine(params?.engine));
  });
  ipcBridge.localTts.cancelInstall.provider(async (params) => {
    getService().cancelInstall(asEngine(params?.engine));
  });
  ipcBridge.localTts.remove.provider(async (params) => {
    await getService().remove(asEngine(params?.engine));
  });
  ipcBridge.localTts.synthesize.provider((params) => getService().synthesize(asSynthesizeRequest(params)));
  ipcBridge.localTts.setConfig.provider((params) => {
    if (typeof params !== 'object' || params === null) throw new Error('LOCAL_TTS_REQUEST_INVALID');
    return getService().setConfig(params);
  });
};
