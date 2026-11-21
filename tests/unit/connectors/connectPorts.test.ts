import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseAdapterDocument } from '@/common/packages/adapter';
import {
  ADDON_MODULE,
  ADDON_NAME,
  ADDON_PROTOCOL_VERSION,
  INSTALL_SCRIPT,
  RESULT_PREFIX,
  addonsFolder,
  blenderConfigBase,
  compareVersions,
  isSupportedBlender,
  parseBlenderVersion,
  parseInstallResult,
  pickNewest,
  safeToSavePreferences,
  versionFolders,
  versionFromPath,
} from '@process/connectors/connect/blenderEnv';
import { identityOfReply, probeAddonIdentity } from '@process/connectors/connect/identity';
import { createNodeConnectPorts } from '@process/connectors/connect/nodePorts';
import { createConnectorSetup } from '@process/connectors/setup';
import type { LoadedPackage } from '@process/integrations/connections/core/registry';

const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

describe('Blender versions and folders', () => {
  it('reads the version from `blender --version` output and from an install path, never by running anything', () => {
    expect(parseBlenderVersion('Blender 4.2.3 LTS\n\tbuild date: 2026-01-01')).toEqual({ major: 4, minor: 2 });
    expect(parseBlenderVersion('Blender 5.0')).toEqual({ major: 5, minor: 0 });
    expect(parseBlenderVersion('not blender')).toBeUndefined();
    expect(versionFromPath('C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe')).toEqual({
      major: 4,
      minor: 2,
    });
    expect(versionFromPath('D:\\tools\\blender\\blender.exe')).toBeUndefined();
  });

  it('supports Blender 3.1 and newer (the add-on uses match statements, which need Python 3.10)', () => {
    expect(isSupportedBlender({ major: 3, minor: 0 })).toBe(false);
    expect(isSupportedBlender({ major: 3, minor: 1 })).toBe(true);
    expect(isSupportedBlender({ major: 4, minor: 0 })).toBe(true);
    expect(compareVersions({ major: 4, minor: 2 }, { major: 3, minor: 9 })).toBeGreaterThan(0);
  });

  it('picks the newest install by the version in its path and keeps the first when versions are unknown', () => {
    expect(
      pickNewest([
        'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
        'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
        'C:\\Program Files\\Blender Foundation\\Blender 3.6\\blender.exe',
      ])
    ).toContain('Blender 5.0');
    expect(pickNewest(['D:\\a\\blender.exe', 'D:\\b\\blender.exe'])).toBe('D:\\a\\blender.exe');
    expect(pickNewest([])).toBeUndefined();
  });

  it('places Blender settings per platform and refuses a relative or missing base', () => {
    expect(blenderConfigBase('win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u')).toBe(
      'C:\\Users\\u\\AppData\\Roaming\\Blender Foundation\\Blender'
    );
    expect(blenderConfigBase('win32', { APPDATA: 'relative' }, 'C:\\Users\\u')).toBeUndefined();
    expect(blenderConfigBase('win32', {}, 'C:\\Users\\u')).toBeUndefined();
    expect(blenderConfigBase('darwin', {}, '/Users/u')).toBe('/Users/u/Library/Application Support/Blender');
    expect(blenderConfigBase('linux', {}, '/home/u')).toBe('/home/u/.config/blender');
    expect(blenderConfigBase('linux', { XDG_CONFIG_HOME: '/data/cfg' }, '/home/u')).toBe('/data/cfg/blender');
    expect(blenderConfigBase('linux', {}, 'relative')).toBeUndefined();
    expect(addonsFolder('C:\\b\\Blender', { major: 4, minor: 2 })).toBe('C:\\b\\Blender\\4.2\\scripts\\addons');
    expect(versionFolders(['4.2', '5.0', 'cache', '4.2.1', '10.1'])).toEqual(['4.2', '5.0', '10.1']);
  });

  it('does not let a headless run take the one-time "import old settings" offer away', () => {
    expect(safeToSavePreferences({ hasUserPrefs: true, otherVersions: ['4.1'] })).toBe(true);
    expect(safeToSavePreferences({ hasUserPrefs: false, otherVersions: [] })).toBe(true);
    expect(safeToSavePreferences({ hasUserPrefs: false, otherVersions: ['4.1'] })).toBe(false);
  });
});

