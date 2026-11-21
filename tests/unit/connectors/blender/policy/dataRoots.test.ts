import { describe, expect, it, vi } from 'vitest';
import {
  buildPathRoots,
  defaultDataFolderPath,
  ensureDataLayout,
  fallbackDataFolderPath,
  resolveDataFolder,
  validateDataFolderChoice,
  type DataRootPorts,
} from '@process/connectors/blender/policy/dataRoots';
import { buildDenyZones, resolveDenyZones } from '@process/connectors/blender/policy/denyZones';
import { createVirtualFs, type VirtualFs, type VirtualFsSpec } from './virtualFs';

const HOME = 'C:\\Users\\a';
const USERDATA = `${HOME}\\AppData\\Roaming\\Tomni`;
const DOCUMENTS = `${HOME}\\Documents`;
const DEFAULT = `${DOCUMENTS}\\Tomni\\Blender`;
const FALLBACK = `${USERDATA}\\connectors\\blender\\data`;
const ENV = {
  APPDATA: `${HOME}\\AppData\\Roaming`,
  LOCALAPPDATA: `${HOME}\\AppData\\Local`,
  SystemDrive: 'C:',
  SystemRoot: 'C:\\Windows',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramData: 'C:\\ProgramData',
};

const BASE_SPEC: VirtualFsSpec = {
  dirs: [
    DOCUMENTS,
    USERDATA,
    `${HOME}\\AppData\\Roaming\\Blender Foundation\\Blender`,
    'C:\\Windows\\System32',
    'C:\\Program Files',
    'D:\\3D',
    'D:\\ro',
    'E:\\',
  ],
  files: ['D:\\a.txt'],
};

const make = async (
  extra: VirtualFsSpec = {},
  options: { documents?: string | undefined | 'none' } = {}
): Promise<{ ports: DataRootPorts; disk: VirtualFs }> => {
  const disk = createVirtualFs('win32', {
    dirs: [...(BASE_SPEC.dirs ?? []), ...(extra.dirs ?? [])],
    files: [...(BASE_SPEC.files ?? []), ...(extra.files ?? [])],
    links: { ...extra.links },
    readOnly: [...(BASE_SPEC.readOnly ?? []), ...(extra.readOnly ?? [])],
  });
  const zones = await resolveDenyZones(
    buildDenyZones({ os: 'win32', env: ENV, homeDir: HOME, userData: USERDATA }),
    disk.resolver
  );
  const documents = options.documents === 'none' ? undefined : (options.documents ?? DOCUMENTS);
  return {
    disk,
    ports: {
      os: 'win32',
      documentsDir: () => documents,
      homeDir: HOME,
      userData: USERDATA,
      zones,
      resolver: disk.resolver,
      fs: disk.fs,
    },
  };
};

const FOLDERS = ['exports', 'references', 'checkpoints', 'renders'] as const;

describe('default data folder', () => {
  it('is created on first use as Documents/Tomni/Blender with the four sub-folders, no configuration needed', async () => {
    const { ports, disk } = await make();
    const resolved = await resolveDataFolder(undefined, ports);
    expect(resolved?.status).toEqual({ path: DEFAULT, source: 'default' });
    for (const name of FOLDERS) {
      expect(resolved?.folders[name]).toBe(`${DEFAULT}\\${name}`);
      expect(disk.dirs()).toContain(`${DEFAULT}\\${name}`);
    }
    expect(defaultDataFolderPath(ports)).toBe(DEFAULT);
  });

  it('is idempotent and keeps everything already there', async () => {
    const { ports, disk } = await make({ files: [`${DEFAULT}\\exports\\keep.glb`, `${DEFAULT}\\notes.txt`] });
    const first = await resolveDataFolder(undefined, ports);
    const dirsAfterFirst = disk.dirs().toSorted();
    const second = await resolveDataFolder(undefined, ports);
    expect(second).toEqual(first);
    expect(disk.dirs().toSorted()).toEqual(dirsAfterFirst);
    expect(disk.files()).toEqual(expect.arrayContaining([`${DEFAULT}\\exports\\keep.glb`, `${DEFAULT}\\notes.txt`]));
  });

  it('follows a OneDrive-redirected Documents folder instead of assuming the home folder', async () => {
    const redirected = `${HOME}\\OneDrive\\Documents`;
    const { ports, disk } = await make({ dirs: [redirected] }, { documents: redirected });
    const resolved = await resolveDataFolder(undefined, ports);
    expect(resolved?.status.path).toBe(`${redirected}\\Tomni\\Blender`);
    expect(disk.dirs()).not.toContain(`${DOCUMENTS}\\Tomni`);
  });

  it('uses the real location when Documents is a junction to another drive', async () => {
    const { ports } = await make(
      { dirs: ['D:\\Cloud\\Documents'], links: { [`${HOME}\\Documents`]: 'D:\\Cloud\\Documents' } },
      { documents: `${HOME}\\Documents` }
    );
    // The virtual disk has Documents as a directory too; the link wins because links are looked up first.
    const resolved = await resolveDataFolder(undefined, ports);
    expect(resolved?.status.path).toBe('D:\\Cloud\\Documents\\Tomni\\Blender');
    expect(resolved?.folders.exports).toBe('D:\\Cloud\\Documents\\Tomni\\Blender\\exports');
  });

  it.each([
    ['the system reports no Documents folder', 'none' as const, {}],
    ['Documents is a network share', '\\\\srv\\share\\Documents', { dirs: ['\\\\srv\\share\\Documents'] }],
    ['Documents is read-only', DOCUMENTS, { readOnly: [DOCUMENTS] }],
  ])('falls back to the userData folder and says so when %s', async (_name, documents, extra) => {
    const { ports } = await make(extra as VirtualFsSpec, { documents });
    const resolved = await resolveDataFolder(undefined, ports);
    expect(resolved?.status).toEqual({ path: FALLBACK, source: 'fallback', notice: 'defaultUnavailable' });
    expect(fallbackDataFolderPath(ports)).toBe(FALLBACK);
    expect(resolved?.folders.renders).toBe(`${FALLBACK}\\renders`);
  });

  it('refuses a sub-folder that is a file or a link out of the folder, and falls back', async () => {
    const asFile = await make({ files: [`${DEFAULT}\\exports`] });
    expect((await resolveDataFolder(undefined, asFile.ports))?.status.source).toBe('fallback');
    const escaping = await make({ dirs: ['E:\\secret'], links: { [`${DEFAULT}\\references`]: 'E:\\secret' } });
    expect((await ensureDataLayout(DEFAULT, escaping.ports)).ok).toBe(false);
    expect((await resolveDataFolder(undefined, escaping.ports))?.status.source).toBe('fallback');
  });

  it('returns nothing only when even the fallback cannot be created', async () => {
    const { ports } = await make({ readOnly: [DOCUMENTS, USERDATA] });
    expect(await resolveDataFolder(undefined, ports)).toBeUndefined();
  });
});

