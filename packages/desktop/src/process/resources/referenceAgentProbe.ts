import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REFERENCE_NATIVE_AGENTS } from '@/common/models/providerAlternativeRoutes';
import { resolveExecutableOnPath } from '@process/experimentalCore/coreRegistry';
import { stopOwnedWindowsTree } from './nativePlatform/ownedStdioTransport';

export type AgentProbeResult =
  | { step: 'success' }
  | { step: 'cli_only'; detail: string }
  | { step: 'fail_cli' | 'fail_acp'; error: string };
type Input = { command: string; acp_args?: string[]; env?: Record<string, string> };
type NativePreset = (typeof REFERENCE_NATIVE_AGENTS)[number];
export const matchReferenceAgentProbe = (input: Input): NativePreset | undefined =>
  !input.env || Object.keys(input.env).length === 0
    ? REFERENCE_NATIVE_AGENTS.find(
        (p) =>
          p.command === input.command.trim() &&
          JSON.stringify(p.args.split(' ')) === JSON.stringify(input.acp_args ?? [])
      )
    : undefined;

/** Never pass application credentials or renderer-supplied environment to a probe. */
const probeEnv = (): NodeJS.ProcessEnv => {
  const allowed = new Set([
    'path',
    'pathext',
    'systemroot',
    'windir',
    'comspec',
    'userprofile',
    'home',
    'homedrive',
    'homepath',
    'appdata',
    'localappdata',
    'temp',
    'tmp',
    'tmpdir',
    'lang',
    'lc_all',
    'term',
    'shell',
    'xdg_config_home',
    'xdg_data_home',
    'xdg_cache_home',
  ]);
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())));
};
export const probeReferenceAgentHandshake = async (input: {
  executable: string;
  args: readonly string[];
  timeoutMs?: number;
}): Promise<AgentProbeResult> => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'tomny-acp-probe-'));
  let child: ChildProcessWithoutNullStreams | undefined;
  try {
    const env = probeEnv();
    const batch = process.platform === 'win32' && /\.(?:cmd|bat)$/iu.test(input.executable);
    // Only exact, Main-owned preset arguments are used by the caller.
    if (
      batch &&
      (!path.isAbsolute(input.executable) ||
        /[%!^&|<>"\r\n]/u.test(input.executable) ||
        input.args.some((a) => !/^[A-Za-z0-9_-]+$/u.test(a)))
    )
      return { step: 'fail_acp', error: 'Unsafe command shim path.' };
    const command = batch
      ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
      : input.executable;
    const args = batch
      ? ['/d', '/v:off', '/s', '/c', '""' + input.executable + '" ' + input.args.join(' ') + '"']
      : [...input.args];
    child = spawn(command, args, {
      cwd: workspace,
      env,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsVerbatimArguments: batch,
    });
    const running = child;
    return await new Promise<AgentProbeResult>((resolve) => {
      let done = false,
        total = 0,
        pending = '';
      const finish = (result: AgentProbeResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(result);
      };
      const fail = (error: string) => finish({ step: 'fail_acp', error });
      const timer = setTimeout(
        () => fail('ACP initialize timed out.'),
        Math.max(100, Math.min(input.timeoutMs ?? 15000, 30000))
      );
      running.on('error', () => fail('Unable to start ACP process.'));
      running.on('exit', () => fail('ACP process exited before initialize completed.'));
      running.stdin.on('error', () => fail('ACP input closed.'));
      running.stderr.on('data', () => undefined); // Do not log provider stderr or credential values.
      running.stdout.setEncoding('utf8');
      running.stdout.on('data', (chunk: string) => {
        if (done) return;
        total += Buffer.byteLength(chunk);
        if (total > 256 * 1024) {
          fail('ACP initialize output exceeded limit.');
          return;
        }
        pending += chunk;
        let lineEnd: number;
        while ((lineEnd = pending.indexOf('\n')) !== -1) {
          const line = pending.slice(0, lineEnd);
          pending = pending.slice(lineEnd + 1);
          let message: Record<string, unknown>;
          try {
            message = JSON.parse(line);
          } catch {
            continue;
          }
          if (!message || message.jsonrpc !== '2.0' || message.id !== 1) continue;
          const result = message.result as Record<string, unknown> | undefined;
          if (
            message.error ||
            !result ||
            result.protocolVersion !== PROTOCOL_VERSION ||
            (result.agentCapabilities !== undefined &&
              (!result.agentCapabilities ||
                typeof result.agentCapabilities !== 'object' ||
                Array.isArray(result.agentCapabilities)))
          ) {
            fail('ACP initialize returned an incompatible response.');
            return;
          }
          finish({ step: 'success' });
          return;
        }
      });
      running.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: PROTOCOL_VERSION,
            clientInfo: { name: 'tomny-acp-probe', version: '1.0.0' },
            clientCapabilities: {},
          },
        }) + '\n'
      );
    });
  } catch {
    return { step: 'fail_acp', error: 'Unable to probe ACP connection.' };
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') await stopOwnedWindowsTree(child.pid).catch((): undefined => undefined);
      else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
      if (child.exitCode === null) child.kill();
    }
    child?.stdin.destroy();
    child?.stdout.destroy();
    child?.stderr.destroy();
    await rm(workspace, { recursive: true, force: true }).catch((): undefined => undefined);
  }
};

export const testAgentConnection = async (
  input: Input,
  resolveExecutable = resolveExecutableOnPath,
  handshake = probeReferenceAgentHandshake
): Promise<AgentProbeResult> => {
  if (typeof input?.command !== 'string' || !input.command.trim())
    return { step: 'fail_cli', error: 'Command is required.' };
  const preset = matchReferenceAgentProbe(input);
  const executable = await resolveExecutable([input.command.trim()]);
  if (!executable) return { step: 'fail_cli', error: 'Command was not found.' };
  if (!preset)
    return { step: 'cli_only', detail: 'Executable found. Custom ACP handshake is not verified by this check.' };
  return handshake({ executable, args: preset.args.split(' ') });
};