describe('install script and its result line', () => {
  it('reads the single result line and ignores Blender noise and malformed lines', () => {
    expect(
      parseInstallResult(
        `Blender 4.2\nRead prefs\n${RESULT_PREFIX}{"installed": true, "enabled": true, "already": false}\nBlender quit\n`
      )
    ).toEqual({ installed: true, enabled: true, alreadyEnabled: false });
    expect(parseInstallResult(`${RESULT_PREFIX}{"installed": true, "enabled": false, "error": "x"}`)).toEqual({
      installed: true,
      enabled: false,
      alreadyEnabled: false,
      error: 'x',
    });
    expect(parseInstallResult('no result here')).toBeUndefined();
    expect(parseInstallResult(`${RESULT_PREFIX}not json`)).toBeUndefined();
    expect(parseInstallResult(`${RESULT_PREFIX}"text"`)).toBeUndefined();
    expect(parseInstallResult(`${RESULT_PREFIX}{"error": "${'e'.repeat(500)}"}`)?.error).toHaveLength(200);
  });

  it('checks the pinned hash before and after the copy, has no network or process primitive, and prints the result', () => {
    const script = INSTALL_SCRIPT;
    expect(script.indexOf('does not match the pinned hash')).toBeGreaterThan(0);
    expect(script.indexOf('shutil.copyfile')).toBeGreaterThan(script.indexOf('staged add-on does not match'));
    expect(script.indexOf('installed add-on does not match')).toBeGreaterThan(script.indexOf('shutil.copyfile'));
    expect(script).toContain('bpy.utils.user_resource("SCRIPTS", path="addons", create=True)');
    expect(script).toContain('print("' + RESULT_PREFIX.trim());
    for (const forbidden of [
      'socket',
      'urllib',
      'requests',
      'http',
      'subprocess',
      'os.system',
      'exec(',
      'eval(',
      'import ctypes',
    ]) {
      expect(script, forbidden).not.toContain(forbidden);
    }
  });
});

describe('the shipped add-on and the code that identifies it', () => {
  const root = path.resolve(__dirname, '../../../packages/package-apps/connector-blender');

  it('the vendored file carries the protocol number and name the identity probe expects', async () => {
    const text = await readFile(path.join(root, 'source/addon/blender_mcp.py'), 'utf8');
    expect(text).toContain(`ADDON_PROTOCOL_VERSION = ${ADDON_PROTOCOL_VERSION}\n`);
    expect(text).toContain(`"name": "${ADDON_NAME}"`);
    expect(ADDON_MODULE).toBe('blender_mcp');
  });
});