describe('a folder chosen in Settings', () => {
  it('is normalised, gets its sub-folders and becomes the folder in force', async () => {
    const { ports, disk } = await make();
    expect(await validateDataFolderChoice('d:/3D/', ports)).toEqual({ ok: true, path: 'D:\\3D' });
    expect(disk.dirs()).toContain('D:\\3D\\renders');
    const resolved = await resolveDataFolder('D:\\3D', ports);
    expect(resolved?.status).toEqual({ path: 'D:\\3D', source: 'custom', configuredPath: 'D:\\3D' });
  });

  it('is replaced by the default, with a notice, when it stops validating', async () => {
    const { ports } = await make();
    const resolved = await resolveDataFolder('D:\\gone', ports);
    expect(resolved?.status).toEqual({
      path: DEFAULT,
      source: 'default',
      configuredPath: 'D:\\gone',
      notice: 'configuredInvalid',
    });
    const system = await resolveDataFolder('C:\\Windows', ports);
    expect(system?.status.notice).toBe('configuredInvalid');
    expect(system?.status.path).toBe(DEFAULT);
  });

  it('ignores a saved value that is not a string, as if nothing was saved', async () => {
    const { ports } = await make();
    for (const junk of [42, null, {}, [], '', true]) {
      expect((await resolveDataFolder(junk, ports))?.status).toEqual({ path: DEFAULT, source: 'default' });
    }
  });

  it.each([
    ['a relative path', 'relative\\path', 'NOT_ABSOLUTE'],
    ['a drive-relative path', 'D:3D', 'NOT_ABSOLUTE'],
    ['a UNC path', '\\\\srv\\share\\x', 'NETWORK_PATH'],
    ['an extended-length path', '\\\\?\\D:\\3D', 'NETWORK_PATH'],
    ['a device namespace', '\\\\.\\D:', 'NETWORK_PATH'],
    ['a drive root', 'D:\\', 'DRIVE_ROOT'],
    ['the Windows folder', 'C:\\Windows', 'PROTECTED_LOCATION'],
    ['a folder inside Windows', 'C:\\Windows\\System32', 'PROTECTED_LOCATION'],
    ['Program Files', 'C:\\Program Files', 'PROTECTED_LOCATION'],
    ['Tomni userData', USERDATA, 'PROTECTED_LOCATION'],
    [
      'the Blender configuration folder',
      `${HOME}\\AppData\\Roaming\\Blender Foundation\\Blender`,
      'PROTECTED_LOCATION',
    ],
    ['the home folder', HOME, 'PROTECTED_LOCATION'],
    ['the parent of the home folder', 'C:\\Users', 'PROTECTED_LOCATION'],
    ['AppData, which contains userData', `${HOME}\\AppData\\Roaming`, 'PROTECTED_LOCATION'],
    ['a folder that does not exist', 'D:\\missing', 'NOT_FOUND'],
    ['a file', 'D:\\a.txt', 'NOT_A_DIRECTORY'],
    ['a parent segment', 'D:\\3D\\..\\x', 'INVALID_PATH'],
    ['an empty string', '', 'INVALID_PATH'],
    ['a number', 42, 'INVALID_PATH'],
    ['a name with a device name', 'D:\\NUL', 'INVALID_PATH'],
    ['an over-long path', `D:\\${'a'.repeat(100)}\\${'b'.repeat(100)}\\${'c'.repeat(10)}`, 'TOO_LONG'],
    ['a folder that cannot be written', 'D:\\ro', 'NOT_WRITABLE'],
  ])('is refused when it is %s', async (_name, input, code) => {
    const { ports } = await make({ readOnly: ['D:\\ro'] });
    expect(await validateDataFolderChoice(input, ports)).toEqual({ ok: false, error: code });
  });

  it('is judged by where a link really leads, not by its spelling', async () => {
    const { ports } = await make({
      dirs: ['\\\\srv\\share\\x'],
      links: {
        'D:\\to-windows': 'C:\\Windows',
        'D:\\to-share': '\\\\srv\\share\\x',
        'D:\\to-drive': 'E:\\',
      },
    });
    expect(await validateDataFolderChoice('D:\\to-windows', ports)).toEqual({ ok: false, error: 'PROTECTED_LOCATION' });
    expect(await validateDataFolderChoice('D:\\to-share', ports)).toEqual({ ok: false, error: 'NETWORK_PATH' });
    expect(await validateDataFolderChoice('D:\\to-drive', ports)).toEqual({ ok: false, error: 'DRIVE_ROOT' });
  });
});

