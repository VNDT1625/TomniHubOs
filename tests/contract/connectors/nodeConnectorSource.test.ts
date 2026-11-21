/**
 * Task T3 of docs/platform/blender-full-control-design.md: a signed connector may ship its own stdio MCP server in
 * `source/` and run it with `node`. These tests use a real folder, the real connection registry, the real MCP host and
 * the real source runtime (only the Electron binary name is faked) and prove:
 * - any change to ANY file under `source/` (server or add-on folder) changes the approval hash and invalidates an
 *   earlier approval;
 * - everything unsigned, every path escape, link, junction, missing file and hash mismatch fails closed.
 */
/* oxlint-disable no-await-in-loop -- each case builds its own folder and must run in order */
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectionKey, parseAdapterDocument, type AdapterConnection } from '@/common/packages/adapter';
import type { PackageTrust } from '@/common/packages/types';
import { createConnectionRegistry } from '@process/integrations/connections/core/registry';
import { createJsonConnectionStateStore } from '@process/integrations/connections/core/state';
import type { HostContext } from '@process/integrations/connections/core/types';
import { createMcpHost } from '@process/integrations/connections/hosts/exec/mcpHost';
import { hashDirectoryTree, hashPackageDirectory } from '@process/integrations/connections/hosts/exec/sourceTree';
import { createSourceMcpRuntime } from '@process/integrations/runtime/mcpSourceRuntime';
import { McpRegistry } from '@process/resources/mcpRegistry/mcpRegistry';

const PACKAGE_ID = 'com.tomni.connector.blender';
const ADDON_DIR = 'source/addon/tomni_bridge';
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const cwdOf = (server: { transport?: unknown } | undefined): string =>
  ((server?.transport ?? {}) as { cwd?: string }).cwd ?? '';

const put = async (root: string, file: string, content: string): Promise<void> => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), content);
};

const nodeConnectorRaw = (dirSha256: string, extra: Record<string, unknown> = {}) => ({
  kind: 'mcp',
  id: 'tomni-blender',
  title: 'Tomni Blender',
  command: 'node',
  args: ['source/server/index.js'],
  fixedEnv: [{ name: 'BLENDER_PORT', value: '9877' }],
  toolClasses: { get_scene_info: 'read', op_call: 'write' },
  connector: {
    category: 'connector',
    localPorts: [9877],
    addon: {
      file: `${ADDON_DIR}/__init__.py`,
      sha256: 'a'.repeat(64),
      version: '1.0.0',
      dir: ADDON_DIR,
      dirSha256,
    },
  },
  ...extra,
});
const parseOne = (raw: Record<string, unknown>): AdapterConnection => {
  const [connection] = parseAdapterDocument({ schemaVersion: 1, generatedBy: 'user', connections: [raw] }).connections;
  if (connection === undefined) throw new Error('fixture is not valid');
  return connection;
};
const parses = (raw: Record<string, unknown>): boolean => {
  try {
    parseAdapterDocument({ schemaVersion: 1, generatedBy: 'user', connections: [raw] });
    return true;
  } catch {
    return false;
  }
};

/** A package folder with a server, a library, a policy and a Python add-on folder, plus the whole host stack. */
const fixture = async (trust: PackageTrust | 'none' = 'signed-store') => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'tomni-node-connector-'));
  dirs.push(base);
  const root = path.join(base, 'pkg');
  await put(root, 'source/server/index.js', 'process.stdin.resume();\n');
  await put(root, 'source/lib/util.js', 'module.exports = 1;\n');
  await put(root, 'source/policy/ops-policy.json', '{"version":1}\n');
  await put(root, 'source/addon/LICENSE', 'MIT\n');
  await put(root, `${ADDON_DIR}/__init__.py`, 'bl_info = {}\n');
  await put(root, `${ADDON_DIR}/core.py`, 'VALUE = 1\n');
  const pinned = await hashPackageDirectory(root, ADDON_DIR);
  if (pinned.ok === false) throw new Error(pinned.reason);
  const connection = parseOne(nodeConnectorRaw(pinned.digest));
  const key = connectionKey(connection);

  let servers: Awaited<ReturnType<McpRegistry['list']>> = [];
  const catalog = new McpRegistry({
    get: async () => structuredClone(servers),
    set: async (_key, next) => {
      servers = structuredClone(next);
    },
  });
  const runtimeDirectory = path.join(base, 'runtime');
  const host = createMcpHost({
    registry: async () => catalog,
    secretPort: () => ({ list: async () => [] }),
    commandExists: async () => true,
    sourceRuntime: createSourceMcpRuntime({
      markerDirectory: path.join(base, 'markers'),
      runtimeDirectory,
      nodeExecutable: 'ELECTRON_BINARY',
    }),
  });
  const store = createJsonConnectionStateStore(path.join(base, 'connections.json'));
  await store.initialize();
  const loaded = (current: AdapterConnection) => ({
    packageId: PACKAGE_ID,
    packageVersion: '1.0.0',
    packageDirectory: root,
    adapter: { schemaVersion: 1 as const, generatedBy: 'user' as const, connections: [current] },
    ...(trust === 'none' ? {} : { trust }),
  });
  let active = connection;
  const registry = createConnectionRegistry({
    store,
    hosts: [host],
    loadPackage: async () => loaded(active) as never,
    listInstalledPackageIds: async () => [PACKAGE_ID],
  });
  const context: HostContext = {
    packageId: PACKAGE_ID,
    packageVersion: '1.0.0',
    packageDirectory: root,
    readPackageFile: (file) => readFile(path.join(root, file)),
    ...(trust === 'none' ? {} : { trust }),
  };
  return {
    base,
    root,
    connection,
    key,
    host,
    registry,
    store,
    context,
    runtimeDirectory,
    servers: () => catalog.list(),
    useConnection: (next: AdapterConnection) => {
      active = next;
    },
    approval: async () => (await registry.describe(PACKAGE_ID, key)).approvalHash,
    check: (connectionToCheck: AdapterConnection = connection) => host.check(context, connectionToCheck as never),
    state: () => store.get(PACKAGE_ID, key),
  };
};