describe('add-on identity probe', () => {
  const REPLY = {
    status: 'success',
    result: {
      name: ADDON_NAME,
      addon_version: [1, 8],
      protocol_version: ADDON_PROTOCOL_VERSION,
      blender_version: '4.2.3',
    },
  };

  const serve = async (onData: (socket: net.Socket, chunk: Buffer) => void) => {
    const requests: string[] = [];
    const server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        requests.push(chunk.toString('utf8'));
        onData(socket, chunk);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    return {
      port,
      requests,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  };

  it('decides from the reply object: name and protocol must both match', () => {
    expect(identityOfReply(REPLY)).toEqual({ kind: 'ours', blenderVersion: '4.2.3' });
    expect(identityOfReply({ ...REPLY, result: { ...REPLY.result, protocol_version: 12 } })).toEqual({
      kind: 'not-ours',
    });
    expect(identityOfReply({ ...REPLY, result: { ...REPLY.result, name: 'Other' } })).toEqual({ kind: 'not-ours' });
    expect(identityOfReply({ status: 'error', message: 'x' })).toEqual({ kind: 'not-ours' });
    expect(identityOfReply({ status: 'success', result: 'x' })).toEqual({ kind: 'not-ours' });
    expect(identityOfReply(null)).toEqual({ kind: 'not-ours' });
    expect(identityOfReply([REPLY])).toEqual({ kind: 'not-ours' });
  });

  it('sends only the read-only get_addon_info command and accepts a reply split over several chunks', async () => {
    const server = await serve((socket) => {
      const text = JSON.stringify(REPLY);
      socket.write(text.slice(0, 20));
      setTimeout(() => socket.write(text.slice(20)), 20);
    });
    try {
      const result = await probeAddonIdentity(server.port, new AbortController().signal, 2000);
      expect(result).toEqual({ kind: 'ours', blenderVersion: '4.2.3' });
      expect(server.requests).toEqual(['{"type":"get_addon_info","params":{}}']);
    } finally {
      await server.close();
    }
  });

  it('says not-ours for another protocol or for a program that answers with something else', async () => {
    const other = await serve((socket) =>
      socket.write(JSON.stringify({ ...REPLY, result: { ...REPLY.result, protocol_version: 99 } }))
    );
    const http = await serve((socket) => socket.write('HTTP/1.1 400 Bad Request\r\n\r\n'));
    try {
      expect(await probeAddonIdentity(other.port, new AbortController().signal, 1000)).toEqual({ kind: 'not-ours' });
      expect(await probeAddonIdentity(http.port, new AbortController().signal, 150)).toEqual({ kind: 'not-ours' });
    } finally {
      await other.close();
      await http.close();
    }
  });

  it('bounds an endless reply and gives up quietly when nothing answers or the run is cancelled', async () => {
    const flood = await serve((socket) => socket.write('x'.repeat(70 * 1024)));
    const silent = await serve(() => undefined);
    try {
      expect(await probeAddonIdentity(flood.port, new AbortController().signal, 1000)).toEqual({ kind: 'not-ours' });
      expect(await probeAddonIdentity(silent.port, new AbortController().signal, 100)).toEqual({ kind: 'no-answer' });
      const controller = new AbortController();
      const pending = probeAddonIdentity(silent.port, controller.signal, 5000);
      controller.abort();
      expect(await pending).toEqual({ kind: 'no-answer' });
      const aborted = new AbortController();
      aborted.abort();
      expect(await probeAddonIdentity(silent.port, aborted.signal, 100)).toEqual({ kind: 'no-answer' });
    } finally {
      await flood.close();
      await silent.close();
    }
    const closedPort = silent.port;
    expect(await probeAddonIdentity(closedPort, new AbortController().signal, 200)).toEqual({ kind: 'no-answer' });
  });
});

describe('real ports (read-only parts and guards)', () => {
  const ADDON = Buffer.from('add-on bytes');

  const withHome = async (run: (context: { env: NodeJS.ProcessEnv; home: string; base: string }) => Promise<void>) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'tomni-ports-test-'));
    const env: NodeJS.ProcessEnv =
      process.platform === 'win32' ? { APPDATA: home } : { XDG_CONFIG_HOME: path.join(home, 'cfg') };
    const base = blenderConfigBase(process.platform, env, home);
    if (base === undefined) throw new Error('no base');
    try {
      await run({ env, home, base });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };

  it('tells missing, current and different add-on files apart without writing anything', async () => {
    await withHome(async ({ env, home, base }) => {
      const ports = createNodeConnectPorts({ env, home });
      const hash = sha(ADDON);
      const shown = addonsFolder(base, { major: 4, minor: 2 });
      expect(await ports.addonInstallState(hash, '4.2')).toEqual({ state: 'missing', folder: shown });
      expect(await ports.addonInstallState(hash, undefined)).toMatchObject({ state: 'missing' });

      await mkdir(shown, { recursive: true });
      await writeFile(path.join(shown, 'blender_mcp.py'), 'something else');
      expect(await ports.addonInstallState(hash, '4.2')).toEqual({ state: 'different', folder: shown });
      expect(await ports.addonInstallState(hash, undefined)).toMatchObject({ state: 'different' });

      await writeFile(path.join(shown, 'blender_mcp.py'), ADDON);
      expect(await ports.addonInstallState(hash, '4.2')).toEqual({ state: 'current', folder: shown });
      expect(await ports.addonInstallState(hash, undefined)).toMatchObject({ state: 'current' });
      expect(await readFile(path.join(shown, 'blender_mcp.py'))).toEqual(ADDON);
    });
  });

  it('distinguishes the signed Tomni folder add-on from the legacy single-file blender_mcp add-on', async () => {
    await withHome(async ({ env, home, base }) => {
      const ports = createNodeConnectPorts({ env, home });
      const shown = addonsFolder(base, { major: 4, minor: 2 });
      const pinned = sha(ADDON);
      expect(await ports.addonInstallState(pinned, '4.2', 'tomni_bridge')).toEqual({ state: 'missing', folder: shown });
      await mkdir(shown, { recursive: true });
      await writeFile(path.join(shown, 'blender_mcp.py'), ADDON);
      expect(await ports.addonInstallState(pinned, '4.2', 'tomni_bridge')).toEqual({ state: 'missing', folder: shown });
      const tomni = path.join(shown, 'tomni_bridge');
      await mkdir(tomni, { recursive: true });
      await writeFile(path.join(tomni, '__init__.py'), 'different');
      expect(await ports.addonInstallState(pinned, '4.2', 'tomni_bridge')).toEqual({
        state: 'different',
        folder: shown,
      });
      await writeFile(path.join(tomni, '__init__.py'), ADDON);
      expect(await ports.addonInstallState(pinned, '4.2', 'tomni_bridge')).toEqual({ state: 'current', folder: shown });
      expect(await ports.addonInstallState(pinned, '4.2')).toEqual({ state: 'current', folder: shown });
    });
  });

  it('reports unknown when Blender settings cannot be located', async () => {
    const ports = createNodeConnectPorts({ platform: 'win32', env: {}, home: 'C:\\Users\\u' });
    expect(await ports.addonInstallState(sha(ADDON), '4.2')).toEqual({ state: 'unknown', folder: '' });
  });

  it('refuses to run, start or install anything that is not a Blender executable, a uvx fetch or the pinned hash', async () => {
    const ports = createNodeConnectPorts({ tmpdir: os.tmpdir() });
    const signal = new AbortController().signal;
    expect(await ports.blenderVersionText('C:\\Windows\\System32\\calc.exe', signal)).toBeUndefined();
    expect(await ports.blenderVersionText('blender.exe', signal)).toBeUndefined();
    expect(await ports.launchApp('C:\\Windows\\System32\\calc.exe')).toBe(false);
    expect(await ports.launchApp('relative/blender')).toBe(false);
    expect(await ports.warmRunner({ command: 'npx', args: ['x@1.0.0'], fixedEnv: {}, signal })).toBe(false);
    expect(await ports.warmRunner({ command: 'powershell', args: [], fixedEnv: {}, signal })).toBe(false);
    const blender = path.join(os.tmpdir(), 'blender.exe');
    expect(
      await ports.installAndEnable({
        executable: blender,
        addon: ADDON,
        sha256: sha(Buffer.from('another file')),
        module: 'blender_mcp',
        version: { major: 4, minor: 2 },
        signal,
      })
    ).toEqual({ ok: false, stage: 'install', installed: false });
    expect(
      await ports.installAndEnable({
        executable: 'C:\\Windows\\System32\\calc.exe',
        addon: ADDON,
        sha256: sha(ADDON),
        module: 'blender_mcp',
        version: { major: 4, minor: 2 },
        signal,
      })
    ).toEqual({ ok: false, stage: 'install', installed: false });
  });

  it('does not save Blender preferences headlessly for a Blender version that was never opened', async () => {
    await withHome(async ({ env, home, base }) => {
      await mkdir(path.join(base, '4.1', 'config'), { recursive: true });
      await writeFile(path.join(base, '4.1', 'config', 'userpref.blend'), 'prefs');
      const ports = createNodeConnectPorts({ env, home });
      const blender = path.join(home, 'blender.exe');
      const outcome = await ports.installAndEnable({
        executable: blender,
        addon: ADDON,
        sha256: sha(ADDON),
        module: 'blender_mcp',
        version: { major: 4, minor: 2 },
        signal: new AbortController().signal,
      });
      expect(outcome).toEqual({ ok: false, stage: 'enable', installed: false });
    });
  });

  it('checks the loopback port through the shared probe', async () => {
    const ports = createNodeConnectPorts();
    expect((await ports.listener(80)).reachable).toBe(false);
  });
});

