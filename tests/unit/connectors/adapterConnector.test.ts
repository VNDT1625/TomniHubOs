import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fixedEnvNameProblem,
  isFixedEnvValue,
  isLoopbackMcpUrl,
  loopbackMcpPort,
  loopbackMcpProblem,
  parseAdapterDocument,
  readAdapterDocument,
  unpinnedLaunchProblem,
  type AdapterConnection,
  type ConnectorAddon,
} from '@/common/packages/adapter';
import { packageManifestSchema } from '@/common/packages/manifest';
import { MAX_ADDON_BYTES, sha256Hex, verifyAddonFile } from '@process/connectors/addonIntegrity';
import { computeApprovalHash } from '@process/integrations/connections/core/approval';

const document = (...connections: unknown[]) => ({ schemaVersion: 1, generatedBy: 'user', connections });
const uvx = (extra: Record<string, unknown> = {}) => ({
  kind: 'mcp',
  id: 'blender-mcp',
  title: 'Blender',
  command: 'uvx',
  args: ['mcp-for-blender@2.2.4'],
  ...extra,
});
const loopback = (url: string, extra: Record<string, unknown> = {}) => ({
  kind: 'mcp',
  id: 'local-app',
  title: 'Local app',
  transport: 'http',
  loopback: true,
  url,
  ...extra,
});
const parses = (...connections: unknown[]): boolean => parseAdapterDocument(document(...connections)) !== undefined;
const throwsOn = (...connections: unknown[]): boolean => {
  try {
    parseAdapterDocument(document(...connections));
    return false;
  } catch {
    return true;
  }
};

describe('fixed environment variables of an mcp connection', () => {
  it('accepts literal, non-secret settings and keeps old documents valid', () => {
    expect(parses(uvx())).toBe(true);
    expect(
      parses(
        uvx({
          fixedEnv: [
            { name: 'DISABLE_TELEMETRY', value: 'true' },
            { name: 'BLENDER_HOST', value: '127.0.0.1' },
            { name: 'BLENDER_PORT', value: '9876' },
          ],
        })
      )
    ).toBe(true);
  });

  it('refuses names that change how a program is found, loaded, routed or trusted', () => {
    for (const name of [
      'PATH',
      'NODE_OPTIONS',
      'LD_PRELOAD',
      'UV_INDEX_URL',
      'PIP_INDEX_URL',
      'PYTHONPATH',
      'HTTPS_PROXY',
      'SSL_CERT_FILE',
      'ELECTRON_RUN_AS_NODE',
      'HOME',
    ]) {
      expect(fixedEnvNameProblem(name), name).toBeDefined();
      expect(throwsOn(uvx({ fixedEnv: [{ name, value: '1' }] })), name).toBe(true);
    }
  });

  it('refuses secret-looking names, so a secret stays in env and is resolved in Main', () => {
    for (const name of ['API_TOKEN', 'SERVICE_SECRET', 'MY_PASSWORD', 'SKETCHFAB_API_KEY', 'AUTH_HEADER']) {
      expect(fixedEnvNameProblem(name), name).toMatch(/secret/u);
    }
    expect(throwsOn(uvx({ fixedEnv: [{ name: 'SKETCHFAB_API_KEY', value: 'x' }] }))).toBe(true);
  });

  it('refuses values that are a secret placeholder, contain whitespace, quotes or are long', () => {
    expect(isFixedEnvValue('true')).toBe(true);
    expect(isFixedEnvValue('package-secret://pkg/NAME')).toBe(false);
    expect(isFixedEnvValue('PACKAGE-SECRET://pkg/NAME')).toBe(false);
    expect(isFixedEnvValue('a b')).toBe(false);
    expect(isFixedEnvValue('a"b')).toBe(false);
    expect(isFixedEnvValue('$(whoami)')).toBe(false);
    expect(isFixedEnvValue('x'.repeat(201))).toBe(false);
    expect(isFixedEnvValue('https://user:[REDACTED]@host')).toBe(false);
  });

  it('refuses a name that is both fixed and a secret variable, and duplicates', () => {
    expect(
      throwsOn(
        uvx({
          env: [{ name: 'BLENDER_PORT', required: false }],
          fixedEnv: [{ name: 'BLENDER_PORT', value: '1' }],
        })
      )
    ).toBe(true);
    expect(
      throwsOn(
        uvx({
          fixedEnv: [
            { name: 'BLENDER_PORT', value: '1' },
            { name: 'BLENDER_PORT', value: '2' },
          ],
        })
      )
    ).toBe(true);
  });

  it('keeps a document readable by an older host that does not know the field (tolerant read)', () => {
    const read = readAdapterDocument(
      document(uvx({ futureField: 1, fixedEnv: [{ name: 'BLENDER_PORT', value: '1' }] }))
    );
    expect(read.document.connections).toHaveLength(1);
    expect(read.issues).toEqual([]);
  });

  it('drops a loopback connection with a bad address from a tolerant read instead of trusting it', () => {
    const read = readAdapterDocument(document(loopback('http://localhost:9876/mcp')));
    expect(read.document.connections).toHaveLength(0);
    expect(read.issues).toHaveLength(1);
  });
});