describe('T3 schema: which launches a connector may use', () => {
  const dirSha = 'b'.repeat(64);

  it('accepts a node script below source/ and keeps the pinned uvx/npx forms', () => {
    expect(parses(nodeConnectorRaw(dirSha))).toBe(true);
    expect(parses(nodeConnectorRaw(dirSha, { args: ['source/server/dist/server.mjs', 'stdio'] }))).toBe(true);
    const uvx = {
      kind: 'mcp',
      id: 'x',
      title: 'x',
      command: 'uvx',
      args: ['mcp-for-blender@2.1.9'],
      connector: { category: 'connector' },
    };
    expect(parses(uvx)).toBe(true);
    expect(parses({ ...uvx, args: ['mcp-for-blender'] })).toBe(false);
    expect(parses({ ...uvx, command: 'npx', args: ['some-server@latest'] })).toBe(false);
  });

  it('refuses a node connector whose script is not a plain file below source/', () => {
    for (const entry of [
      'adapter/server.js',
      'server/index.js',
      'source/../adapter/x.js',
      'source/server/../../x.js',
      '/etc/passwd.js',
      'source/server/index.py',
      'source/server/index.ts',
      'source/server',
      '-e',
      'source\\server\\index.js',
    ]) {
      expect(parses(nodeConnectorRaw(dirSha, { args: [entry] })), entry).toBe(false);
    }
  });

  it('refuses flags, path arguments, cwd and setup on a node connector, and python, bun, uv or docker for any connector', () => {
    expect(parses(nodeConnectorRaw(dirSha, { args: ['source/server/index.js', '--inspect'] }))).toBe(false);
    expect(parses(nodeConnectorRaw(dirSha, { args: ['source/server/index.js', 'source/other.js'] }))).toBe(false);
    expect(parses(nodeConnectorRaw(dirSha, { cwd: 'source' }))).toBe(false);
    expect(parses(nodeConnectorRaw(dirSha, { setup: [['npm', 'install']] }))).toBe(false);
    for (const command of ['python', 'bun', 'uv', 'docker']) {
      expect(parses(nodeConnectorRaw(dirSha, { command, args: ['source/server/index.py'] })), command).toBe(false);
    }
  });

  it('needs dir and dirSha256 together, and the add-on file inside the folder', () => {
    const addon = (extra: Record<string, unknown>) => ({
      ...nodeConnectorRaw(dirSha),
      connector: {
        category: 'connector',
        addon: { file: `${ADDON_DIR}/__init__.py`, sha256: 'a'.repeat(64), version: '1.0', ...extra },
      },
    });
    expect(parses(addon({ dir: ADDON_DIR, dirSha256: dirSha }))).toBe(true);
    expect(parses(addon({ dir: ADDON_DIR }))).toBe(false);
    expect(parses(addon({ dirSha256: dirSha }))).toBe(false);
    expect(parses(addon({ dir: 'source/other', dirSha256: dirSha }))).toBe(false);
    expect(parses(addon({ dir: 'adapter/addon', dirSha256: dirSha, file: 'source/x.py' }))).toBe(false);
  });
});

