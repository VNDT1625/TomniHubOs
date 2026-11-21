import { createHash } from 'node:crypto';
import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { parseAdapterDocument } from '@/common/packages/adapter';
import { MAX_ADDON_BYTES, sha256Hex, verifyAddonFile } from '@process/connectors/addonIntegrity';
import { isProbePort, probeLoopbackListener, tcpProbe } from '@process/connectors/loopbackProbe';
import { createConnectorSetup, createVersionedFolderCandidates } from '@process/connectors/setup';
import type { LoadedPackage } from '@process/integrations/connections/core/registry';

const ADDON = Buffer.from('bl_info = {"name": "MCP for Blender"}\n');
const HASH = createHash('sha256').update(ADDON).digest('hex');
const addon = { file: 'source/addon/blender_mcp.py', sha256: HASH, version: '1.8.0' };

describe('add-on hash check', () => {
  it('accepts the exact bytes and reports the hash', async () => {
    expect(await verifyAddonFile(async () => ADDON, addon)).toEqual({
      ok: true,
      sha256: HASH,
      bytes: ADDON.byteLength,
    });
    expect(sha256Hex(ADDON)).toBe(HASH);
  });

  it('refuses changed bytes, a missing file, an oversized file and an unpinned hash', async () => {
    expect(await verifyAddonFile(async () => Buffer.from('tampered'), addon)).toEqual({
      ok: false,
      code: 'hash-mismatch',
    });
    expect(
      await verifyAddonFile(async () => {
        throw new Error('ENOENT');
      }, addon)
    ).toEqual({ ok: false, code: 'missing' });
    expect(await verifyAddonFile(async () => Buffer.alloc(MAX_ADDON_BYTES + 1), addon)).toEqual({
      ok: false,
      code: 'too-large',
    });
    const read = vi.fn(async () => ADDON);
    expect(await verifyAddonFile(read, { ...addon, sha256: '0'.repeat(64) })).toEqual({
      ok: false,
      code: 'not-pinned',
    });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('loopback listener probe', () => {
  it('reports a closed port without touching other addresses', async () => {
    const probe = vi.fn(async () => false);
    expect(await probeLoopbackListener(9876, { probe, externalAddresses: () => ['192.168.1.20'] })).toEqual({
      port: 9876,
      reachable: false,
      exposedOn: [],
      identity: 'unchecked',
    });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith('127.0.0.1', 9876, expect.any(Number));
  });

  it('flags a port that also answers on a network address, and says identity is not checked', async () => {
    const probe = vi.fn(async (host: string) => host === '127.0.0.1' || host === '192.168.1.20');
    const report = await probeLoopbackListener(9876, { probe, externalAddresses: () => ['192.168.1.20', '10.0.0.4'] });
    expect(report).toMatchObject({ reachable: true, exposedOn: ['192.168.1.20'], identity: 'unchecked' });
  });

  it('is loopback only when the port answers on 127.0.0.1 alone', async () => {
    const probe = vi.fn(async (host: string) => host === '127.0.0.1');
    expect(await probeLoopbackListener(9876, { probe, externalAddresses: () => ['192.168.1.20'] })).toMatchObject({
      reachable: true,
      exposedOn: [],
    });
  });

  it('refuses a port outside 1024 to 65535 without connecting', async () => {
    const probe = vi.fn(async () => true);
    for (const port of [0, 80, 1023, 65536, 1.5, Number.NaN]) {
      expect(isProbePort(port)).toBe(false);
      expect((await probeLoopbackListener(port, { probe })).reachable).toBe(false);
    }
    expect(probe).not.toHaveBeenCalled();
  });

  it('connects to a real listener on loopback and sends nothing', async () => {
    const received: Buffer[] = [];
    const server = net.createServer((socket) => {
      socket.on('data', (chunk) => received.push(chunk));
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      expect(await tcpProbe('127.0.0.1', port, 500)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(received).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(await tcpProbe('127.0.0.1', port, 300)).toBe(false);
  });
});

describe('versioned app folder candidates', () => {
  it('lists <ProgramFiles>\\Blender Foundation\\<version>\\blender.exe on Windows only, read only', async () => {
    const list = vi.fn(async (_folder: string) => ['Blender 4.2', 'Blender 5.0']);
    const find = createVersionedFolderCandidates(
      { ProgramFiles: 'C:\\Program Files', ProgramW6432: 'C:\\Program Files' },
      'win32',
      'Blender Foundation',
      list
    );
    expect(await find('blender.exe')).toEqual([
      'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
      'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(
      await createVersionedFolderCandidates({ ProgramFiles: '/usr' }, 'linux', 'Blender Foundation', list)('blender')
    ).toEqual([]);
    expect(
      await createVersionedFolderCandidates({ ProgramFiles: 'relative' }, 'win32', 'x', list)('blender.exe')
    ).toEqual([]);
  });
});

describe('guided setup status', () => {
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
        args: ['mcp-for-blender@2.2.4'],
        fixedEnv: [
          { name: 'DISABLE_TELEMETRY', value: 'true' },
          { name: 'BLENDER_PORT', value: '9876' },
        ],
        toolClasses: { execute_blender_code: 'code-execution' },
        connector: { category: 'connector', localPorts: [9876], addon },
      },
      { kind: 'mcp', id: 'plain', title: 'Plain', command: 'npx', args: ['-y', 'x'] },
    ],
  });
  const loaded: LoadedPackage = {
    packageId: 'com.tomni.connector.blender',
    packageVersion: '0.1.0',
    packageDirectory: 'C:\\pkg',
    adapter,
    trust: 'signed-store',
  };
  const build = (overrides: Partial<Parameters<typeof createConnectorSetup>[0]> = {}) => {
    const probe = {
      find: vi.fn(async () => ['C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe']),
      verify: vi.fn(async () => true),
    };
    const loopback = vi.fn(async (port: number) => ({
      port,
      reachable: true,
      exposedOn: [],
      identity: 'unchecked' as const,
    }));
    const setup = createConnectorSetup({
      loadPackage: async (id) => (id === loaded.packageId ? loaded : undefined),
      isEnabled: async () => false,
      probe,
      linkedExecutable: async () => undefined,
      commandExists: async () => true,
      readPackageFile: async () => ADDON,
      loopback,
      ...overrides,
    });
    return { setup, probe, loopback };
  };

  it('shows the exact command, fixed variables and port, and what the person still has to do', async () => {
    const { setup, loopback } = build();
    const status = await setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    if (typeof status === 'string') throw new Error(status);
    expect(status.command).toBe('uvx mcp-for-blender@2.2.4');
    expect(status.fixedEnv).toEqual([
      { name: 'DISABLE_TELEMETRY', value: 'true' },
      { name: 'BLENDER_PORT', value: '9876' },
    ]);
    expect(status.localPort).toBe(9876);
    expect(status.hasCodeExecution).toBe(true);
    expect(status.appCandidates).toHaveLength(1);
    expect(status.appLinked).toBe(false);
    expect(status.addon).toMatchObject({ check: 'ok', path: 'source/addon/blender_mcp.py', version: '1.8.0' });
    const steps = Object.fromEntries(status.steps.map((step) => [step.id, step]));
    expect(steps['detect-app']).toMatchObject({ state: 'todo', code: 'app-found-link-needed' });
    expect(steps['check-runner']).toMatchObject({ state: 'done' });
    expect(steps['install-addon']).toMatchObject({ state: 'unknown', code: 'addon-verified-install-needed' });
    expect(steps['start-server']).toMatchObject({ state: 'unknown' });
    expect(loopback).not.toHaveBeenCalled();
  });

  it('probes the loopback port only when asked and marks the server started', async () => {
    const { setup, loopback } = build({ isEnabled: async () => true });
    const status = await setup.status(loaded.packageId, 'blender-mcp', { probe: true });
    if (typeof status === 'string') throw new Error(status);
    expect(loopback).toHaveBeenCalledWith(9876);
    expect(status.loopback).toEqual({ reachable: true, exposedOnNetwork: false });
    expect(status.steps.find((step) => step.id === 'start-server')).toMatchObject({ state: 'done' });
    expect(status.steps.find((step) => step.id === 'verify')).toMatchObject({ code: 'identity-unchecked' });
    expect(status.enabled).toBe(true);
  });

  it('warns when the port answers on the network, and when the server is not started', async () => {
    const exposed = build({
      loopback: async (port) => ({ port, reachable: true, exposedOn: ['10.0.0.4'], identity: 'unchecked' }),
    });
    const status = await exposed.setup.status(loaded.packageId, 'blender-mcp', { probe: true });
    if (typeof status === 'string') throw new Error(status);
    expect(status.loopback).toEqual({ reachable: true, exposedOnNetwork: true });

    const closed = build({
      loopback: async (port) => ({ port, reachable: false, exposedOn: [], identity: 'unchecked' }),
    });
    const down = await closed.setup.status(loaded.packageId, 'blender-mcp', { probe: true });
    if (typeof down === 'string') throw new Error(down);
    expect(down.steps.find((step) => step.id === 'start-server')).toMatchObject({ state: 'todo', code: 'port-closed' });
  });

  it('blocks the add-on step on a changed or missing file and a missing runner is reported', async () => {
    const tampered = build({ readPackageFile: async () => Buffer.from('tampered'), commandExists: async () => false });
    const status = await tampered.setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    if (typeof status === 'string') throw new Error(status);
    expect(status.addon?.check).toBe('hash-mismatch');
    expect(status.steps.find((step) => step.id === 'install-addon')).toMatchObject({
      state: 'blocked',
      code: 'addon-hash-mismatch',
    });
    expect(status.steps.find((step) => step.id === 'check-runner')).toMatchObject({ code: 'runner-missing' });
    const missing = build({
      readPackageFile: async () => {
        throw new Error('ENOENT');
      },
    });
    const gone = await missing.setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    if (typeof gone === 'string') throw new Error(gone);
    expect(gone.addon?.check).toBe('missing');
  });

  it('marks the app linked only when the stored executable still verifies', async () => {
    const linked = build({ linkedExecutable: async () => 'C:\\Blender\\blender.exe' });
    const ok = await linked.setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    if (typeof ok === 'string') throw new Error(ok);
    expect(ok.appLinked).toBe(true);
    const stale = build({ linkedExecutable: async () => 'C:\\Blender\\blender.exe' });
    stale.probe.verify.mockImplementation(async (_name: string, candidate: string) =>
      candidate.includes('Program Files')
    );
    const no = await stale.setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    if (typeof no === 'string') throw new Error(no);
    expect(no.appLinked).toBe(false);
  });

  it('answers not-found and not-connector, and never reveals a path outside the package', async () => {
    const { setup } = build();
    expect(await setup.status('missing.pkg', 'blender-mcp', { probe: false })).toBe('not-found');
    expect(await setup.status(loaded.packageId, 'nope', { probe: false })).toBe('not-found');
    expect(await setup.status(loaded.packageId, 'plain', { probe: false })).toBe('not-connector');
    expect(await setup.addonPath(loaded.packageId, 'plain')).toBeUndefined();
    expect(await setup.addonPath(loaded.packageId, 'blender-mcp')).toMatch(/blender_mcp\.py$/u);
  });

  it('never starts anything: the probe and file reads are the only ports it can call', async () => {
    const { setup, probe } = build();
    await setup.status(loaded.packageId, 'blender-mcp', { probe: false });
    expect(Object.keys(probe).toSorted()).toEqual(['find', 'verify']);
  });
});
