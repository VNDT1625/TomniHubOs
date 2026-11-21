/**
 * Runs one hook process with bounded output, a hard timeout and whole-tree termination (design section 11.6 items 5
 * and 6). Never throws. The process is created in the off-main-thread runner, because creating a process on the
 * Electron main thread blocked it for seconds in a measured run (2026-10-16).
 */

import { MAX_HOOK_STREAM_BYTES, capStream } from '@/common/integrations/hooks';
import { runOffMainProcess } from '@process/resources/nativeFile/offMainProcess';

/** A fully resolved command line. `shell` means `file` is a whole command string for the shell. */
export type HookSpawnSpec = {
  file: string;
  args: string[];
  shell: boolean;
  env: NodeJS.ProcessEnv;
  cwd: string;
};

export type HookProcessOutcome = {
  startError?: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  aborted: boolean;
};

/**
 * Runs the process, writes `stdin` and closes it, keeps at most 64 KB per stream (the rest is drained and dropped so
 * the child never blocks on a full pipe), and enforces `timeoutMs`. An abort kills the process tree.
 */
export const runHookProcess = async (
  spec: HookSpawnSpec,
  stdin: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<HookProcessOutcome> => {
  const result = await runOffMainProcess(
    {
      file: spec.file,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env,
      shell: spec.shell,
      stdin,
      timeoutMs,
      maxOutputBytes: MAX_HOOK_STREAM_BYTES,
    },
    signal
  );
  return {
    ...(result.startError !== undefined ? { startError: result.startError } : {}),
    exitCode: result.exitCode,
    stdout: capStream(result.stdout),
    stderr: capStream(result.stderr),
    stdoutBytes: result.stdoutBytes,
    stderrBytes: result.stderrBytes,
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated,
    timedOut: result.timedOut,
    aborted: result.aborted,
  };
};
