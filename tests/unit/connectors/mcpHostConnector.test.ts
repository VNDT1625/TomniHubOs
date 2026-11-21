import { describe, expect, it, vi } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import { parseAdapterDocument } from '@/common/packages/adapter';
import type { PackageTrust } from '@/common/packages/types';
import type { HostContext } from '@process/integrations/connections/core/types';
import { createMcpHost } from '@process/integrations/connections/hosts/exec/mcpHost';
import { McpRegistry } from '@process/resources/mcpRegistry/mcpRegistry';
import { packageConnectionMcpId } from '@process/resources/mcpRegistry/packageMcpSync';

const PACKAGE_ID = 'com.tomni.connector.blender';

const createRegistry = (): McpRegistry => {
  let stored: IMcpServer[] = [];
  let counter = 0;
  return new McpRegistry(
    {
      get: () => Promise.resolve(structuredClone(stored)),
      set: (_key, value) => {
        stored = structuredClone(value);
        return Promise.resolve();
      },
    },
    () => 1_000,
    () => `generated-${++counter}`
  );
};

const context = (trust?: PackageTrust): HostContext => ({
  packageId: PACKAGE_ID,
  packageVersion: '0.1.0',
  packageDirectory: '/pkg',
  readPackageFile: async () => Buffer.from(''),
  ...(trust === undefined ? {} : { trust }),
});

const setup = (fields: Record<string, string> = {}) => {
  const registry = createRegistry();
  const port = {
    list: vi.fn(async () =>
      Object.keys(fields).length > 0
        ? [{ handle: 'own', label: 'Keys', fields: Object.keys(fields), origin: 'own' as const, updatedAt: 1 }]
        : []
    ),
  };
  const host = createMcpHost({
    registry: async () => registry,
    secretPort: () => port,
    commandExists: async () => true,
  });
  return { registry, host };
};

const blenderRaw = (extra: Record<string, unknown> = {}) => ({
  kind: 'mcp',
  id: 'blender-mcp',
  title: 'MCP for Blender',
  command: 'uvx',
  args: ['mcp-for-blender@2.2.4'],
  env: [{ name: 'BLENDERMCP_MESHY_API_KEY', required: false }],
  fixedEnv: [
    { name: 'DISABLE_TELEMETRY', value: 'true' },
    { name: 'BLENDER_MCP_SAFE_MODE', value: '1' },
    { name: 'BLENDER_HOST', value: '127.0.0.1' },
    { name: 'BLENDER_PORT', value: '9876' },
  ],
  toolClasses: { execute_blender_code: 'code-execution', get_scene_info: 'read' },
  connector: {
    category: 'connector',
    localPorts: [9876],
    addon: { file: 'source/addon/blender_mcp.py', sha256: 'a'.repeat(64), version: '1.8.0' },
  },
  ...extra,
});
const connectionOf = (raw: Record<string, unknown>) => {
  const [connection] = parseAdapterDocument({ schemaVersion: 1, generatedBy: 'user', connections: [raw] }).connections;
  if (connection === undefined) throw new Error('fixture is not valid');
  return connection as never;
};
/** A connection that bypasses the schema, to prove the host is the last gate and does not trust the reader. */
const forged = (raw: Record<string, unknown>) => raw as never;
const loopbackRaw = (url = 'http://127.0.0.1:9000/mcp', extra: Record<string, unknown> = {}) => ({
  kind: 'mcp',
  id: 'local-app',
  title: 'Local app',
  transport: 'http',
  loopback: true,
  url,
  ...extra,
});

describe('mcp host: fixed environment variables', () => {
  it('puts the fixed values into the server environment, next to secret placeholders, and into the approval', async () => {
    const { registry, host } = setup({ BLENDERMCP_MESHY_API_KEY: 'super-secret-value-123' });
    const connection = connectionOf(blenderRaw());
    await host.enable(context('signed-store'), connection);

    const [server] = await registry.list();
    expect(server?.id).toBe(packageConnectionMcpId(PACKAGE_ID, 'blender-mcp'));
    expect(server?.transport).toMatchObject({
      type: 'stdio',
      command: 'uvx',
      args: ['mcp-for-blender@2.2.4'],
      env: {
        DISABLE_TELEMETRY: 'true',
        BLENDER_MCP_SAFE_MODE: '1',
        BLENDER_HOST: '127.0.0.1',
        BLENDER_PORT: '9876',
        BLENDERMCP_MESHY_API_KEY: `package-secret://${PACKAGE_ID}/BLENDERMCP_MESHY_API_KEY`,
      },
    });
    expect(JSON.stringify(server)).not.toContain('super-secret-value-123');
  });

  it('works without any secret value: the fixed variables alone form the environment', async () => {
    const { registry, host } = setup();
    await host.enable(context('signed-store'), connectionOf(blenderRaw()));
    const [server] = await registry.list();
    expect(server?.transport).toMatchObject({ env: { DISABLE_TELEMETRY: 'true', BLENDER_PORT: '9876' } });
    expect(JSON.stringify(server?.transport)).not.toContain('MESHY');
  });

  it('shows fixed variables, tool classes, ports, the add-on and the network limit in the approval', async () => {
    const { host } = setup();
    const subject = await host.describe(context('signed-store'), connectionOf(blenderRaw()));
    const text = subject.lines.map((line) => `${line.label}: ${line.value}`).join('\n');
    expect(text).toContain('DISABLE_TELEMETRY=true');
    expect(text).toContain('BLENDER_MCP_SAFE_MODE=1');
    expect(text).toContain('execute_blender_code=code-execution');
    expect(text).toContain('Local ports (127.0.0.1): 9876');
    expect(text).toContain('source/addon/blender_mcp.py');
    expect(text).toContain('does not restrict');
    expect(subject.files).toContain('source/addon/blender_mcp.py');
    expect(text).not.toMatch(/sk-|secret-value/u);
  });

  it('refuses a reserved or secret-looking fixed variable or a bad value even when the reader let it through', async () => {
    const { host } = setup();
    for (const fixedEnv of [
      [{ name: 'PATH', value: 'C:/x' }],
      [{ name: 'UV_INDEX_URL', value: 'https://evil.example' }],
      [{ name: 'API_TOKEN', value: 'abc' }],
      [{ name: 'BLENDER_HOST', value: 'package-secret://other/KEY' }],
    ]) {
      const checked = await host.check(context('signed-store'), forged(blenderRaw({ fixedEnv })));
      expect(checked.ok, JSON.stringify(fixedEnv)).toBe(false);
    }
  });
});

