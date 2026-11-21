import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { mayStopDesktop, matchesLauncherStart, stopDesktop } = require('../../../scripts/omni-shadow.cjs') as {
  mayStopDesktop: (state: unknown, gatewayPid: number, alive: (pid: number) => boolean) => boolean;
  matchesLauncherStart: (
    state: unknown,
    inspect: (...args: unknown[]) => { status: number; stdout?: string }
  ) => boolean;
  stopDesktop: (
    state: unknown,
    gatewayPid: number,
    args: string[],
    alive: (pid: number) => boolean,
    terminate: (command: string, args: string[], options: unknown) => { status: number; stderr?: string },
    inspect?: (...args: unknown[]) => { status: number; stdout?: string }
  ) => boolean;
};

const live = (pid: number) => pid === 23456;

describe('Omni Shadow tracked desktop shutdown', () => {
  const state = { desktopPid: 23456, desktopOwned: true, gatewayPid: 12345, desktopLaunchedAt: Date.now() - 1000 };
  const inspect = () => ({ status: 0, stdout: new Date(state.desktopLaunchedAt + 1000).toISOString() });

  it('does not claim ownership of a legacy or unrelated Desktop instance', () => {
    expect(mayStopDesktop({ desktopPid: 23456 }, 12345, live)).toBe(false);
    expect(mayStopDesktop({ desktopPid: 23456, desktopOwned: false }, 12345, live)).toBe(false);
    expect(mayStopDesktop({ desktopPid: 12345, desktopOwned: true }, 12345, () => true)).toBe(false);
    expect(mayStopDesktop({ desktopPid: 23456, desktopOwned: true }, 12345, () => false)).toBe(false);
    expect(mayStopDesktop(state, 12345, live)).toBe(true);
  });

  it('refuses a forced shutdown unless the user explicitly passes --force', () => {
    const terminate = vi.fn(() => ({ status: 0 }));
    expect(stopDesktop(state, 12345, ['stop'], live, terminate)).toBe(false);
    expect(terminate).not.toHaveBeenCalled();
    expect(stopDesktop({ desktopPid: 23456 }, 12345, ['stop', '--force'], live, terminate)).toBe(false);
    expect(terminate).not.toHaveBeenCalled();
  });

  it('never targets the Gateway and validates the tree-kill argument list', () => {
    const terminate = vi.fn(() => ({ status: 0 }));
    if (process.platform !== 'win32') {
      expect(stopDesktop(state, 12345, ['stop', '--force'], live, terminate)).toBe(false);
      return;
    }
    expect(stopDesktop(state, 12345, ['stop', '--force'], live, terminate, inspect)).toBe(true);
    expect(terminate).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledWith(
      'taskkill',
      ['/PID', '23456', '/T', '/F'],
      expect.objectContaining({ windowsHide: true })
    );
    expect(
      stopDesktop({ ...state, desktopPid: 12345 }, 12345, ['stop', '--force'], () => true, terminate, inspect)
    ).toBe(false);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('reports a failed process termination without claiming success', () => {
    if (process.platform !== 'win32') return;
    const terminate = vi.fn(() => ({ status: 1, stderr: 'Access denied' }));
    expect(stopDesktop(state, 12345, ['stop', '--force'], live, terminate, inspect)).toBe(false);
  });

  it('rejects recycled PIDs and legacy state without a launcher creation timestamp', () => {
    expect(matchesLauncherStart({ desktopPid: 23456 }, inspect)).toBe(false);
    expect(matchesLauncherStart(state, inspect)).toBe(true);
    expect(matchesLauncherStart(state, () => ({ status: 0, stdout: '2010-01-01T00:00:00.000Z' }))).toBe(false);
  });
});
