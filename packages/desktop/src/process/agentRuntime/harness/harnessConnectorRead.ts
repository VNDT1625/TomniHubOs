import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { HarnessStageConnector } from '@/common/types/harnessPackage';
import type { IMcpServer, TChatConversation } from '@/common/config/storage';
import { readCapabilityMode } from '@/common/config/storage';
import { redactSecretText } from '@process/agentRuntime/agentMesh/security';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';

export type HarnessReadPorts = {
  conversation(id: string): Promise<TChatConversation | undefined>;
  servers(): Promise<readonly IMcpServer[]>;
  gate(): import('@process/connectors/gate').ConnectorToolGate | undefined;
  call(server: IMcpServer, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<string>;
};

const argsSchema = z.record(z.string().min(1).max(120), z.unknown());
/** A signed mechanism can request only its declared read-only connector and only from a manually attached chat.
 * No conversation prompt, history, secrets, arbitrary URL or launch arguments are passed to the connector.
 */
export async function readHarnessConnector(binding: HarnessStageConnector, runId: string, config: Record<string, unknown>, signal: AbortSignal, ports: HarnessReadPorts): Promise<string> {
  signal.throwIfAborted();
  const id = 'pkgconn:' + binding.packageId + ':' + binding.connectionId;
    const verifyAttachment = async () => {
  const conversation = await ports.conversation(runId);
  if (!conversation || conversation.type !== 'tomnyagentic' || (conversation.extra.tomny_core_target_id && conversation.extra.tomny_core_target_id !== 'tomny') || (conversation.extra.surface && conversation.extra.surface !== 'chat')) throw new Error('HARNESS_CONNECTOR_CHAT_REQUIRED');
  const extra = conversation.extra as Record<string, unknown>;
  // The automatic attachment pool is not affirmative consent to transmit pipeline data.
  if (readCapabilityMode(extra.capabilityMode) === 'auto') throw new Error('HARNESS_CONNECTOR_MANUAL_REQUIRED');
  const attached = ['session_mcp_servers', 'selected_session_mcp_servers'].some(key => Array.isArray(extra[key]) && (extra[key] as unknown[]).some(value => value && typeof value === 'object' && (value as { id?: unknown }).id === id));
    if (!attached) throw new Error('HARNESS_CONNECTOR_NOT_ATTACHED');
  };
  await verifyAttachment();
  const gate = ports.gate();
  if (!gate) throw new Error('HARNESS_CONNECTOR_GATE_UNAVAILABLE');
  const server = (await ports.servers()).find(item => item.id === id && item.enabled);
  if (!server) throw new Error('HARNESS_CONNECTOR_UNAVAILABLE');
  const qualified = 'mcp__' + server.name + '__' + binding.tool;
  const args = argsSchema.parse(config.connectorInput ?? {});
  const serialized = JSON.stringify(args);
  if (Buffer.byteLength(serialized) > 16000 || hasPlaceholderRef(args) || redactSecretText(serialized).findings.length) throw new Error('HARNESS_CONNECTOR_INPUT_DENIED');
  const verify = async () => {
        signal.throwIfAborted();
    await verifyAttachment();
    const resolved = await gate.index.resolve(qualified);
    if (!resolved || resolved.packageId !== binding.packageId || resolved.connectionId !== binding.connectionId || resolved.tool !== binding.tool || resolved.classificationSource !== 'manifest' || resolved.toolClass !== 'read') throw new Error('HARNESS_CONNECTOR_READ_ONLY');
    const current = (await ports.servers()).find(item => item.id === id && item.enabled);
    if (!current || JSON.stringify(current.transport) !== JSON.stringify(server.transport)) throw new Error('HARNESS_CONNECTOR_CHANGED');
    signal.throwIfAborted();
  };
  const requestId = 'harness-read-' + randomUUID();
  gate.beginRun(requestId, { conversationId: runId });
  try {
    await verify();
    const verdict = await gate.evaluate({ requestId, tool: qualified, input: args });
    if (verdict.action !== 'none') throw new Error('HARNESS_CONNECTOR_APPROVAL_REQUIRED');
    await verify();
    const result = await ports.call(server, binding.tool, args, signal);
    await verify();
    return redactSecretText(result).text.slice(0, 16000);
  } finally { gate.endRun(requestId); }
}

/** Use only the approved catalog transport. HTTPS HTTP-stream and signed stdio connections are supported.
 * Never reuse a package's secret at a module-selected address.
 */
export async function callHarnessRead(server: IMcpServer, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  const [{ Client }, { OwnedStdioTransport: StdioClientTransport }, { StreamableHTTPClientTransport }, { resolveCatalogTransport, redactResolvedSecrets }, { stdioServerEnv }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
        import('@process/resources/nativePlatform/ownedStdioTransport'),
    import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
    import('@process/resources/mcpRegistry/packageMcpLaunch'),
    import('@process/resources/nativePlatform/mcpDrivers'),
  ]);
  signal.throwIfAborted();
  const resolved = await resolveCatalogTransport(server);
  const transport = resolved.transport;
  const client = new Client({ name: 'tomny-harness-read', version: '1.0.0' });
  let connection: import('@modelcontextprotocol/sdk/shared/transport.js').Transport;
  if (transport.type === 'stdio') {
    const stdio = new StdioClientTransport({ command: transport.command, args: transport.args ?? [], cwd: transport.cwd, env: stdioServerEnv(transport.env), stderr: 'pipe' });
    stdio.stderr?.on('data', () => undefined);
    connection = stdio;
  } else {
    const endpoint = new URL(transport.url);
    if (transport.type !== 'http' || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) throw new Error('HARNESS_CONNECTOR_TRANSPORT_DENIED');
    connection = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: transport.headers, redirect: 'error', signal },
      fetch: (url, init) => {
        const target = new URL(typeof url === 'string' ? url : url.href);
        if (target.href !== endpoint.href) throw new Error('HARNESS_CONNECTOR_DESTINATION_DENIED');
        return fetch(url, { ...init, redirect: 'error', signal });
      },
    });
  }
  const cancel = () => { void client.close().catch((): undefined => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    await client.connect(connection, { timeout: 3000, signal });
    signal.throwIfAborted();
    const listed = await client.listTools(undefined, { timeout: 3000, signal });
    if (!listed.tools.some(item => item.name === tool && item.annotations?.destructiveHint !== true)) throw new Error('HARNESS_CONNECTOR_TOOL_UNAVAILABLE');
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 3000, signal });
    if (result.isError) throw new Error('HARNESS_CONNECTOR_FAILED');
    const output = JSON.stringify(result.content);
    if (Buffer.byteLength(output) > 64000) throw new Error('HARNESS_CONNECTOR_RESULT_LIMIT');
    const declared = Object.values(server.transport.type === 'stdio' ? server.transport.env ?? {} : server.transport.headers ?? {}).filter(value => value.length >= 6);
    return redactResolvedSecrets(output, [...resolved.secrets, ...declared].filter(Boolean)).slice(0, 16000);
  } catch { throw new Error('HARNESS_CONNECTOR_FAILED'); }
  finally { signal.removeEventListener('abort', cancel); await client.close().catch((): undefined => undefined); await connection.close().catch((): undefined => undefined); }
}