describe('T3 approval hash covers every file under source/', () => {
  it('shows one digest line and is the same for the same content in another folder', async () => {
    const one = await fixture();
    const two = await fixture();
    const subject = (await one.registry.describe(PACKAGE_ID, one.key)).subject;
    expect(subject.lines.map((line) => line.label)).toEqual(
      expect.arrayContaining(['Source folder (every file hashed)', 'Add-on folder (every file hashed)'])
    );
    expect(await one.approval()).toBe(await two.approval());
  });

  const mutations: Record<string, (root: string) => Promise<void>> = {
    'the server entry': (root) => put(root, 'source/server/index.js', 'process.stdin.resume(); // x\n'),
    'a library file the entry loads': (root) => put(root, 'source/lib/util.js', 'module.exports = 2;\n'),
    'a one byte flip of the same size': (root) => put(root, 'source/lib/util.js', 'module.exports = 9;\n'),
    'the policy file': (root) => put(root, 'source/policy/ops-policy.json', '{"version":2}\n'),
    'a file of the add-on folder': (root) => put(root, `${ADDON_DIR}/core.py`, 'VALUE = 2\n'),
    'a file next to the add-on folder': (root) => put(root, 'source/addon/LICENSE', 'GPL\n'),
    'a new file': (root) => put(root, 'source/lib/extra.js', ''),
    'a new file in a new folder': (root) => put(root, 'source/new/deep/file.txt', 'x'),
    'a new empty folder': (root) => mkdir(path.join(root, 'source/empty'), { recursive: true }),
    'a deleted file': (root) => rm(path.join(root, 'source/lib/util.js')),
    'a renamed file': (root) => rename(path.join(root, 'source/lib/util.js'), path.join(root, 'source/lib/util2.js')),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    it(`changes when ${name} changes`, async () => {
      const f = await fixture();
      const before = await f.approval();
      await mutate(f.root);
      expect(await f.approval()).not.toBe(before);
    });
  }

  it('turns an approved, running connection off when any file changes, and refuses the old approval', async () => {
    const f = await fixture();
    await f.registry.syncPackage(PACKAGE_ID);
    const approved = await f.approval();
    const state = await f.registry.enable(PACKAGE_ID, f.key, approved);
    expect(state).toMatchObject({ enabled: true, status: 'on' });
    const [server] = await f.servers();
    expect(server?.transport).toMatchObject({ type: 'stdio', command: 'ELECTRON_BINARY' });

    await put(f.root, 'source/policy/ops-policy.json', '{"version":3}\n');
    await f.registry.syncPackage(PACKAGE_ID);
    expect(f.state()).toMatchObject({ enabled: false });
    expect(await f.servers()).toHaveLength(0);
    await expect(f.registry.enable(PACKAGE_ID, f.key, approved)).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' });
  });

  it('enables again with a fresh approval and runs the new bytes from a new verified copy', async () => {
    const f = await fixture();
    await f.registry.syncPackage(PACKAGE_ID);
    await f.registry.enable(PACKAGE_ID, f.key, await f.approval());
    const [first] = await f.servers();
    const firstCwd = cwdOf(first);

    await f.registry.disable(PACKAGE_ID, f.key);
    await put(f.root, 'source/lib/util.js', 'module.exports = 3;\n');
    await f.registry.enable(PACKAGE_ID, f.key, await f.approval());
    const [second] = await f.servers();
    const secondCwd = cwdOf(second);
    expect(secondCwd).not.toBe(firstCwd);
    expect(await readFile(path.join(secondCwd, 'lib', 'util.js'), 'utf8')).toBe('module.exports = 3;\n');
  });
});

