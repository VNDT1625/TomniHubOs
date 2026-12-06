import { app } from 'electron';
import { existsSync } from 'node:fs';
import { stat, statfs } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import path from 'node:path';
import { ProcessConfig } from '@process/utils/initStorage';
import { getSharedLayaSidecarClient, resolveLayaScriptPath } from '../services/security/layaSidecarClient';
import { detectLoopbackOpenAiTarget } from '../experimentalCore/adapters/loopbackOpenAiAdapter';
import { findLocalWhisperModel } from '../services/telegram/localWhisper';
import { getLocalTtsService } from '../voice/localTtsBridge';
import { optionalChromiumStatus } from '@process/browser/engine/optionalChromiumService';
import { inspectComponents } from './componentSetupManager';
import { ollamaSetupAdapter } from './ollamaSetupAdapter';
import { optionalAiSetupStatus } from './optionalAiSetup';
import { optionalAiInstalled, optionalAiScript } from './optionalAiPaths';
import type { ComponentId, ComponentState } from '@/common/types/platform/componentSetup';

const filePresent = async (target: string): Promise<boolean> =>
  stat(target).then((entry) => entry.isFile() && entry.size > 0).catch(() => false);

async function probe(id: ComponentId): Promise<ComponentState> {
  const root = app.isPackaged ? process.resourcesPath : path.resolve(process.cwd(), 'resources');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const runtimeKey = process.platform + '-' + process.arch;
  const names = { core: 'tomny-core', cli: 'tomny', runtime: 'tomny-runtime' } as const;
  const dirs = { core: 'bundled-tomny-core', cli: 'bundled-tomny-cli', runtime: 'bundled-tomny-runtime' } as const;
  if (id === 'core' || id === 'cli' || id === 'runtime') {
    const folder = path.join(root, dirs[id], runtimeKey);
    return await filePresent(path.join(folder, names[id] + suffix)) && await filePresent(path.join(folder, 'manifest.json')) ? 'present' : 'missing';
  }
  if (id === 'mtui') return await filePresent(path.join(root, 'binaries', 'mtui' + suffix)) ? 'present' : 'missing';
  if (id === 'laya') {
        if (optionalAiSetupStatus().active === 'laya') return 'checking';
    const state = getSharedLayaSidecarClient().state;
    if (state === 'ready') return 'ready';
    if (state === 'warming') return 'checking';
        if (app.isPackaged) return optionalAiInstalled(app.getPath('userData'), 'laya') ? 'present' : 'missing';
    if (!existsSync(resolveLayaScriptPath())) return 'missing';
    return state === 'failed' ? 'error' : 'present';
  }
  if (id === 'local-llm') {
    // No prompt, no credentials, no cloud redirect: read only the existing loopback model list.
    const target = await detectLoopbackOpenAiTarget({
      fetchImpl: (url, init) => fetch(url, { ...init, redirect: 'error' }),
    });
    return target.available ? 'present' : 'missing';
  }
  if (id === 'stt') {
        if (optionalAiSetupStatus().active === 'stt') return 'checking';
    const local = await ProcessConfig.get('assistant.telegram.sttLocal');
    if (local?.enabled === false) return 'disabled';
    const size = local?.size ?? 'pho-medium';
        const model = (size === 'base' && optionalAiInstalled(app.getPath('userData'), 'stt')) || findLocalWhisperModel(size, app.getPath('userData'));
    if (!model || !existsSync(optionalAiScript('whisper_sidecar.py', app.isPackaged))) return 'missing';
    return 'present';
  }
    if (id === 'chromium') return (await optionalChromiumStatus()).state;
  const voice = await getLocalTtsService().getStatus();
  if (voice.models.some((model) => model.state === 'ready')) return 'present';
  if (voice.models.some((model) => model.state === 'installing' || model.state === 'verifying')) return 'checking';
  if (voice.models.some((model) => model.state === 'error')) return 'error';
  return 'missing';
}

let pending: ReturnType<typeof inspectComponents> | undefined;
/** Coalesce concurrent setup/settings refreshes; no polling or background installation. */
export function getComponentSetupSnapshot(): ReturnType<typeof inspectComponents> {
  if (!pending) {
    pending = inspectComponents({
      probe,
      hardware: async () => {
                const [disk, ollama, chromium] = await Promise.all([statfs(app.getPath('userData')).catch((): null => null), ollamaSetupAdapter.status(), optionalChromiumStatus()]);
        return { packaged: app.isPackaged, ramBytes: totalmem(), cpuCount: cpus().length, freeDiskBytes: disk ? disk.bavail * disk.bsize : null, ollama, chromium, optionalAi: optionalAiSetupStatus() };
      },
    }).finally(() => { pending = undefined; });
  }
  return pending;
}
