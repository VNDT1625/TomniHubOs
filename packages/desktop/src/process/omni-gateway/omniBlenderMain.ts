/**
 * Main-process adapter for the optional signed Blender connector. Never loads package source
 * directly, never reads the agent pairing secret, and never accepts a model-selected launch.
 * Only the catalog's enabled, package-owned connection may be launched through the existing
 * secret resolver. ConnectorToolGate makes the final decision on every action.
 */
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getMcpRegistry } from '@process/resources/mcpRegistry/mcpRegistryBridge';
import { resolveCatalogTransport } from '@process/resources/mcpRegistry/packageMcpLaunch';
import { stdioServerEnv } from '@process/resources/nativePlatform/mcpDrivers';
import { getConnectorToolGate } from '@process/connectors/gate';
import type { OmniBlenderBridge } from './omniBlenderTools';

const PACKAGE_ID = 'com.tomni.connector.blender';
const CONNECTION_ID = 'blender-mcp';
const CATALOG_ID = `pkgconn:${PACKAGE_ID}:${CONNECTION_ID}`;
const MAX_RESULT_BYTES = 1024 * 1024;
const READ_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 125_000;

const getReady = async () => {
  const entry = (await getMcpRegistry().list()).find((item) => item.id === CATALOG_ID && item.enabled);
  const gate = getConnectorToolGate();
  if (!entry || !gate) throw new Error('BLENDER_NOT_CONNECTED');
  return { entry, gate };
};

const classify = async (name: string) => {
  if (!/^[a-z][a-z0-9_]{0,79}$/.test(name)) throw new Error('CONNECTOR_TOOL_DENIED');
  const { entry, gate } = await getReady();
  const owner = await gate.index.resolve(`mcp__${entry.name}__${name}`);
  // Untrusted, unclassified, disabled, or removed packages never inherit "read".
  if (!owner || owner.packageId !== PACKAGE_ID || owner.connectionId !== CONNECTION_ID ||
      owner.classificationSource !== 'manifest') throw new Error('CONNECTOR_TOOL_DENIED');
  return { entry, gate, owner };
};

const usingConnector = async <T>(run: (client: Client) => Promise<T>): Promise<T> => {
  const { entry } = await getReady();
  const resolved = await resolveCatalogTransport(entry);
  if (resolved.transport.type !== 'stdio') throw new Error('CONNECTOR_TRANSPORT_DENIED');
  const transport = new StdioClientTransport({
    command: resolved.transport.command,
    args: resolved.transport.args ?? [],
    ...(resolved.transport.cwd ? { cwd: resolved.transport.cwd } : {}),
    env: stdioServerEnv(resolved.transport.env),
    stderr: 'pipe',
  });
  // Consume stderr to prevent a child process from blocking on a full pipe.
  transport.stderr?.on('data', (): void => undefined);
  const client = new Client({ name: 'tomny-omni-blender', version: '1.0.0' });
  try {
    await client.connect(transport, { timeout: READ_TIMEOUT_MS });
    return await run(client);
  } finally {
    await client.close().catch(async () => { await transport.close().catch((): void => undefined); });
  }
};

export const createOmniBlenderMainBridge = (): OmniBlenderBridge => ({
  status: async () => {
    try {
      const { entry } = await getReady();
      return { packageId: PACKAGE_ID, connectionId: CONNECTION_ID, enabled: true,
        serverName: entry.name, note: 'Package enabled; Blender pairing is verified by a real tool call.' };
    } catch {
      return { packageId: PACKAGE_ID, connectionId: CONNECTION_ID, enabled: false,
        note: 'Install Tomny Blender Support and approve Connect in TomniHubOS.' };
    }
  },
  tools: async () => usingConnector(async (client) => {
    const available = await client.listTools(undefined, { timeout: READ_TIMEOUT_MS });
    const items = [];
    for (const item of available.tools.slice(0, 64)) {
      const check = await classify(item.name).catch((): undefined => undefined);
      if (!check) continue;
      items.push({
        name: item.name, description: item.description,
        toolClass: check.owner.toolClass, requiresApproval: check.owner.toolClass !== 'read',
        inputSchema: item.inputSchema,
      });
    }
    return { tools: items, count: items.length };
  }),
  call: async (sessionId, name, input) => {
    const { entry, gate } = await classify(name);
    const requestId = `omni-blender-${randomUUID()}`;
    gate.beginRun(requestId, { conversationId: sessionId });
    try {
      const verdict = await gate.evaluate({
        requestId, tool: `mcp__${entry.name}__${name}`, input,
      });
      if (verdict.action === 'ask') throw new Error('APPROVAL_REQUIRED');
      if (verdict.action === 'deny') throw new Error('CONNECTOR_TOOL_DENIED');
      return await usingConnector(async (client) => {
        const response = await client.callTool({ name, arguments: input }, undefined, { timeout: CALL_TIMEOUT_MS });
        if (Buffer.byteLength(JSON.stringify(response), 'utf8') > MAX_RESULT_BYTES)
          throw new Error('BLENDER_RESULT_TOO_LARGE');
        return response;
      });
    } finally {
      gate.endRun(requestId);
    }
  },
});