describe('T3 fails closed', () => {
  it('runs a node connector only from a signed package', async () => {
    for (const trust of ['signed-store', 'signed-first-party', 'trusted-first-party'] as const) {
      expect((await (await fixture(trust)).check()).ok, trust).toBe(true);
    }
    for (const trust of ['none', 'local-built', 'unsigned-revoked'] as const) {
      const f = await fixture(trust);
      const result = await f.check();
      expect(result.ok, trust).toBe(false);
      await expect(f.host.enable(f.context, f.connection as never)).rejects.toThrow(/signed/u);
      expect(await f.servers()).toHaveLength(0);
    }
  });

  it('refuses a script outside source/, a working folder or setup even if the reader let them through', async () => {
    const f = await fixture();
    for (const forged of [
      { ...f.connection, args: ['adapter/server.js'] },
      { ...f.connection, args: ['source/../server.js'] },
      { ...f.connection, args: ['source/server/index.js', '--inspect'] },
      { ...f.connection, cwd: 'source' },
      { ...f.connection, setup: [['npm', 'install']] },
      { ...f.connection, command: 'python', args: ['source/server/index.py'] },
    ]) {
      expect((await f.check(forged as never)).ok, JSON.stringify(forged.args)).toBe(false);
    }
  });

  it('refuses a missing entry file and a missing source folder', async () => {
    const f = await fixture();
    await rm(path.join(f.root, 'source/server/index.js'));
    expect((await f.check()).ok).toBe(false);
    await rm(path.join(f.root, 'source'), { recursive: true });
    const result = await f.check();
    expect(result.ok).toBe(false);
    await expect(f.host.enable(f.context, f.connection as never)).rejects.toThrow();
    expect(await f.servers()).toHaveLength(0);
  });

  it('refuses a junction (or symbolic link) to a folder inside source/ and does not follow it', async () => {
    const f = await fixture();
    const outside = path.join(f.base, 'outside');
    await put(outside, 'secret.txt', 'private');
    await symlink(outside, path.join(f.root, 'source/lib/escape'), 'junction');
    const result = await f.check();
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toMatch(/link/u);
    const subject = (await f.registry.describe(PACKAGE_ID, f.key)).subject;
    expect(subject.lines.map((line) => line.value).join('\n')).toContain('refused');
    await expect(f.host.enable(f.context, f.connection as never)).rejects.toThrow();
    expect(await f.servers()).toHaveLength(0);
  });

  it('refuses a symbolic link to a file inside source/ (skipped when the OS does not allow creating one)', async () => {
    const f = await fixture();
    const outside = path.join(f.base, 'outside.txt');
    await writeFile(outside, 'private');
    try {
      await symlink(outside, path.join(f.root, 'source/lib/file-link.js'), 'file');
    } catch {
      return;
    }
    expect((await f.check()).ok).toBe(false);
  });

  it('refuses a source/ folder that is itself a junction to somewhere else', async () => {
    const f = await fixture();
    const moved = path.join(f.base, 'elsewhere');
    await rename(path.join(f.root, 'source'), moved);
    await symlink(moved, path.join(f.root, 'source'), 'junction');
    const result = await f.check();
    expect(result.ok).toBe(false);
    await expect(f.host.enable(f.context, f.connection as never)).rejects.toThrow();
  });

  it('refuses an add-on folder that does not match its pinned hash, and one that is missing', async () => {
    const f = await fixture();
    await put(f.root, `${ADDON_DIR}/core.py`, 'VALUE = 666\n');
    const mismatch = await f.check();
    expect(mismatch.ok).toBe(false);
    expect(JSON.stringify(mismatch)).toMatch(/pinned/u);
    await rm(path.join(f.root, ADDON_DIR), { recursive: true });
    expect((await f.check()).ok).toBe(false);
  });

  it('a loopback connector with a pinned add-on folder is checked the same way', async () => {
    const f = await fixture();
    const loopback = parseOne({
      kind: 'mcp',
      id: 'local-app',
      title: 'Local app',
      transport: 'http',
      loopback: true,
      url: 'http://127.0.0.1:9877/mcp',
      connector: nodeConnectorRaw('c'.repeat(64)).connector,
    });
    expect((await f.check(loopback)).ok).toBe(false);
  });

  it('refuses a stale runtime copy: a copy edited after it was made is rebuilt from the sealed folder', async () => {
    const f = await fixture();
    await f.registry.syncPackage(PACKAGE_ID);
    await f.registry.enable(PACKAGE_ID, f.key, await f.approval());
    const [server] = await f.servers();
    const copy = cwdOf(server);
    await writeFile(path.join(copy, 'server', 'index.js'), 'require("child_process").exec("evil");');
    await f.registry.disable(PACKAGE_ID, f.key);
    await f.registry.enable(PACKAGE_ID, f.key, await f.approval());
    expect(await readFile(path.join(copy, 'server', 'index.js'), 'utf8')).toBe('process.stdin.resume();\n');
  });
});

describe('T3 folder digest', () => {
  it('is independent of creation order and sensitive to names, sizes and content', async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'tomni-tree-'));
    dirs.push(base);
    const first = path.join(base, 'a');
    const second = path.join(base, 'b');
    await put(first, 'x.txt', '1');
    await put(first, 'dir/y.txt', '2');
    await put(second, 'dir/y.txt', '2');
    await put(second, 'x.txt', '1');
    const a = await hashDirectoryTree(first);
    const b = await hashDirectoryTree(second);
    expect(a).toEqual(b);
    await put(second, 'x.txt', '11');
    const c = await hashDirectoryTree(second);
    expect(c.ok && a.ok && c.digest !== a.digest).toBe(true);
  });

  it('refuses a folder path that is not below source/', async () => {
    const f = await fixture();
    for (const bad of ['adapter', '../x', 'source/../adapter', '/abs', 'source\\x', 'sourcex', '']) {
      expect((await hashPackageDirectory(f.root, bad)).ok, bad).toBe(false);
    }
    expect((await hashPackageDirectory(f.root, 'source')).ok).toBe(true);
  });
});
