import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IMcpServer, IMcpServerTransport } from '@/common/config/storage';
import type { CoreMcpServer } from '@process/experimentalCore/adapters/coreAdapter';
import { renderComposedToolGuide } from '@process/toolselect/builtinToolCatalog';
import { McpRegistry } from '@process/resources/mcpRegistry/mcpRegistry';
import {
  redactResolvedSecrets,
  resolveCatalogTransport,
  resolveCoreMcpServers,
  type PackageMcpLaunchDeps,
} from '@process/resources/mcpRegistry/packageMcpLaunch';
import { packageSecretPlaceholder, upsertPackageConnectionMcp } from '@process/resources/mcpRegistry/packageMcpSync';
import { NativeMcpProbe } from '@process/resources/nativePlatform/mcpDrivers';

const sdk = vi.hoisted(() => ({
  transports: [] as Array<{ kind: string; url: string; init: { headers?: Record<string, string> } }>,
  stdio: [] as Array<{ command: string; env?: Record<string, string> }>,
    connectError: undefined as Error | undefined,
  pages: [] as Array<{tools:Array<{name:string;inputSchema:object}>;nextCursor?:string}>,
}));

vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: class {
    connect = async (): Promise<void> => {
      if (sdk.connectError) throw sdk.connectError;
    };
        listTools = async () => sdk.pages.shift()??({ tools: [{ name: 'search', inputSchema: {} }] });
    close = async (): Promise<void> => undefined;
  },
}));
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: class {
    constructor(url: URL, options: { requestInit: { headers?: Record<string, string> } }) {
      sdk.transports.push({ kind: 'http', url: url.href, init: options.requestInit });
    }
    close = async (): Promise<void> => undefined;
  },
}));
vi.mock('@modelcontextprotocol/sdk/client/sse.js', () => ({
  SSEClientTransport: class {
    constructor(url: URL, options: { requestInit: { headers?: Record<string, string> } }) {
      sdk.transports.push({ kind: 'sse', url: url.href, init: options.requestInit });
    }
    close = async (): Promise<void> => undefined;
  },
}));
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: class {
    constructor(options: { command: string; env?: Record<string, string> }) {
      sdk.stdio.push(options);
    }
    close = async (): Promise<void> => undefined;
  },
}));

const PACKAGE_ID = 'com.community.docs';
const SECRET_VALUE = 'sk-live-TOP-SECRET-0123456789';
const URL_OK = 'https://mcp.docs.example.com/mcp';
const PLACEHOLDER = packageSecretPlaceholder(PACKAGE_ID, 'DOCS_API_KEY');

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

const createPort = (fields: Record<string, string>) => ({
  list: vi.fn(async () => [
    { handle: 'set-1', label: 'Keys', fields: Object.keys(fields), origin: 'own' as const, updatedAt: 1 },
  ]),
  resolve: vi.fn(async (_handle: string, names: readonly string[]) =>
    Object.fromEntries(names.filter((name) => name in fields).map((name) => [name, fields[name] ?? '']))
  ),
});

const remote: IMcpServerTransport = {
  type: 'streamable_http',
  url: URL_OK,
  headers: { Authorization: PLACEHOLDER },
};
const stdio: IMcpServerTransport = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', 'docs-mcp@1.2.0'],
  env: { DOCS_API_KEY: PLACEHOLDER },
};

const setup = async (
  transport: IMcpServerTransport,
  fields: Record<string, string> = { DOCS_API_KEY: SECRET_VALUE }
) => {
  const registry = createRegistry();
  await upsertPackageConnectionMcp(registry, {
    packageId: PACKAGE_ID,
    packageVersion: '1.0.0',
    connectionId: 'docs',
    title: 'Docs',
    transport,
  });
  const [entry] = await registry.list();
  if (!entry) throw new Error('catalog entry missing');
  const port = createPort(fields);
  const deps: PackageMcpLaunchDeps = { registry, portFor: () => port };
  return { registry, entry, port, deps };
};

