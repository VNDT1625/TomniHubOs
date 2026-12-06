import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { toolNameAllowed } from '@process/toolselect/builtinToolCatalog';
import type { CoreMcpServer } from '@process/experimentalCore/adapters/coreAdapter';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import { workflowBlocksConnectorTool } from '@process/connectors/gate';
import { sharedToolRequiresInteractiveApproval } from '@/common/types/platform/sharedToolCatalog';

/** A run's tool set is resolved by the Surface Registry BEFORE this dispatcher is constructed. */
export type WorkflowDispatchDeps = Readonly<{
  servers: readonly CoreMcpServer[];
  patterns: readonly string[];
}>;

export type WorkflowToolDispatcher = Readonly<{
  invoke: (tool: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
    describe: (tool: string) => Promise<Record<string, unknown>>;
  list: () => Promise<Array<Record<string, unknown>>>;
  close: () => Promise<void>;
}>;

/** Do not permit recursion, tool-grant discovery, or credential-control through a child workflow. */
const forbidden = (name: string): boolean =>
    sharedToolRequiresInteractiveApproval(name) ||
  name.startsWith('workflow_') ||
  name === 'tools_search' ||
  name === 'tools_recall' ||
  name === 'tools_guide' ||
  name.startsWith('agent_') ||
  name.startsWith('tomny_secret_');

const loopbackEndpoint = (server: CoreMcpServer): URL => {
  if (!('url' in server)) throw new Error('WORKFLOW_UNSUPPORTED_TOOL_TRANSPORT');
  const url = new URL(server.url);
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost' && url.hostname !== '[::1]') ||
    url.username ||
    url.password
  )
    throw new Error('WORKFLOW_REMOTE_HOST_NOT_ALLOWED');
  return url;
};

const connect = async (server: CoreMcpServer): Promise<Client> => {
  const url = loopbackEndpoint(server);
  const headers =
    'headers' in server ? Object.fromEntries((server.headers ?? []).map(({ name, value }) => [name, value])) : {};
  const transport = new SSEClientTransport(url, {
    requestInit: { headers, redirect: 'error' },
    eventSourceInit: {
      // Node EventSource needs a fetch implementation that forwards the loopback auth header.
      fetch: (input, init) => {
        const address = typeof input === 'string' ? input : input.href;
        const target = new URL(address);
        if (
          (target.hostname !== '127.0.0.1' && target.hostname !== 'localhost' && target.hostname !== '[::1]') ||
          (target.protocol !== 'http:' && target.protocol !== 'https:')
        )
          throw new Error('WORKFLOW_REDIRECT_BLOCKED');
        return fetch(input, {
          ...init,
          redirect: 'error',
          headers: { ...(init?.headers as Record<string, string>), ...headers },
        });
      },
    },
  });
  const client = new Client({ name: 'tomny-workflow-child', version: '1.0.0' });
  try {
    await client.connect(transport);
    return client;
  } catch (error) {
    await client.close().catch((): void => undefined);
    throw error;
  }
};

/** A connection that misses this budget is abandoned, so a silent server cannot hold the whole run's tool map. */
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Connects one server within {@link CONNECT_TIMEOUT_MS}. Failure or timeout yields undefined and only this server's
 * tools become unavailable. A connection that completes after the budget is closed at once, never leaked.
 */