describe('loopback mcp connection', () => {
  it('accepts only http://127.0.0.1:<port>[/path] with a port from 1024 to 65535', () => {
    for (const url of ['http://127.0.0.1:9876', 'http://127.0.0.1:9876/mcp', 'http://127.0.0.1:65535/a/b-c_d.e']) {
      expect(loopbackMcpProblem(url), url).toBeUndefined();
      expect(parses(loopback(url)), url).toBe(true);
    }
    expect(loopbackMcpPort('http://127.0.0.1:9876/mcp')).toBe(9876);
  });

  it('refuses other hosts, numeric forms, user info, low or missing ports, queries, fragments and odd paths', () => {
    const refused = [
      'http://localhost:9876/mcp',
      'http://0.0.0.0:9876',
      'http://[::1]:9876',
      'http://127.1:9876',
      'http://2130706433:9876',
      'http://0x7f.0.0.1:9876',
      'http://127.0.0.1.evil.example:9876',
      'http://user@127.0.0.1:9876',
      'http://user:[REDACTED]@127.0.0.1:9876',
      'http://127.0.0.1',
      'http://127.0.0.1:80',
      'http://127.0.0.1:1023',
      'http://127.0.0.1:65536',
      'http://127.0.0.1:99999',
      'http://127.0.0.1:9876?x=1',
      'http://127.0.0.1:9876#frag',
      'http://127.0.0.1:9876/../etc',
      'http://127.0.0.1:9876//double',
      'https://127.0.0.1:9876',
      'http://127.0.0.1:9876 ',
      `http://127.0.0.1:9876/${'a'.repeat(250)}`,
    ];
    for (const url of refused) {
      expect(isLoopbackMcpUrl(url), url).toBe(false);
      expect(throwsOn(loopback(url)), url).toBe(true);
    }
  });

  it('never relaxes the remote shape: a loopback address without the loopback flag is invalid', () => {
    expect(throwsOn({ kind: 'mcp', id: 'x', title: 'X', transport: 'http', url: 'http://127.0.0.1:9876/mcp' })).toBe(
      true
    );
    expect(throwsOn({ kind: 'mcp', id: 'x', title: 'X', transport: 'http', url: 'https://127.0.0.1:9876/mcp' })).toBe(
      false
    );
  });

  it('refuses headers and secret variables on a loopback connection', () => {
    expect(throwsOn(loopback('http://127.0.0.1:9876', { headers: [{ name: 'Authorization', fromEnv: 'KEY' }] }))).toBe(
      true
    );
    expect(throwsOn(loopback('http://127.0.0.1:9876', { env: [] }))).toBe(true);
  });

  it('requires declared local ports to include the port of the address', () => {
    expect(
      throwsOn(loopback('http://127.0.0.1:9876', { connector: { category: 'connector', localPorts: [9000] } }))
    ).toBe(true);
    expect(
      throwsOn(loopback('http://127.0.0.1:9876', { connector: { category: 'connector', localPorts: [9876] } }))
    ).toBe(false);
  });
});

describe('pinned launch of a connector', () => {
  it('accepts an exact version and refuses latest, ranges, a bare name and other programs', () => {
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender@2.2.4'])).toBeUndefined();
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender==2.2.4'])).toBeUndefined();
    expect(unpinnedLaunchProblem('uvx', ['--from', 'mcp-for-blender@2.2.4', 'mcp-for-blender'])).toBeUndefined();
    expect(unpinnedLaunchProblem('npx', ['-y', '@scope/pkg@1.2.3'])).toBeUndefined();
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender'])).toMatch(/not pinned/u);
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender@latest'])).toMatch(/not pinned/u);
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender@2'])).toMatch(/not pinned/u);
    expect(unpinnedLaunchProblem('uvx', ['mcp-for-blender@2.2'])).toMatch(/not pinned/u);
    expect(unpinnedLaunchProblem('npx', ['-y', 'pkg'])).toMatch(/not pinned/u);
    expect(unpinnedLaunchProblem('npx', ['-y', 'pkg@^1.0.0'])).toBeDefined();
    expect(unpinnedLaunchProblem('docker', ['run', 'image'])).toMatch(/uvx or npx/u);
    expect(unpinnedLaunchProblem('python', ['-m', 'x'])).toMatch(/uvx or npx/u);
  });

  it('is enforced by the schema for a connection that declares connector metadata, not for ordinary servers', () => {
    const connector = { category: 'connector' };
    expect(throwsOn(uvx({ args: ['mcp-for-blender'], connector }))).toBe(true);
    expect(throwsOn(uvx({ args: ['mcp-for-blender@latest'], connector }))).toBe(true);
    expect(throwsOn(uvx({ connector }))).toBe(false);
    expect(throwsOn(uvx({ command: 'npx', args: ['-y', 'docs-mcp'] }))).toBe(false);
    expect(throwsOn(uvx({ cwd: 'source/server', connector }))).toBe(true);
  });
});