describe('connect inputs from the signed package', () => {
  const ADDON = Buffer.from('bl_info = {}\n');
  const adapter = parseAdapterDocument({
    schemaVersion: 1,
    generatedBy: 'user',
    connections: [
      { kind: 'launcher', id: 'blender', title: 'Blender', target: { kind: 'installed', executable: 'blender.exe' } },
      {
        kind: 'mcp',
        id: 'blender-mcp',
        title: 'MCP for Blender',
        command: 'uvx',
        args: ['mcp-for-blender@2.1.9'],
        fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }],
        connector: {
          category: 'connector',
          localPorts: [9876],
          addon: { file: 'source/addon/blender_mcp.py', sha256: sha(ADDON), version: '1.8' },
        },
      },
      { kind: 'mcp', id: 'plain', title: 'Plain', command: 'npx', args: ['-y', 'x'] },
      {
        kind: 'mcp',
        id: 'no-addon',
        title: 'No add-on',
        command: 'uvx',
        args: ['x@1.0.0'],
        connector: { category: 'connector', localPorts: [9000] },
      },
    ],
  });
  const loaded: LoadedPackage = {
    packageId: 'com.tomni.connector.blender',
    packageVersion: '0.1.0',
    packageDirectory: 'C:\\pkg',
    adapter,
    trust: 'signed-store',
  };

  it('hands the connect flow only verified, Main-derived facts and runs nothing', async () => {
    const probe = {
      find: vi.fn(async () => ['C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe']),
      verify: vi.fn(async () => true),
    };
    const readPackageFile = vi.fn(async () => ADDON);
    const commandExists = vi.fn(async () => true);
    const setup = createConnectorSetup({
      loadPackage: async (id) => (id === loaded.packageId ? loaded : undefined),
      isEnabled: async () => false,
      probe,
      linkedExecutable: async () => 'D:\\blender\\blender.exe',
      commandExists,
      readPackageFile,
    });
    const inputs = await setup.connectInputs(loaded.packageId, 'blender-mcp');
    if (typeof inputs === 'string') throw new Error(inputs);
    expect(inputs).toMatchObject({
      command: 'uvx',
      commandFound: true,
      args: ['mcp-for-blender@2.1.9'],
      fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }],
      port: 9876,
      appExecutable: 'blender.exe',
      linkedPath: 'D:\\blender\\blender.exe',
      candidates: ['C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe'],
    });
    expect(readPackageFile).not.toHaveBeenCalled();
    expect(await inputs.readAddon()).toEqual(ADDON);
    expect(readPackageFile).toHaveBeenCalledWith(loaded, 'source/addon/blender_mcp.py');
    expect(commandExists).toHaveBeenCalledWith('uvx');
  });

  it('answers not-found and not-connector, and drops a stale link', async () => {
    const setup = createConnectorSetup({
      loadPackage: async (id) => (id === loaded.packageId ? loaded : undefined),
      isEnabled: async () => false,
      probe: { find: async () => [], verify: async () => false },
      linkedExecutable: async () => 'D:\\gone\\blender.exe',
      commandExists: async () => false,
      readPackageFile: async () => ADDON,
    });
    expect(await setup.connectInputs('missing', 'blender-mcp')).toBe('not-found');
    expect(await setup.connectInputs(loaded.packageId, 'nope')).toBe('not-found');
    expect(await setup.connectInputs(loaded.packageId, 'plain')).toBe('not-connector');
    expect(await setup.connectInputs(loaded.packageId, 'no-addon')).toBe('not-connector');
    const inputs = await setup.connectInputs(loaded.packageId, 'blender-mcp');
    if (typeof inputs === 'string') throw new Error(inputs);
    expect(inputs.linkedPath).toBeUndefined();
    expect(inputs.commandFound).toBe(false);
  });
});