const connectOrUndefined = async (server: CoreMcpServer): Promise<Client | undefined> => {
  let expired = false;
  const attempt = connect(server).then(
    (client): Client | undefined => {
      if (!expired) return client;
      void client.close().catch((): void => undefined);
      return undefined;
    },
    (): undefined => {
      console.warn(`[WorkflowTool] MCP server ${server.name} is unavailable for this run.`);
      return undefined;
    }
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      console.warn(`[WorkflowTool] MCP server ${server.name} did not connect in time.`);
      resolve(undefined);
    }, CONNECT_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([attempt, budget]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Only Main-resolved local MCP servers may be contacted. Each name is verified
 * against the exact Surface tool patterns AND live server tool enumeration.
 */
export const createWorkflowToolDispatcher = (deps: WorkflowDispatchDeps): WorkflowToolDispatcher => {
  const clients = new Set<Client>();
  const unique = new Map<string, CoreMcpServer>();
  for (const server of deps.servers) {
    if (server.name !== 'tomny-workflow' && !unique.has(server.name)) unique.set(server.name, server);
  }
  let closed = false;
  let toolMapPromise: Promise<Map<string, Client>> | undefined;
  const descriptions = new Map<string, Record<string, unknown>>();
  const mapTools = (): Promise<Map<string, Client>> => {
    toolMapPromise ??= (async () => {
      const tools = new Map<string, Client>();
      for (const server of unique.values()) {
        // A remote or stdio-only MCP host cannot be silently promoted into a new
        // subprocess or network egress by a workflow. It remains directly callable.
        if (!('url' in server)) continue;
        let endpoint: URL;
        try {
          endpoint = loopbackEndpoint(server);
        } catch {
          continue;
        }
        if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') continue;
        // oxlint-disable-next-line no-await-in-loop -- deterministic first-authorized host wins a colliding tool name.
        const client = await connectOrUndefined(server);
        // One unreachable or silent server must not disable the healthy servers of the same run.
                if (!client) continue;
        if (closed) { await client.close().catch((): void => undefined); break; }
        clients.add(client);
        // oxlint-disable-next-line no-await-in-loop -- list only after connecting this same scoped host.
        const listed = await client.listTools().catch((): undefined => undefined);
        if (!listed) continue;
        for (const tool of listed.tools) {
          // A connector tool that runs code or deletes data is never offered to a workflow: no person can approve it.
          // oxlint-disable-next-line no-await-in-loop -- one cached lookup per listed tool
          if (await workflowBlocksConnectorTool(server.name, tool.name)) continue;
          if (!forbidden(tool.name) && toolNameAllowed(tool.name, deps.patterns) && !tools.has(tool.name)) {
            tools.set(tool.name, client);
            descriptions.set(tool.name, {
              tool: tool.name,
              description: tool.description?.slice(0, 600) ?? '',
              inputSchema: tool.inputSchema,
              ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
              outputAdapters: {
                raw: 'Native MCP content array',
                mcpText: 'The text of exactly one MCP text content block',
                mcpJson: 'Parsed JSON from exactly one MCP text content block (fails closed if not JSON)',
              },
              resultReferences: 'Use workflow whenExpr operands (kind=step) and inputFrom bindings',
            });
          }
        }
      }
      return tools;
    })();
    return toolMapPromise;
  };
    return {
    list: async () => {
      if (closed) throw new Error('WORKFLOW_CANCELLED');
      await mapTools();
      if (closed) throw new Error('WORKFLOW_CANCELLED');
      return [...descriptions.values()].slice(0, 128).map(item => ({ tool: item.tool, description: item.description }));
    },
    describe: async (tool) => {
      if (closed || forbidden(tool) || !toolNameAllowed(tool, deps.patterns)) {
        throw new Error('WORKFLOW_TOOL_NOT_GRANTED');
      }
      await mapTools();
      const descriptor = descriptions.get(tool);
      if (!descriptor) throw new Error('WORKFLOW_TOOL_NOT_AVAILABLE');
      const serialized = JSON.stringify(descriptor);
      if (serialized.length > 12_000)
        return {
          tool,
          description: descriptor.description,
          outputAdapters: descriptor.outputAdapters,
          schemaOmitted: true,
          reason: 'Adapter schema exceeds its response budget',
        };
      return descriptor;
    },
    invoke: async (tool, input, signal) => {
      if (closed || signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            if (forbidden(tool) || sharedToolRequiresInteractiveApproval(tool, input) || !toolNameAllowed(tool, deps.patterns)) throw new Error('WORKFLOW_TOOL_NOT_GRANTED');
      const client = (await mapTools()).get(tool);
      if (!client) throw new Error('WORKFLOW_TOOL_NOT_AVAILABLE');
      if (signal.aborted || closed) throw new Error('WORKFLOW_CANCELLED');
      // A child has no channel for the per-use approval a secret placeholder needs, so the call is refused (AP-17).
      if (hasPlaceholderRef(input)) throw new Error('WORKFLOW_PLACEHOLDER_REFUSED');
      const reply = await client.callTool({ name: tool, arguments: input }, undefined, { signal, timeout: 60_000 });
      if (reply.isError) {
        throw new Error(JSON.stringify(reply.content).slice(0, 2_000));
      }
      return reply.content;
    },
    close: async () => {
      closed = true;
      await Promise.all([...clients].map((client) => client.close().catch((): void => undefined)));
      clients.clear();
    },
  };
};
