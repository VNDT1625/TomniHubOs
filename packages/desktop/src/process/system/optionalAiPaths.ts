import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

export type OptionalAiComponent = 'laya' | 'stt';
export function optionalAiPaths(dataDir: string, component: OptionalAiComponent) {
  const root = path.join(dataDir, 'optional-ai', component);
  const python = path.join(root, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const checkpoint = path.join(root, 'checkpoint', ...(component === 'laya' ? ['multilingual'] : []));
  const marker = path.join(root, 'ready.json');
  return { root, python, checkpoint, marker };
}
export function optionalAiInstalled(dataDir: string, component: OptionalAiComponent): boolean {
  const paths = optionalAiPaths(dataDir, component);
  try {
    const receipt = JSON.parse(readFileSync(paths.marker, 'utf8'));
    const revision = component === 'laya' ? '44240c3b14f06c5559c20adeb61eb6aa89fa2007' : 'ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66';
    return receipt.schemaVersion === 1 && receipt.component === component && receipt.revision === revision &&
      existsSync(paths.python) && existsSync(path.join(paths.checkpoint, component === 'laya' ? 'model.safetensors' : 'model.bin'));
  } catch { return false; }
}
export function optionalAiScript(name: 'laya_sidecar.py' | 'whisper_sidecar.py' | 'whisper_bilingual_sidecar.py' | 'setup-optional-ai.py', packaged: boolean): string {
  return packaged ? path.join(process.resourcesPath, 'scripts', name) : path.resolve(process.cwd(), 'scripts', name);
}
/** Pass OS essentials, not application tokens, provider keys or arbitrary Python imports. */
export function optionalAiEnv(): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  const allow = new Set(['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','SYSTEMDRIVE','COMSPEC','PATHEXT','HOME','LANG','LC_ALL','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']);
  for (const [key, value] of Object.entries(process.env)) if (allow.has(key.toUpperCase())) result[key] = value;
  return { ...result, PYTHONUNBUFFERED: '1', HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', HF_HUB_DISABLE_TELEMETRY: '1' };
}
