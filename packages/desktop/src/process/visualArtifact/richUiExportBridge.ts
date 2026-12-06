/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import {dialog} from 'electron';
import {parseSceneVideoSettings} from '@/common/scene3d/sceneVideo';
import {openSceneVideo,appendSceneVideoFrame,finishSceneVideo,cancelSceneVideo} from './sceneVideoEncoder';
import {suggestedExportName} from './richUiExportHtml';
import { resolveReadyLocalTtsEngine } from '@/common/types/provider/localVoice';

import { getLocalTtsService } from '../voice/localTtsBridge';
import {
  beginVideoExport,
  cancelVideoExport,
  captureVideoFrame,
  finishVideoExport,
  resolveExportWindow,
  saveExportHtml,
} from './richUiExport';

/**
 * Registers the rich-block export channels. The renderer supplies markup,
 * frame text, and a label only: rectangles, frame counts, and file names are
 * re-validated in the service, the save path comes from a native dialog, and
 * voice settings are read from the main-process config at export time.
 */
export const initRichUiExportBridge = (): void => {
  const speak = async (text: string, language: string) => {
    const service = getLocalTtsService();
    const status = await service.getStatus();
    const engine = resolveReadyLocalTtsEngine(status.config, language, status.models);
    if (!engine) return null;
    return service.synthesize({
      text,
      language,
      engine,
      voice: status.config.voice,
      speed: status.config.speed,
      steps: status.config.steps,
    });
  };

    ipcBridge.richUiExport.sceneBegin.provider(async params=>{
    const win=resolveExportWindow();
    if(!win||win.isDestroyed()||!parseSceneVideoSettings(params?.settings))throw new Error('SCENE_VIDEO_REQUEST_INVALID');
    const picked=await dialog.showSaveDialog(win,{title:'Xuất video Scene 3D',defaultPath:suggestedExportName(String(params?.label??'tomny-scene').slice(0,180),'.mp4'),filters:[{name:'MP4 video',extensions:['mp4']}]});
    if(picked.canceled||!picked.filePath)return {sessionId:null};
    return {sessionId:await openSceneVideo(picked.filePath,params.settings)};
  });
  ipcBridge.richUiExport.sceneFrame.provider(params=>appendSceneVideoFrame(params?.sessionId,params?.index,params?.png));
  ipcBridge.richUiExport.sceneFinish.provider(params=>finishSceneVideo(params?.sessionId));
  ipcBridge.richUiExport.sceneCancel.provider(params=>cancelSceneVideo(params?.sessionId));
  ipcBridge.richUiExport.saveHtml.provider((params) =>
    saveExportHtml(resolveExportWindow(), params?.html, params?.label ?? 'tomni-block')
  );
  ipcBridge.richUiExport.begin.provider(async (params) => beginVideoExport(resolveExportWindow(), params?.rect));
  ipcBridge.richUiExport.frame.provider((params) => captureVideoFrame(params?.sessionId));
  ipcBridge.richUiExport.finish.provider((params) => finishVideoExport(params?.sessionId, params ?? {}, { speak }));
  ipcBridge.richUiExport.cancel.provider((params) => cancelVideoExport(params?.sessionId));
};