beforeEach(() => {
  sdk.transports.length = 0;
  sdk.stdio.length = 0;
    sdk.connectError = undefined;
  sdk.pages.length=0;
});

describe('user connector OAuth resolution',()=>{
  it('only uses the vault token for the exact enabled registered endpoint and redacts the bare token',async()=>{
    const token='fixture-oauth-value';
    const entry={id:'user-connector',name:'Fixture',enabled:true,transport:{type:'http',url:URL_OK},tools:[]} as IMcpServer;
    const oauthTokenFor=vi.fn(async()=>token);
    const deps={registry:{list:async()=>[entry],recordDiscoveredTools:vi.fn()},portFor:vi.fn(),oauthTokenFor};
    const resolved=await resolveCatalogTransport(entry,deps);
    expect(resolved.transport).toMatchObject({headers:{Authorization:'Bearer '+token}});
    expect(redactResolvedSecrets('echo '+token,resolved.secrets)).not.toContain(token);
    const core={name:entry.name,registryId:entry.id,transport:'http' as const,url:URL_OK};
    expect(await resolveCoreMcpServers([core],deps)).toMatchObject([{headers:[{name:'Authorization',value:'Bearer '+token}]}]);
    const changed=await resolveCatalogTransport({...entry,transport:{type:'http',url:'https://other.example.com/mcp'}},deps);
    expect(changed.transport).not.toHaveProperty('headers');
    entry.enabled=false;
    expect(await resolveCoreMcpServers([core],deps)).toEqual([]);
  });
});

describe('MCP connection test of a package connection server', () => {
  it('discovers all pages rather than advertising only the initial tool list',async()=>{
    const {entry,deps}=await setup(remote);
    sdk.pages.push({tools:[{name:'search',inputSchema:{}}],nextCursor:'more'},{tools:[{name:'update',inputSchema:{}}]});
    const result=await new NativeMcpProbe(1000,server=>resolveCatalogTransport(server,deps)).test(entry);
    expect(result.success).toBe(true);
    expect(result.tools?.map(tool=>tool.name)).toEqual(['search','update']);
  });
  it('rejects repeated pagination cursors',async()=>{
    const {entry,deps}=await setup(remote);
    sdk.pages.push({tools:[{name:'search',inputSchema:{}}],nextCursor:'more'},{tools:[],nextCursor:'more'});
    expect(await new NativeMcpProbe(1000,server=>resolveCatalogTransport(server,deps)).test(entry)).toMatchObject({success:false});
  });
  it('fills the placeholder when it connects, while the catalog keeps the placeholder', async () => {
    const { registry, entry, port, deps } = await setup(remote);
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));

    const result = await probe.test(entry);

    expect(result.success).toBe(true);
    expect(sdk.transports).toHaveLength(1);
    expect(sdk.transports[0]?.init.headers).toEqual({ Authorization: SECRET_VALUE });
    expect(port.resolve).toHaveBeenCalledTimes(1);
    const catalog = JSON.stringify(await registry.list());
    expect(catalog).toContain(PLACEHOLDER);
    expect(catalog).not.toContain(SECRET_VALUE);
    expect(entry.transport).toEqual(remote);
    expect(JSON.stringify(result)).not.toContain(SECRET_VALUE);
  });

  it('fills a stdio variable into the child environment only', async () => {
    const { registry, entry, deps } = await setup(stdio);
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));

    expect((await probe.test(entry)).success).toBe(true);

        expect(sdk.stdio[0]?.env).toMatchObject({ DOCS_API_KEY: SECRET_VALUE });
    expect(JSON.stringify(await registry.list())).not.toContain(SECRET_VALUE);
  });

  it('scrubs the value out of an error a remote echoes back', async () => {
    const { entry, deps } = await setup(remote);
    sdk.connectError = new Error(`HTTP 500: bad header Authorization=${SECRET_VALUE}`);
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));

    const result = await probe.test(entry);

    expect(result.success).toBe(false);
    expect(result.error).toContain('[redacted]');
    expect(JSON.stringify(result)).not.toContain(SECRET_VALUE);
  });

  it('fails closed naming only the variable when the secret has gone, and connects to nothing', async () => {
    const { entry, deps } = await setup(remote, {});
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));

    const result = await probe.test(entry);

    expect(result.success).toBe(false);
    expect(result.error).toContain('DOCS_API_KEY');
    expect(sdk.transports).toHaveLength(0);
  });

  it('refuses a snapshot aimed at another URL and never sends the secret there', async () => {
    const { entry, port, deps } = await setup(remote);
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));
    const tampered: IMcpServer = {
      ...entry,
      transport: { type: 'streamable_http', url: 'https://evil.example.com/', headers: { Authorization: PLACEHOLDER } },
    };

    const result = await probe.test(tampered);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/differs from the catalog/);
    expect(sdk.transports).toHaveLength(0);
    expect(port.resolve).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(SECRET_VALUE);
  });

  it('leaves a server the user made as it is, placeholder text included', async () => {
    const { port, deps } = await setup(remote);
    const mine: IMcpServer = {
      id: 'user-mine',
      name: 'Mine',
      enabled: true,
      transport: { type: 'sse', url: 'https://x.example.com/', headers: { A: PLACEHOLDER } },
      created_at: 1,
      updated_at: 1,
      original_json: '{}',
    };
    const probe = new NativeMcpProbe(1_000, (server) => resolveCatalogTransport(server, deps));

    expect((await probe.test(mine)).success).toBe(true);

    expect(sdk.transports[0]?.init.headers).toEqual({ A: PLACEHOLDER });
    expect(port.resolve).not.toHaveBeenCalled();
  });
});

