import { describe, expect, it } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import { McpRegistry, type McpRegistryStore } from '@process/resources/mcpRegistry';

const transport = { type: 'sse' as const, url: 'http://127.0.0.1:9999/sse' };

class MemoryStore implements McpRegistryStore {
  value: IMcpServer[] = [];
  failNextWrite = false;

  async get(): Promise<IMcpServer[]> {
    return structuredClone(this.value);
  }

  async set(_key: 'mcp.config', value: IMcpServer[]): Promise<void> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('disk full');
    }
    await Promise.resolve();
    this.value = structuredClone(value);
  }
}

const draft = (name: string) => ({
  name,
  transport,
  original_json: JSON.stringify({ mcpServers: { [name]: transport } }),
});

describe('Main-process MCP registry', () => {
    it('creates connectors disabled atomically and requires a fresh successful test before enabling', async () => {
    const registry = new McpRegistry(new MemoryStore(), () => 100, () => 'connector-id');
    const server = await registry.create({...draft('connector-fixture'),enabled:false});
    expect(server.enabled).toBe(false);
    await expect(registry.toggle(server.id)).rejects.toThrow('CONNECTOR_TEST_REQUIRED');
    await registry.recordTest(server.id,{success:true,tools:[{name:'read'}]},transport);
    expect((await registry.toggle(server.id)).enabled).toBe(true);
    await registry.recordTest(server.id,{success:false,error:'failed'},transport);
    expect((await registry.list())[0]).toMatchObject({enabled:false,tools:[],last_test_status:'error'});
    await registry.update(server.id,{transport:{type:'sse',url:'http://127.0.0.1:9998/sse'}});
    await expect(registry.recordTest(server.id,{success:true},transport)).rejects.toThrow('MCP_CONNECTION_CHANGED');
    await expect(registry.toggle(server.id)).rejects.toThrow('CONNECTOR_TEST_REQUIRED');
  });
    it('invalidates a signed-out connector and rejects a probe from before logout',async()=>{
    let time=100;
    const registry=new McpRegistry(new MemoryStore(),()=>time++,()=> 'connector-id');
    const server=await registry.create(draft('connector-fixture'));
    const verified=await registry.recordTest(server.id,{success:true,tools:[{name:'read'}]},server.transport,server.updated_at);
    await registry.toggle(server.id);
    await registry.invalidateConnectorEndpoint(transport.url);
    expect((await registry.list())[0]).toMatchObject({enabled:false,tools:[],last_test_status:'disconnected'});
    await expect(registry.recordTest(server.id,{success:true},server.transport,verified.updated_at)).rejects.toThrow('MCP_CONNECTION_CHANGED');
    await expect(registry.toggle(server.id)).rejects.toThrow('CONNECTOR_TEST_REQUIRED');
  });
  it('serializes concurrent imports without losing either server', async () => {
    const store = new MemoryStore();
    let id = 0;
    const registry = new McpRegistry(
      store,
      () => 100,
      () => `id-${++id}`
    );

    await Promise.all([registry.importMany([draft('alpha')]), registry.importMany([draft('beta')])]);

    await expect(registry.list()).resolves.toMatchObject([
      { id: 'id-1', name: 'alpha', enabled: true },
      { id: 'id-2', name: 'beta', enabled: true },
    ]);
  });

  it('deduplicates names case-insensitively during imports', async () => {
    const store = new MemoryStore();
    const registry = new McpRegistry(
      store,
      () => 100,
      () => 'id-1'
    );

    const imported = await registry.importMany([draft('Tomny'), draft(' tomny ')]);

    expect(imported).toHaveLength(1);
    await expect(registry.list()).resolves.toHaveLength(1);
  });

  it('rejects duplicate create and leaves the persisted catalog unchanged', async () => {
    const store = new MemoryStore();
    const registry = new McpRegistry(
      store,
      () => 100,
      () => 'id-1'
    );
    await registry.create(draft('Tomny'));

    await expect(registry.create(draft(' tomny '))).rejects.toThrow('already exists');
    await expect(registry.list()).resolves.toHaveLength(1);
  });

  it('recovers its write queue after persistence fails', async () => {
    const store = new MemoryStore();
    let id = 0;
    const registry = new McpRegistry(
      store,
      () => 100,
      () => `id-${++id}`
    );
    store.failNextWrite = true;

    await expect(registry.create(draft('failed'))).rejects.toThrow('disk full');
    await expect(registry.create(draft('healthy'))).resolves.toMatchObject({ name: 'healthy' });
    await expect(registry.list()).resolves.toMatchObject([{ name: 'healthy' }]);
  });

  it('updates, toggles, and removes one server without mutating returned snapshots', async () => {
    const store = new MemoryStore();
    let now = 100;
    const registry = new McpRegistry(
      store,
      () => now++,
      () => 'id-1'
    );
    const created = await registry.create(draft('alpha'));
    created.name = 'external mutation';

    await expect(registry.update('id-1', { description: 'local catalog' })).resolves.toMatchObject({
      name: 'alpha',
      description: 'local catalog',
    });
    await expect(registry.toggle('id-1')).resolves.toMatchObject({ enabled: false });
    await registry.remove('id-1');
    await expect(registry.list()).resolves.toEqual([]);
  });

    it('invalidates cached tool guides when a package launch changes, not on metadata edits', async () => {
    const registry = new McpRegistry(new MemoryStore(), () => 500, () => 'id-1');
    await registry.create(draft('Blender'));
    await registry.recordTest('id-1', {
      success: true,
      tools: [{ name: 'create_cube', description: 'Create cube' }],
    });
    const described = await registry.update('id-1', { description: 'Blender integration' });
    expect(described.tools?.map((tool) => tool.name)).toEqual(['create_cube']);
    const changed = await registry.update('id-1', {
      transport: { type: 'sse', url: 'http://127.0.0.1:10001/sse' },
    });
    expect(changed.tools).toBeUndefined();
    expect(changed.last_test_status).toBeUndefined();
    expect(changed.last_test_at).toBeUndefined();
  });

    it('cannot save a discovered Guide Map after disable, uninstall or launch replacement', async () => {
    const registry = new McpRegistry(new MemoryStore(), () => 600, () => 'id-1');
    const created = await registry.create(draft('Blender'));
    expect(await registry.recordDiscoveredTools(created.id, created.transport, [{ name: 'cube' }])).toBe(true);
    await registry.toggle(created.id);
    expect(await registry.recordDiscoveredTools(created.id, created.transport, [{ name: 'sphere' }])).toBe(false);
    await registry.toggle(created.id);
    await registry.update(created.id, { transport: { type: 'sse', url: 'http://127.0.0.1:10001/sse' } });
    expect(await registry.recordDiscoveredTools(created.id, created.transport, [{ name: 'old_cube' }])).toBe(false);
    await registry.remove(created.id);
    expect(await registry.recordDiscoveredTools(created.id, created.transport, [{ name: 'gone' }])).toBe(false);
  });

  it('persists native connection test status, tools, and bounded errors', async () => {
    const store = new MemoryStore();
    const registry = new McpRegistry(
      store,
      () => 500,
      () => 'id-1'
    );
    await registry.create(draft('alpha'));

    await expect(
      registry.recordTest('id-1', {
        success: true,
        testedAt: 450,
        tools: [{ name: 'read_file', description: 'Reads a file' }],
      })
    ).resolves.toMatchObject({
      last_test_status: 'connected',
      last_test_at: 450,
      last_connected: 450,
      tools: [{ name: 'read_file' }],
    });
    await expect(
      registry.recordTest('id-1', { success: false, testedAt: 475, error: 'x'.repeat(3_000) })
    ).resolves.toMatchObject({
      last_test_status: 'error',
      last_test_at: 475,
      last_test_error: 'x'.repeat(2_000),
    });
  });

  it('reports missing update targets instead of silently creating data', async () => {
    const registry = new McpRegistry(new MemoryStore());

    await expect(registry.update('missing', { description: 'nope' })).rejects.toThrow('was not found');
  });
});
