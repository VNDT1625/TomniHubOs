import { describe, expect, it, vi } from 'vitest';
import type { DataRootPorts } from '@process/connectors/blender/policy/dataRoots';
import { buildDenyZones, resolveDenyZones } from '@process/connectors/blender/policy/denyZones';
import {
  createBlenderDataFolderService,
  type DataFolderStore,
} from '@process/connectors/blender/settings/dataFolderService';
import { createVirtualFs } from '../policy/virtualFs';

const HOME = 'C:\\Users\\a';
const USERDATA = `${HOME}\\AppData\\Roaming\\Tomni`;
const DEFAULT = `${HOME}\\Documents\\Tomni\\Blender`;

const setup = async (initial: unknown = undefined) => {
  const disk = createVirtualFs('win32', {
    dirs: [`${HOME}\\Documents`, USERDATA, 'D:\\3D', 'D:\\Other', 'C:\\Windows'],
    files: [`${DEFAULT}\\exports\\keep.glb`],
  });
  const env = { APPDATA: `${HOME}\\AppData\\Roaming`, SystemRoot: 'C:\\Windows', SystemDrive: 'C:' };
  const zones = await resolveDenyZones(
    buildDenyZones({ os: 'win32', env, homeDir: HOME, userData: USERDATA }),
    disk.resolver
  );
  const ports: DataRootPorts = {
    os: 'win32',
    documentsDir: () => `${HOME}\\Documents`,
    homeDir: HOME,
    userData: USERDATA,
    zones,
    resolver: disk.resolver,
    fs: disk.fs,
  };
  let saved: unknown = initial;
  const store: DataFolderStore = {
    read: async () => saved,
    write: async (value) => {
      saved = value;
    },
  };
  const service = createBlenderDataFolderService({ getPorts: async () => ports, store });
  return { service, disk, saved: () => saved, setSaved: (value: unknown) => (saved = value) };
};

describe('data folder service', () => {
  it('reports the default folder when nothing is saved', async () => {
    const { service } = await setup();
    expect(await service.status()).toEqual({ ok: true, data: { path: DEFAULT, source: 'default' } });
  });

  it('saves a valid choice, reports the previous folder, tells listeners, and keeps old files', async () => {
    const { service, disk, saved } = await setup();
    await service.status();
    const heard = vi.fn();
    service.subscribe(heard);
    const result = await service.set('d:/3D');
    expect(result).toEqual({
      ok: true,
      data: { status: { path: 'D:\\3D', source: 'custom', configuredPath: 'D:\\3D' }, previousPath: DEFAULT },
    });
    expect(saved()).toBe('D:\\3D');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0]?.[0].status.path).toBe('D:\\3D');
    // Nothing in the old folder was moved or removed.
    expect(disk.files()).toContain(`${DEFAULT}\\exports\\keep.glb`);
    // Choosing the same folder again changes nothing and says nothing.
    const again = await service.set('D:\\3D');
    expect(again).toEqual({
      ok: true,
      data: { status: { path: 'D:\\3D', source: 'custom', configuredPath: 'D:\\3D' } },
    });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('returns to the default on reset and says where the person came from', async () => {
    const { service, saved } = await setup('D:\\3D');
    const result = await service.set(null);
    expect(result).toEqual({
      ok: true,
      data: { status: { path: DEFAULT, source: 'default' }, previousPath: 'D:\\3D' },
    });
    expect(saved()).toBeUndefined();
  });

  it('refuses a bad choice with a stable code and saves nothing', async () => {
    const { service, saved } = await setup();
    expect(await service.set('C:\\Windows')).toEqual({ ok: false, error: 'PROTECTED_LOCATION' });
    expect(await service.set('\\\\srv\\share\\x')).toEqual({ ok: false, error: 'NETWORK_PATH' });
    expect(await service.set('D:\\nope')).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(saved()).toBeUndefined();
  });

  it('survives a hand-edited setting: an unsafe saved folder is replaced by the default with a notice', async () => {
    const { service } = await setup('C:\\Windows');
    expect(await service.status()).toEqual({
      ok: true,
      data: { path: DEFAULT, source: 'default', configuredPath: 'C:\\Windows', notice: 'configuredInvalid' },
    });
    const junk = await setup({ evil: true });
    expect(await junk.service.status()).toEqual({ ok: true, data: { path: DEFAULT, source: 'default' } });
  });

  it('runs overlapping changes one after the other', async () => {
    const { service, saved } = await setup();
    const results = await Promise.all([service.set('D:\\3D'), service.set('D:\\Other'), service.set(null)]);
    expect(results.map((result) => result.ok)).toEqual([true, true, true]);
    expect(saved()).toBeUndefined();
    expect(await service.status()).toMatchObject({ ok: true, data: { source: 'default' } });
  });

  it('does not let a failing listener break the change', async () => {
    const { service } = await setup();
    service.subscribe(() => {
      throw new Error('listener');
    });
    expect(await service.set('D:\\3D')).toMatchObject({ ok: true });
  });

  it('stops notifying after unsubscribe', async () => {
    const { service } = await setup();
    await service.status();
    const heard = vi.fn();
    const stop = service.subscribe(heard);
    stop();
    await service.set('D:\\3D');
    expect(heard).not.toHaveBeenCalled();
  });
});
