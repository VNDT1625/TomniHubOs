import { describe, expect, it } from 'vitest';
import { classifyDesktopNativeFailure, parseDesktopNativeOutput } from '@process/system/desktopAgent/desktopNative';

describe('desktop native transport diagnostics', () => {
  it.each([
    [{ code: 'ENOMEM' }, 'DESKTOP_NATIVE_RESOURCE_UNAVAILABLE'],
    [{ code: 'EAGAIN' }, 'DESKTOP_NATIVE_RESOURCE_UNAVAILABLE'],
    [{ code: 'E2BIG' }, 'DESKTOP_NATIVE_COMMAND_TOO_LARGE'],
    [{ code: 'ENOENT' }, 'DESKTOP_NATIVE_POWERSHELL_MISSING'],
    [{ code: 'EACCES' }, 'DESKTOP_NATIVE_START_DENIED'],
    [{ killed: true, signal: 'SIGTERM' }, 'DESKTOP_NATIVE_TIMEOUT_OR_TERMINATED'],
    [{ code: 'ETIMEDOUT' }, 'DESKTOP_NATIVE_TIMEOUT_OR_TERMINATED'],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }, 'DESKTOP_NATIVE_OUTPUT_LIMIT'],
    [{ code: 1 }, 'DESKTOP_NATIVE_PROCESS_FAILED'],
  ])('maps transport failure %# to a safe code', (failure, expected) => {
    const error = classifyDesktopNativeFailure({ ...failure, message: 'fixture private text', stderr: 'fixture raw output' });
    expect(error.message).toBe(expected);
    expect(String(error)).not.toContain('fixture');
  });
  it.each(['', 'not json', 'null', '[]', '{}', '{"windows":null}'])('rejects malformed discovery output %#', output => {
    expect(() => parseDesktopNativeOutput({ operation: 'windows' }, output)).toThrow('DESKTOP_NATIVE_OUTPUT_INVALID');
  });
  it('accepts an empty window list as valid and does not change foreground results', () => {
    expect(parseDesktopNativeOutput({ operation: 'windows' }, '{"windows":[],"inputSize":40}')).toEqual({ windows: [], inputSize: 40 });
    expect(parseDesktopNativeOutput({ operation: 'foreground' }, '{"foreground":"123"}')).toEqual({ foreground: '123' });
  });
});
