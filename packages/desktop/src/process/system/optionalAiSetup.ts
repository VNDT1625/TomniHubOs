import { app } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ProcessConfig } from '@process/utils/initStorage';
import { optionalAiEnv, optionalAiInstalled, optionalAiPaths, optionalAiScript, type OptionalAiComponent } from './optionalAiPaths';

let active: OptionalAiComponent | null = null;
let failed: OptionalAiComponent | null = null;
export function optionalAiSetupStatus() { return { active, failed }; }

/** An explicit user operation, fixed script and arguments only; no shell or caller-provided paths. */
export function startOptionalAiSetup(component: unknown): void {
  if (component !== 'laya' && component !== 'stt') throw new Error('OPTIONAL_AI_INVALID');
  if (active) throw new Error('OPTIONAL_AI_BUSY');
  if (optionalAiInstalled(app.getPath('userData'), component)) throw new Error('OPTIONAL_AI_ALREADY_INSTALLED');
  const script = optionalAiScript('setup-optional-ai.py', app.isPackaged);
  if (!existsSync(script)) throw new Error('OPTIONAL_AI_SCRIPT_MISSING');
  const { root } = optionalAiPaths(app.getPath('userData'), component);
  // Python itself is installed manually from python.org. The script requires 3.11 x64.
  active = component;
  failed = null;
  let settled = false;
  const finish = async (ok: boolean): Promise<void> => {
    if (settled) return;
    settled = true;
    try {
      if (!ok || !optionalAiInstalled(app.getPath('userData'), component)) throw new Error('OPTIONAL_AI_NOT_READY');
      if (component === 'stt') {
        const previous = await ProcessConfig.get('assistant.telegram.sttLocal');
        await ProcessConfig.set('assistant.telegram.sttLocal', { ...previous, enabled: true, size: 'base' });
      }
    } catch { failed = component; }
    finally { active = null; }
  };
  try {
    const child = spawn('python', ['-I', script, component, root], {
      shell: false, windowsHide: true, stdio: 'ignore', env: optionalAiEnv(),
    });
    child.once('error', () => { void finish(false); });
    child.once('exit', (code) => { void finish(code === 0); });
  } catch { void finish(false); }
}