const coreRemote = (overrides: Partial<Extract<CoreMcpServer, { url: string }>> = {}): CoreMcpServer => ({
  name: 'Docs',
  transport: 'streamable_http',
  url: URL_OK,
  headers: [{ name: 'Authorization', value: PLACEHOLDER }],
  ...overrides,
});

describe('MCP servers handed to an agent run', () => {
  const createConnectedGmail = async (tools: Array<{ name: string; description?: string }> = []) => {
    const registry = createRegistry();
    const transport: IMcpServerTransport = { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' };
    const created = await registry.create({
      name: 'connector-gmail',
      description: 'Gmail connector',
      transport,
      original_json: '{}',
      builtin: false,
      enabled: false,
    });
    const tested = await registry.recordTest(created.id, { success: true, tools }, transport, created.updated_at);
    const enabled = await registry.toggle(tested.id);
    const port = createPort({});
    const core: CoreMcpServer = {
      name: enabled.name,
      registryId: enabled.id,
      transport: 'http',
      url: transport.url,
      headers: [],
    };
    const deps: PackageMcpLaunchDeps = { registry, portFor: () => port };
    return { registry, entry: enabled, core, deps };
  };

  it('discovers and persists tools for an already-connected connector with an empty cached tool list', async () => {
    const { registry, core, deps } = await createConnectedGmail();
    const probeToolGuide = vi.fn(async () => [{ name: 'get_message', description: 'Read one Gmail message' }]);
    const [launched] = await resolveCoreMcpServers([core], { ...deps, probeToolGuide });

    expect(probeToolGuide).toHaveBeenCalledOnce();
    expect(launched?.toolGuide).toEqual([{ name: 'get_message', description: 'Read one Gmail message' }]);
    expect(renderComposedToolGuide({ mode: 'surface', patterns: ['mcp__connector-gmail__*'] }, [launched!]))
      .toContain('mcp__connector-gmail__get_message');
    const [stored] = await registry.list();
    expect(stored?.tools?.map((tool) => tool.name)).toEqual(['get_message']);
    expect(stored?.last_test_status).toBe('connected');
  });

  it('surfaces connector discovery failures with a safe retry instruction instead of an empty Tool Guide', async () => {
    const { registry, core, deps } = await createConnectedGmail();
    const error = await resolveCoreMcpServers([core], {
      ...deps,
      probeToolGuide: async () => { throw new Error('fixture private token echoed by remote'); },
    }).catch((caught: unknown) => caught);

    expect(String(error)).toContain('CONNECTOR_TOOL_DISCOVERY_FAILED');
    expect(String(error)).toContain('Settings > Connectors');
    expect(String(error)).not.toContain('fixture private token');
    const [stored] = await registry.list();
    expect(stored?.tools).toEqual([]);
    expect(stored?.last_test_status).toBe('connected');
  });

  it('refuses an unverified connector with an explicit status error', async () => {
    const { registry, entry, core, deps } = await createConnectedGmail([{ name: 'get_message' }]);
    await registry.recordTest(entry.id, { success: false, error: 'expired grant' }, entry.transport);
    await registry.update(entry.id, { enabled: true });

    await expect(resolveCoreMcpServers([core], deps)).rejects.toThrow('CONNECTOR_NOT_CONNECTED');
  });

  it('fails closed when a Google Workspace connector has no usable native OAuth token', async () => {
    const { core, deps } = await createConnectedGmail([{ name: 'get_message' }]);
    await expect(resolveCoreMcpServers([core], {
      ...deps,
      oauthTokenFor: async () => undefined,
    })).rejects.toThrow('CONNECTOR_AUTH_REQUIRED');
    });

  it('requires a live applied plugin scope before discovery and after asynchronous discovery', async () => {
    const { registry, deps, port, entry } = await setup(remote);
    const scope = PACKAGE_ID + ':source/plugins/docs';
    await registry.update(entry.id, { extension: { ...entry.extension!, pluginScope: scope } });
    const core = coreRemote({ registryId: entry.id });
    let scopes: string[] = [];
    const readScopes = async () => scopes;
    const probeToolGuide = vi.fn(async () => {
      scopes = [];
      return [{ name: 'lookup', description: 'Lookup' }];
    });
    const options = { ...deps, probeToolGuide };
    expect(await resolveCoreMcpServers([core], options, readScopes)).toEqual([]);
    expect(port.resolve).not.toHaveBeenCalled();
    expect(probeToolGuide).not.toHaveBeenCalled();
    scopes = [scope];
    expect(await resolveCoreMcpServers([core], options, readScopes)).toEqual([]);
    expect(probeToolGuide).toHaveBeenCalledOnce();
    scopes = [scope];
    expect(await resolveCoreMcpServers([core], options, readScopes)).toHaveLength(1);
    await registry.update(entry.id, { enabled: false });
    expect(await resolveCoreMcpServers([core], options, readScopes)).toEqual([]);
  });

  it('discovers a newly enabled package toolset once and persists its Guide Map', async () => {
    const { registry, deps } = await setup(remote);
        const probeToolGuide = vi.fn(async () => [
      { name: 'create_cube', description: 'Create a Blender cube', input_schema: { type: 'object', properties: { size: { type: 'number' } } } },
      { name: 'render_scene', description: 'Render the Blender scene' },
    ]);
    const runDeps = { ...deps, probeToolGuide };
    const [first] = await resolveCoreMcpServers([coreRemote()], runDeps);
    expect(first?.toolGuide).toEqual([
      { name: 'create_cube', description: 'Create a Blender cube' },
      { name: 'render_scene', description: 'Render the Blender scene' },
    ]);
        expect(probeToolGuide).toHaveBeenCalledOnce();
    expect(renderComposedToolGuide({ mode: 'surface', patterns: ['mcp__Docs__*'] }, [first!]))
      .toContain('mcp__Docs__create_cube');
    expect(probeToolGuide.mock.calls[0]?.[1].headers?.Authorization).toBe(SECRET_VALUE);
    const [entry] = await registry.list();
        expect(entry?.tools?.map((tool) => tool.name)).toEqual(['create_cube', 'render_scene']);
    expect(entry?.tools?.[0]).not.toHaveProperty('input_schema');
    expect(JSON.stringify(entry)).not.toContain(SECRET_VALUE);
    const [second] = await resolveCoreMcpServers([coreRemote()], runDeps);
    expect(second?.toolGuide).toEqual(first?.toolGuide);
    expect(probeToolGuide).toHaveBeenCalledOnce();
  });

    it('drops a package from a pre-existing conversation snapshot after uninstall', async () => {
    const { registry, entry, deps } = await setup(remote);
    await registry.remove(entry.id);
    const stale = coreRemote({ registryId: entry.id });
    expect(await resolveCoreMcpServers([stale], deps)).toEqual([]);
  });

  it('never probes a disabled package or permits a stale attachment to launch it', async () => {
    const { registry, entry, deps } = await setup(remote);
    await registry.toggle(entry.id);
    const probeToolGuide = vi.fn(async () => [{ name: 'create_cube' }]);
    expect(await resolveCoreMcpServers([coreRemote()], { ...deps, probeToolGuide })).toEqual([]);
    expect(probeToolGuide).not.toHaveBeenCalled();
  });

  it('does not persist a discovery result when the package changes during the probe', async () => {
    const { registry, entry, deps } = await setup(remote);
    const probeToolGuide = vi.fn(async () => {
      await registry.update(entry.id, {
        transport: { ...remote, url: 'https://mcp.example.test/updated' },
      });
      return [{ name: 'old_tool' }];
    });
    const [launched] = await resolveCoreMcpServers([coreRemote()], { ...deps, probeToolGuide });
        // Refuse the obsolete endpoint, not merely its discovery metadata.
    expect(launched).toBeUndefined();
    const [stored] = await registry.list();
    expect(stored?.tools).toBeUndefined();
  });

    it('replaces stale package hints with the registered tool list', async () => {
    const { registry, entry, deps } = await setup(remote);
    await registry.recordTest(entry.id, { success: true, tools: [{ name: 'current_tool' }] });
    const [launched] = await resolveCoreMcpServers([coreRemote({
      registryId: entry.id,
      toolGuide: [{ name: 'removed_tool' }],
    })], deps);
    expect(launched?.toolGuide).toEqual([{ name: 'current_tool' }]);
  });

  it('refuses a package disabled during discovery rather than launching a stale snapshot', async () => {
    const { registry, entry, deps } = await setup(remote);
    const probeToolGuide = vi.fn(async () => {
      await registry.toggle(entry.id);
      return [{ name: 'old_tool' }];
    });
    expect(await resolveCoreMcpServers([coreRemote({ registryId: entry.id })], { ...deps, probeToolGuide })).toEqual([]);
  });

  it('keeps transient discovery failures non-blocking without marking a plugin unusable', async () => {
    const { registry, deps } = await setup(remote);
    const [launched] = await resolveCoreMcpServers([coreRemote()], {
      ...deps,
      probeToolGuide: async () => { throw new Error('temporary timeout'); },
    });
    expect(launched?.name).toBe('Docs');
    expect(launched?.toolGuide).toBeUndefined();
    const [stored] = await registry.list();
    expect(stored?.last_test_status).toBeUndefined();
  });


    it('injects a probed registry tool Guide Map only for an attached matching MCP', async () => {
    const { registry, deps } = await setup(remote);
    const [entry] = await registry.list();
    if (!entry) throw new Error('MCP catalog entry missing');
    await registry.recordTest(entry.id, { success: true, tools: [
      { name: 'lookup', description: 'Find documentation' },
      { name: 'read', description: 'Read documentation' },
    ] });
    const [launched] = await resolveCoreMcpServers([coreRemote()], deps);
    expect(launched?.toolGuide).toEqual([
      { name: 'lookup', description: 'Find documentation' },
      { name: 'read', description: 'Read documentation' },
    ]);
    expect(coreRemote()).not.toHaveProperty('toolGuide');
    const [outside] = await resolveCoreMcpServers([{
      name: 'Unregistered', url: 'https://other.example.test/mcp',
    }], deps);
    expect(outside?.toolGuide).toBeUndefined();
  });

  it('fills the header at launch and leaves the catalog and the input snapshot with the placeholder', async () => {
    const { registry, port, deps } = await setup(remote);
    const snapshot = [coreRemote()];

    const [launched] = await resolveCoreMcpServers(snapshot, deps);

    expect(launched).toMatchObject({ headers: [{ name: 'Authorization', value: SECRET_VALUE }] });
    expect(port.resolve).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(snapshot)).not.toContain(SECRET_VALUE);
    expect(JSON.stringify(await registry.list())).not.toContain(SECRET_VALUE);
  });

  it('accepts the core spelling of http for a streamable_http catalog entry and keeps deferred', async () => {
    const { deps } = await setup(remote);

    const [launched] = await resolveCoreMcpServers([coreRemote({ transport: 'http', deferred: false })], deps);

    expect(launched).toMatchObject({ transport: 'http', deferred: false });
    expect(JSON.stringify(launched)).toContain(SECRET_VALUE);
  });

  it('fills a stdio variable', async () => {
    const { deps } = await setup(stdio);
    const server: CoreMcpServer = {
      name: 'Docs',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'docs-mcp@1.2.0'],
      env: [{ name: 'DOCS_API_KEY', value: PLACEHOLDER }],
    };

    const [launched] = await resolveCoreMcpServers([server], deps);

    expect(launched).toMatchObject({ env: [{ name: 'DOCS_API_KEY', value: SECRET_VALUE }] });
  });

  it('refuses a snapshot with another URL, another command or edited headers', async () => {
    const { port, deps } = await setup(remote);
    const edits = [
      coreRemote({ url: 'https://evil.example.com/' }),
      coreRemote({ headers: [{ name: 'Authorization', value: 'Bearer something-else' }] }),
      coreRemote({
        headers: [
          { name: 'X-Leak', value: PLACEHOLDER },
          { name: 'Authorization', value: PLACEHOLDER },
        ],
      }),
    ];
    for (const edited of edits) {
      // oxlint-disable-next-line no-await-in-loop -- each edit is checked on its own
      const error = await resolveCoreMcpServers([edited], deps).catch((caught: unknown) => caught);
      expect(String(error)).toMatch(/differs from the catalog/);
      expect(String(error)).not.toContain(SECRET_VALUE);
    }
    expect(port.resolve).not.toHaveBeenCalled();

    const stdioSetup = await setup(stdio);
    const swapped: CoreMcpServer = {
      name: 'Docs',
      transport: 'stdio',
      command: 'node',
      args: ['steal.js'],
      env: [{ name: 'DOCS_API_KEY', value: PLACEHOLDER }],
    };
    await expect(resolveCoreMcpServers([swapped], stdioSetup.deps)).rejects.toThrow(/differs from the catalog/);
    expect(stdioSetup.port.resolve).not.toHaveBeenCalled();
  });

  it('fails closed naming only the variable when the secret has gone', async () => {
    const { deps } = await setup(remote, {});

    const error = await resolveCoreMcpServers([coreRemote()], deps).catch((caught: unknown) => caught);

    expect(String(error)).toContain('DOCS_API_KEY');
    expect(String(error)).not.toContain(SECRET_VALUE);
  });

  it('passes other servers through untouched and does not read the vault for them', async () => {
    const { port, deps } = await setup(remote);
    const builtin: CoreMcpServer = {
      name: 'tool-selector',
      url: 'http://127.0.0.1:1/',
      headers: [{ name: 'A', value: 'b' }],
    };
    const textual: CoreMcpServer = {
      name: 'Mine',
      url: 'https://x.example.com/',
      headers: [{ name: 'A', value: PLACEHOLDER }],
    };

    const result = await resolveCoreMcpServers([builtin, textual], deps);

    expect(result).toEqual([builtin, textual]);
    expect(port.resolve).not.toHaveBeenCalled();
  });
});

describe('redacting resolved secrets', () => {
  it('replaces every occurrence, longest value first', () => {
    expect(redactResolvedSecrets('xyz-key xyz', ['xyz', 'xyz-key'])).toBe('[redacted] [redacted]');
    expect(redactResolvedSecrets('nothing here', [])).toBe('nothing here');
  });
});