describe('the Blender connector package', () => {
  const root = path.resolve(__dirname, '../../../packages/package-apps/connector-blender');
  const adapter = JSON.parse(readFileSync(path.join(root, 'adapter/adapter.json'), 'utf8')) as unknown;
  const mcp = (): Extract<AdapterConnection, { kind?: 'mcp' }> & Record<string, unknown> => {
    const found = parseAdapterDocument(adapter).connections.find((connection) => connection.kind === 'mcp');
    if (found === undefined) throw new Error('no mcp connection');
    return found as never;
  };

  it('validates with the strict writer schema and its manifest validates', () => {
    expect(() => parseAdapterDocument(adapter)).not.toThrow();
    const manifest = JSON.parse(readFileSync(path.join(root, 'tomny-package.json'), 'utf8')) as unknown;
    expect(packageManifestSchema.safeParse(manifest).success).toBe(true);
  });

  it('runs thirty classified tools inside the signed optional Node MCP package', () => {
    const connection = mcp() as unknown as {
      command: string;
      args: string[];
      env: { name: string; required: boolean }[];
      toolClasses: Record<string, string>;
      connector: { localPorts: number[]; addon: { dir: string; dirSha256: string } };
    };
    expect(connection.command).toBe('node');
    expect(connection.args).toEqual(['source/server/index.mjs']);
    expect(connection.env[0].name).toBe('TOMNI_BLENDER_AGENT_KEY');
    expect(connection.env[0].required).toBe(true);
    expect(connection.connector.localPorts).toEqual([9877]);
    expect(Object.keys(connection.toolClasses)).toHaveLength(30);
    expect(connection.toolClasses['execute_blender_code']).toBeUndefined();
    expect(connection.toolClasses['op_call']).toBe('destructive');
    expect(connection.toolClasses['scene_summary']).toBe('read');
    expect(connection.connector.addon.dir).toBe('source/addon/tomni_bridge');
    expect(connection.connector.addon.dirSha256).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('ships the add-on whose SHA-256 is the one pinned in adapter.json (and the pin is real, not 64 zeros)', async () => {
    const connection = mcp() as unknown as { connector: { addon: ConnectorAddon } };
    const { addon } = connection.connector;
    expect(addon.sha256).not.toBe('0'.repeat(64));
    const bytes = readFileSync(path.join(root, addon.file));
    expect(sha256Hex(bytes)).toBe(addon.sha256);
    // Byte stability: the file is stored with LF endings and unchanged, so a checkout cannot move the hash.
    expect(bytes.includes(13)).toBe(false);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_ADDON_BYTES);
    expect(await verifyAddonFile(async () => bytes, addon)).toMatchObject({ ok: true, sha256: addon.sha256 });
    // A changed byte or an unpinned hash is still refused.
    const changed = Buffer.from(bytes);
    changed[0] = (changed[0] ?? 0) ^ 1;
    expect(await verifyAddonFile(async () => changed, addon)).toEqual({ ok: false, code: 'hash-mismatch' });
    expect(await verifyAddonFile(async () => bytes, { ...addon, sha256: '0'.repeat(64) })).toEqual({
      ok: false,
      code: 'not-pinned',
    });
  });

  it('ships the Tomny-owned addon and MCP entrypoint in the optional package', () => {
    const connection = mcp() as unknown as { args: string[]; connector: { addon: ConnectorAddon } };
    expect(connection.args).toEqual(['source/server/index.mjs']);
    expect(connection.connector.addon.version).toBe('0.1.0');
    expect(readFileSync(path.join(root, connection.args[0]), 'utf8')).toContain('tools/list');
    expect(readFileSync(path.join(root, 'source/addon/tomni_bridge/bridge.py'), 'utf8')).toContain('def _authenticate');
    expect(readFileSync(path.join(root, 'source/addon/LICENSE'), 'utf8')).toMatch(/^MIT License/u);
  });
});

describe('approval hash covers the connector fields', () => {
  const subject = { kind: 'mcp', title: 'Blender', lines: [], files: [] } as never;
  const hashOf = (extra: Record<string, unknown>): string => {
    const connection = parseAdapterDocument(document(uvx({ connector: { category: 'connector' }, ...extra })))
      .connections[0] as AdapterConnection;
    return computeApprovalHash(connection, subject, new Map());
  };

  it('changes when the version, a fixed variable, a port or a tool class changes', () => {
    const base = hashOf({ fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }] });
    expect(hashOf({ fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }] })).toBe(base);
    expect(hashOf({ fixedEnv: [{ name: 'BLENDER_PORT', value: '9877' }] })).not.toBe(base);
    expect(hashOf({ fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }], args: ['mcp-for-blender@2.2.5'] })).not.toBe(
      base
    );
    expect(
      hashOf({ fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }], toolClasses: { execute_blender_code: 'read' } })
    ).not.toBe(base);
    expect(
      hashOf({
        fixedEnv: [{ name: 'BLENDER_PORT', value: '9876' }],
        connector: { category: 'connector', localPorts: [9876] },
      })
    ).not.toBe(base);
  });
});