describe('roots handed to the gate', () => {
  it('are the data folder plus each usable workspace, without duplicates', async () => {
    const { ports } = await make({
      dirs: ['D:\\Work\\proj', `${USERDATA}\\workspaces\\default`, '\\\\srv\\share\\w'],
    });
    const resolved = await resolveDataFolder(undefined, ports);
    expect(resolved).toBeDefined();
    const roots = await buildPathRoots(
      resolved!,
      [
        'D:\\Work\\proj',
        'd:/work/PROJ/',
        `${USERDATA}\\workspaces\\default`,
        '\\\\srv\\share\\w',
        'D:\\nowhere',
        'D:\\',
        'relative',
        DEFAULT,
      ],
      ports
    );
    expect(roots).toEqual([
      { kind: 'data', path: DEFAULT },
      { kind: 'workspace', path: 'D:\\Work\\proj' },
      { kind: 'workspace', path: `${USERDATA}\\workspaces\\default` },
    ]);
  });
});

describe('deny zones', () => {
  it('cover the system, Tomni data, Blender configuration, credentials and browser profiles', () => {
    const zones = buildDenyZones({ os: 'win32', env: ENV, homeDir: HOME, userData: USERDATA });
    expect(zones).toEqual(
      expect.arrayContaining([
        USERDATA,
        'C:\\Windows',
        'C:\\Program Files',
        'C:\\Program Files (x86)',
        'C:\\ProgramData',
        `${HOME}\\AppData\\Roaming\\Blender Foundation`,
        `${HOME}\\.ssh`,
        `${HOME}\\.aws`,
        `${HOME}\\AppData\\Local\\Google\\Chrome\\User Data`,
        `${HOME}\\AppData\\Roaming\\Mozilla\\Firefox`,
      ])
    );
    const posix = buildDenyZones({ os: 'linux', env: {}, homeDir: '/home/a', userData: '/home/a/.config/Tomni' });
    expect(posix).toEqual(
      expect.arrayContaining(['/etc', '/usr', '/home/a/.ssh', '/home/a/.config/blender', '/home/a/.config/Tomni'])
    );
    const mac = buildDenyZones({
      os: 'darwin',
      env: {},
      homeDir: '/Users/a',
      userData: '/Users/a/Library/Application Support/Tomni',
    });
    expect(mac).toEqual(
      expect.arrayContaining(['/Users/a/Library/Application Support/Blender', '/Users/a/Library/Keychains', '/System'])
    );
  });

  it('keep the written spelling next to the resolved one', async () => {
    const disk = createVirtualFs('win32', {
      dirs: ['D:\\real\\Windows'],
      links: { 'C:\\Windows': 'D:\\real\\Windows' },
    });
    const zones = await resolveDenyZones(['C:\\Windows', 'C:\\Missing'], disk.resolver);
    expect(zones).toEqual(['C:\\Windows', 'D:\\real\\Windows', 'C:\\Missing']);
  });
});

describe('the injected disk is never asked to do more than create folders', () => {
  it('calls mkdirp only for the data folder and its four sub-folders', async () => {
    const { ports } = await make();
    const mkdirp = vi.fn(ports.fs.mkdirp);
    await resolveDataFolder(undefined, { ...ports, fs: { ...ports.fs, mkdirp } });
    const created = mkdirp.mock.calls.map((call) => call[0]);
    expect(created).toEqual([DEFAULT, ...FOLDERS.map((name) => `${DEFAULT}\\${name}`)]);
  });
});
