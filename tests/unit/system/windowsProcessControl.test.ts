import { describe, expect, it, vi } from 'vitest';
import { createWindowsProcessController, validProcessRequest, runWindowsProcessAction } from '@process/system/windowsProcessControl';
const req = { pid: 123, action: 'endTree' } as const;
const targets = [{ pid: 123, name: 'test.exe', started: '123456' }, { pid: 124, name: 'child.exe', started: '123457' }];
const setup = () => {
  const run = vi.fn().mockResolvedValueOnce({ code: 'done', affected: 0, targets }).mockResolvedValueOnce({ code: 'done', affected: 2 });
  const confirm = vi.fn().mockResolvedValue(true);
  const audit = vi.fn().mockResolvedValue(undefined);
  const control = createWindowsProcessController({ platform: 'win32', run, confirm, audit });
  return { run, confirm, audit, control };
};
describe('Windows process control', () => {
  it.runIf(process.platform === 'win32')('rejects the current process in the real read-only Windows preview', async () => {
    const preview = await runWindowsProcessAction({ pid: process.pid, action: 'end' });
    expect(preview).toMatchObject({ code: 'protected', affected: 0 });
  }, 25000);
  it('rejects malformed PIDs and unsupported actions before execution', async () => {
    const { control, run } = setup();
    for (const pid of [0, 4, -1, 1.5, Infinity, '123']) expect(validProcessRequest({ pid, action: 'end' })).toBe(false);
    expect(await control({ pid: 123, action: 'realtime' })).toMatchObject({ ok: false, code: 'protected' });
    expect(run).not.toHaveBeenCalled();
  });
  it('passes only confirmed identities and audits before executing', async () => {
    const { control, run, confirm, audit } = setup();
    expect(await control(req)).toEqual({ ok: true, code: 'done', affected: 2 });
    expect(confirm).toHaveBeenCalledWith(req, targets);
    expect(run).toHaveBeenNthCalledWith(2, req, targets);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ phase: 'approved', targets: [123, 124] }));
    expect(audit.mock.invocationCallOrder[1]).toBeLessThan(run.mock.invocationCallOrder[1]);
  });
  it('never mutates after cancellation or protected target rejection', async () => {
    const a = setup(); a.confirm.mockResolvedValue(false);
    expect(await a.control(req)).toMatchObject({ code: 'cancelled' });
    expect(a.run).toHaveBeenCalledTimes(1);
    const b = setup(); b.run.mockReset().mockResolvedValue({ code: 'protected', affected: 0 });
    expect(await b.control(req)).toMatchObject({ code: 'protected' });
    expect(b.confirm).not.toHaveBeenCalled();
  });
  it('reports changed target and partial failure without claiming success', async () => {
    const { control, run } = setup();
    run.mockReset().mockResolvedValueOnce({ code: 'done', affected: 0, targets }).mockResolvedValueOnce({ code: 'changed', affected: 1 });
    expect(await control(req)).toEqual({ ok: false, code: 'changed', affected: 1 });
  });
  it('fails closed if audit cannot be written', async () => {
    const { control, run, audit } = setup();
    audit.mockRejectedValueOnce(new Error('unavailable'));
    expect(await control(req)).toMatchObject({ code: 'failed' });
    expect(run).not.toHaveBeenCalled();
  });
  it('serializes concurrent requests and blocks non-Windows', async () => {
    const { control, run, confirm, audit } = setup();
    const first = control(req);
    expect(await control(req)).toMatchObject({ code: 'busy' });
    await first;
    const other = createWindowsProcessController({ platform: 'linux', run, confirm, audit });
    expect(await other(req)).toMatchObject({ code: 'unsupported' });
  });
});
