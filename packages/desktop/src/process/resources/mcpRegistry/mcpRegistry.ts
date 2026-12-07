/**
 * Main-process MCP catalog. This is the durable source of truth used by the
 * renderer and by built-in MCP registration; it never calls the legacy HTTP
 * backend.
 */
import { randomUUID } from 'node:crypto';
import type { IMcpServer, IMcpServerTransport, IMcpTool } from '@/common/config/storage';

export type McpRegistryStore = {
  get(key: 'mcp.config'): Promise<IMcpServer[] | undefined>;
  set(key: 'mcp.config', value: IMcpServer[]): Promise<unknown>;
};

export type McpServerDraft = Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin' | 'extension'> & { enabled?: boolean };

export type McpServerImport = Partial<IMcpServer> & Pick<IMcpServer, 'name' | 'transport'>;

export type McpTestSnapshot = {
  success: boolean;
  tools?: IMcpTool[];
  error?: string;
  testedAt?: number;
};

const normalizeName = (name: string): string => name.trim();

const cloneServer = (server: IMcpServer): IMcpServer => structuredClone(server);

export class McpRegistry {
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: McpRegistryStore,
    private readonly now: () => number = Date.now,
    private readonly createId: () => string = randomUUID
  ) {}

  async list(): Promise<IMcpServer[]> {
    await this.writeQueue;
    return ((await this.store.get('mcp.config')) ?? []).map(cloneServer);
  }

  create(draft: McpServerDraft): Promise<IMcpServer> {
    return this.mutate((servers) => {
      const name = normalizeName(draft.name);
      if (!name) throw new Error('MCP server name is required.');
      if (servers.some((server) => normalizeName(server.name).toLowerCase() === name.toLowerCase())) {
        throw new Error(`MCP server "${name}" already exists.`);
      }
      const timestamp = this.now();
      const server: IMcpServer = {
        ...draft,
        id: this.createId(),
        name,
                enabled: draft.enabled !== false && !name.startsWith('connector-'),
        created_at: timestamp,
        updated_at: timestamp,
      };
      servers.push(server);
      return cloneServer(server);
    });
  }

  update(id: string, data: Partial<McpServerDraft>): Promise<IMcpServer> {
    return this.mutate((servers) => {
      const index = servers.findIndex((server) => server.id === id);
      if (index < 0) throw new Error(`MCP server "${id}" was not found.`);
      const nextName = data.name === undefined ? servers[index].name : normalizeName(data.name);
      if (!nextName) throw new Error('MCP server name is required.');
      if (
        servers.some(
          (server, candidateIndex) =>
            candidateIndex !== index && normalizeName(server.name).toLowerCase() === nextName.toLowerCase()
        )
      ) {
        throw new Error(`MCP server "${nextName}" already exists.`);
      }
                const transportChanged =

        data.transport !== undefined && JSON.stringify(data.transport) !== JSON.stringify(servers[index].transport);
      const next = {
        ...servers[index],
        ...data,
        name: nextName,
        ...(transportChanged
                    ? {
                            ...(nextName.startsWith('connector-') ? {enabled:false} : {}),
              tools: undefined,
              last_test_status: undefined,
              last_test_at: undefined,
              last_connected: undefined,
              last_test_error: undefined,
            }

          : {}),
        updated_at: this.now(),
      };
      servers[index] = next;
      return cloneServer(next);
    });
  }

  async remove(id: string): Promise<void> {
    await this.mutate((servers) => {
      const index = servers.findIndex((server) => server.id === id);
      if (index < 0) return;
      servers.splice(index, 1);
    });
  }

  toggle(id: string): Promise<IMcpServer> {
    return this.mutate((servers) => {
      const index = servers.findIndex((server) => server.id === id);
      if (index < 0) throw new Error(`MCP server "${id}" was not found.`);
            const current = servers[index];
      if (current.name.startsWith('connector-') && !current.enabled && current.last_test_status !== 'connected') throw new Error('CONNECTOR_TEST_REQUIRED');
      const next = { ...current, enabled: !current.enabled, updated_at: this.now() };
      servers[index] = next;
      return cloneServer(next);
    });
  }

    /** Persist a toolset's first-run Guide Map only if the very same approved launch is still enabled.
   * This check is inside the registry write queue so uninstall/update cannot race a probe result.
   */
  recordDiscoveredTools(id: string, expectedTransport: IMcpServerTransport, tools: IMcpTool[]): Promise<boolean> {
    return this.mutate((servers) => {
      const index = servers.findIndex((server) => server.id === id);
      if (index < 0) return false;
      const server = servers[index];
                  if (!server.enabled || JSON.stringify(server.transport) !== JSON.stringify(expectedTransport)) return false;
      if (server.name.startsWith('connector-') && server.last_test_status !== 'connected') return false;
      const now = this.now();
      servers[index] = {
                ...server,
        // Guide Map stores only names and purposes; ToolSearch loads full schemas later.
        tools: tools.map(({ name, description }) => ({
          name,
          ...(description !== undefined ? { description } : {}),
        })),
        last_test_status: 'connected',
        last_test_at: now,
        last_connected: now,
        last_test_error: undefined,
        updated_at: now,
      };
      return true;
    });
  }

      /** Credential removal invalidates health and disables every preset sharing this exact endpoint. */
  invalidateConnectorEndpoint(url: string): Promise<void> {
    return this.mutate(servers => {
      for (const [index, server] of servers.entries()) {
        if (!server.name.startsWith('connector-') || server.transport.type==='stdio' || server.transport.url!==url) continue;
        servers[index]={...server,enabled:false,tools:[],last_test_status:'disconnected',last_test_at:undefined,last_connected:undefined,last_test_error:undefined,updated_at:this.now()};
      }
    });
  }

  recordTest(id: string, result: McpTestSnapshot, expectedTransport?: IMcpServerTransport, expectedUpdatedAt?: number): Promise<IMcpServer> {
    return this.mutate((servers) => {
      const index = servers.findIndex((server) => server.id === id);
      if (index < 0) throw new Error(`MCP server ${id} was not found.`);
                  if ((expectedTransport && JSON.stringify(servers[index].transport) !== JSON.stringify(expectedTransport)) || (expectedUpdatedAt !== undefined && servers[index].updated_at !== expectedUpdatedAt)) throw new Error('MCP_CONNECTION_CHANGED');
      const testedAt = result.testedAt ?? this.now();
      const next: IMcpServer = {
        ...servers[index],
        last_test_status: result.success ? 'connected' : 'error',
        last_test_at: testedAt,
        ...(result.success ? { last_connected: testedAt, tools: result.tools ?? [], last_test_error: undefined } : {}),
        ...(!result.success ? { last_test_error: result.error?.slice(0, 2_000) || 'MCP connection test failed.', ...(servers[index].name.startsWith('connector-') ? {enabled:false,tools:[]} : {}) } : {}),
        updated_at: this.now(),
      };
      servers[index] = next;
      return cloneServer(next);
    });
  }

  importMany(drafts: McpServerImport[]): Promise<IMcpServer[]> {
    return this.mutate((servers) => {
      const byName = new Map(servers.map((server) => [normalizeName(server.name).toLowerCase(), server]));
      const imported: IMcpServer[] = [];
      for (const draft of drafts) {
        const name = normalizeName(draft.name);
        if (!name || byName.has(name.toLowerCase())) continue;
        const timestamp = this.now();
        const server: IMcpServer = {
          ...draft,
          id: draft.id?.trim() || this.createId(),
          name,
          description: draft.description,
          enabled: draft.enabled ?? true,
          created_at: draft.created_at ?? timestamp,
          updated_at: timestamp,
          original_json: draft.original_json ?? JSON.stringify({ mcpServers: { [name]: draft.transport } }, null, 2),
        };
        servers.push(server);
        byName.set(name.toLowerCase(), server);
        imported.push(cloneServer(server));
      }
      return imported;
    });
  }

  private mutate<T>(operation: (servers: IMcpServer[]) => T | Promise<T>): Promise<T> {
    const result = this.writeQueue.then(async () => {
      const servers = ((await this.store.get('mcp.config')) ?? []).map(cloneServer);
      const value = await operation(servers);
      await this.store.set('mcp.config', servers);
      return value;
    });
    this.writeQueue = result.then(
      (): void => undefined,
      (): void => undefined
    );
    return result;
  }
}