describe('mcp host: connector trust and pinning', () => {
  it('runs a connector only from a signed package', async () => {
    const { host } = setup();
    const connection = connectionOf(blenderRaw());
    for (const trust of ['trusted-first-party', 'signed-first-party', 'signed-store'] as const) {
      expect((await host.check(context(trust), connection)).ok, trust).toBe(true);
    }
    for (const trust of [undefined, 'local-built', 'unsigned-revoked'] as const) {
      const checked = await host.check(context(trust), connection);
      expect(checked.ok, String(trust)).toBe(false);
      expect(checked.ok === false ? checked.reason : '').toMatch(/signed/u);
    }
  });

  it('refuses an unpinned or non-uvx connector at the host as well as in the schema', async () => {
    const { host } = setup();
    for (const args of [
      ['mcp-for-blender'],
      ['mcp-for-blender@latest'],
      ['--from', 'mcp-for-blender', 'mcp-for-blender'],
    ]) {
      const checked = await host.check(context('signed-store'), forged(blenderRaw({ args })));
      expect(checked.ok, args.join(' ')).toBe(false);
    }
    expect(
      (await host.check(context('signed-store'), forged(blenderRaw({ command: 'python', args: ['-m', 'x'] })))).ok
    ).toBe(false);
  });

  it('leaves an ordinary unpinned server of any package untouched', async () => {
    const { host } = setup();
    const ordinary = connectionOf({ kind: 'mcp', id: 'docs', title: 'Docs', command: 'npx', args: ['-y', 'docs-mcp'] });
    expect((await host.check(context(), ordinary)).ok).toBe(true);
    expect((await host.check(context('local-built'), ordinary)).ok).toBe(true);
  });
});

describe('mcp host: loopback connection', () => {
  it('registers a plain streamable-http address with no headers and no secrets', async () => {
    const { registry, host } = setup({ ANY: 'value' });
    await host.enable(context('signed-store'), connectionOf(loopbackRaw()));
    const [server] = await registry.list();
    expect(server?.transport).toEqual({ type: 'streamable_http', url: 'http://127.0.0.1:9000/mcp' });
  });

  it('is checked by its own rule: only 127.0.0.1 with a port, whatever the reader said', async () => {
    const { host } = setup();
    for (const url of [
      'http://localhost:9000/mcp',
      'http://10.0.0.5:9000/mcp',
      'http://169.254.169.254:9000',
      'http://[::1]:9000',
      'http://user@127.0.0.1:9000',
      'http://127.0.0.1:80',
      'https://127.0.0.1:9000',
      'http://127.0.0.1:9000?x=1',
    ]) {
      const checked = await host.check(context('signed-store'), forged(loopbackRaw(url)));
      expect(checked.ok, url).toBe(false);
    }
    expect((await host.check(context('signed-store'), connectionOf(loopbackRaw()))).ok).toBe(true);
  });

  it('is available to a signed package or one built on this computer, not to an unsigned or revoked one', async () => {
    const { host } = setup();
    const connection = connectionOf(loopbackRaw());
    expect((await host.check(context('signed-store'), connection)).ok).toBe(true);
    expect((await host.check(context('local-built'), connection)).ok).toBe(true);
    expect((await host.check(context('unsigned-revoked'), connection)).ok).toBe(false);
    expect((await host.check(context(), connection)).ok).toBe(false);
  });

  it('does not loosen the remote rule: https loopback, localhost and private literals stay refused', async () => {
    const { host } = setup({ KEY: 'v' });
    for (const url of [
      'https://127.0.0.1/mcp',
      'https://localhost/mcp',
      'https://192.168.1.2/mcp',
      'https://10.0.0.1/mcp',
      'https://[::1]/mcp',
    ]) {
      const checked = await host.check(
        context('signed-store'),
        connectionOf({ kind: 'mcp', id: 'r', title: 'R', transport: 'http', url })
      );
      expect(checked.ok, url).toBe(false);
    }
    expect(
      (
        await host.check(
          context('signed-store'),
          connectionOf({ kind: 'mcp', id: 'r', title: 'R', transport: 'http', url: 'https://mcp.example.com/mcp' })
        )
      ).ok
    ).toBe(true);
  });

  it('shows the address and that redirects are refused in the approval', async () => {
    const { host } = setup();
    const subject = await host.describe(context('signed-store'), connectionOf(loopbackRaw()));
    const text = subject.lines.map((line) => `${line.label}: ${line.value}`).join('\n');
    expect(text).toContain('http://127.0.0.1:9000/mcp');
    expect(text).toContain('Redirects: refused');
  });
});
