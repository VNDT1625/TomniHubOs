import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { OwnedStdioTransport as StdioClientTransport } from '@process/resources/nativePlatform/ownedStdioTransport';
import { CallToolResultSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { IMcpServer } from '@/common/config/storage';
import { packageCatalogPermission, packageExecutionPermission } from '@/common/types/platform/packageToolExposure';
import { qualifyRegistryToolName } from '@process/capabilityMap/registryCatalog';
import { getConnectorToolGate, type ConnectorToolGate } from '@process/connectors/gate';
import { parsePackageConnectionMcpId } from '@process/resources/mcpRegistry/packageMcpSync';
import { redactResolvedSecrets, resolveCatalogTransport } from '@process/resources/mcpRegistry/packageMcpLaunch';
import { redactSecretText } from '@process/agentRuntime/agentMesh/security/secretFirewall';

import { packageAvailability, packageCapabilityReady, packageCapabilityError, type PackageCapabilityAvailability } from './packageCapabilityAvailability';

type Permission = (name: string) => boolean | undefined;
type Connection = {
  list: () => Promise<Tool[]>;
  call: (name: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<CallToolResult>;
  close: () => Promise<void>;
  secrets: readonly string[];
};
type Dependencies = {
    list: () => Promise<readonly IMcpServer[]>;
  availability: (id: string, version?: string) => Promise<PackageCapabilityAvailability>;
  gate: () => ConnectorToolGate | undefined;
  connect: (entry: IMcpServer, active: () => boolean, recheck: () => Promise<void>) => Promise<Connection>;
};
const denied = () => { throw new Error('PACKAGE_TOOL_DENIED'); };
const normalized = (name: string) => qualifyRegistryToolName(name, 'probe')?.toLowerCase();
const fingerprint = (entry: IMcpServer) => JSON.stringify([entry.id, entry.name, entry.extension?.version, entry.transport]);
const permitted = (entry: IMcpServer, qualified: string, permission: Permission) =>
  permission('capability:packages') !== false &&
  permission(packageCatalogPermission(entry.id)) === true &&
  permission(packageExecutionPermission(entry)) === true &&
  permission(qualified) !== false;

export function createPackageToolExecutor(deps: Dependencies) {
  let busy = false;
  return async (request: {
    registryId: string; tool: string; input: Record<string, unknown>; sessionId: string;
    operation?: 'describe' | 'call';
    active: () => boolean; signal: AbortSignal; permission: Permission;
    approve: (label: string, detail: string, active: () => boolean) => Promise<boolean>;
  }): Promise<CallToolResult> => {
    if (busy) throw new Error('PACKAGE_TOOL_BUSY');
    busy = true;
    let conn: Connection | undefined;
    let gate: ConnectorToolGate | undefined;
    const runId = 'external-package-' + randomUUID();
    try {
      const owner = parsePackageConnectionMcpId(request.registryId);
      if (!owner || !request.active() || request.signal.aborted) return denied();
            const packageStatus = await deps.availability(owner.packageId);
      if(!packageCapabilityReady(packageStatus)) return {isError:true,content:[{type:'text',text:JSON.stringify(packageCapabilityError(packageStatus))}]};
      const entries = await deps.list();
      const selected = entries.find(item => item.id === request.registryId);
      const entry = selected ? structuredClone(selected) : undefined;
      // Start with signed, manifest-classified read tools on existing local stdio connectors.
      if (!entry?.enabled || !entry.extension?.version || entry.transport.type !== 'stdio' ||
          !entry.tools?.some(tool => tool.name === request.tool)) return denied();
      const name = qualifyRegistryToolName(entry.name, request.tool);
      if (!name || !permitted(entry, name, request.permission) ||
          entries.filter(item => normalized(item.name) === normalized(entry.name)).length !== 1) return denied();
      gate = deps.gate();
      if (!gate) return denied();
      const selectedGate = gate;
      const active = () => request.active() && !request.signal.aborted &&
        deps.gate() === selectedGate && permitted(entry, name, request.permission);
      const check = async () => {
        if (!active()) return denied();
                const status=await deps.availability(owner.packageId,entry.extension?.version);
        if(!packageCapabilityReady(status)) throw Error(packageCapabilityError(status).error);
        const latest = await deps.list();
        const current = latest.find(item => item.id === entry.id);
        if (!current?.enabled || fingerprint(current) !== fingerprint(entry) ||
            !current.tools?.some(tool => tool.name === request.tool) ||
            latest.filter(item => normalized(item.name) === normalized(entry.name)).length !== 1) return denied();
        const facts = await selectedGate.index.resolve(name);
        if (!facts || facts.packageId !== owner.packageId || facts.connectionId !== owner.connectionId ||
            facts.tool !== request.tool || facts.classificationSource !== 'manifest' || facts.toolClass !== 'read') return denied();
        if (request.operation !== 'describe') {
          const verdict = await selectedGate.evaluate({ requestId: runId, tool: name, input: request.input });
          if (verdict.action !== 'none') return denied();
        }
        if (!active()) return denied();
      };
      selectedGate.beginRun(runId, { conversationId: request.sessionId });
      await check();
      // No process launch before the person sees the precise call. Do not truncate approval input.
      const detail = JSON.stringify(request.input, null, 2);
      const label = (request.operation === 'describe' ? 'Inspect schema: ' : 'Execute: ') + name;
      if (detail.length > 7000 || !(await request.approve(label, redactSecretText(detail).text, active))) return denied();
      await check();
      conn = await deps.connect(entry, active, check);
      await check();
      const live = (await conn.list()).filter(tool => tool.name === request.tool);
      if (live.length !== 1 || live[0].annotations?.destructiveHint === true) return denied();
            await check();
      const finish = async (answer: CallToolResult): Promise<CallToolResult> => {
        const closing = conn;
        conn = undefined;
        await closing?.close();
        await check();
        return answer;
      };
      if (request.operation === 'describe') {
        const schema = JSON.stringify({ name: live[0].name, inputSchema: live[0].inputSchema });
        if (Buffer.byteLength(schema, 'utf8') > 64 * 1024) return denied();
        const cleaned = redactSecretText(redactResolvedSecrets(schema, conn.secrets)).text;
        if (cleaned !== schema) return denied();
        return await finish({ content: [{ type: 'text', text: schema }] });
      }
      const response = await conn.call(request.tool, request.input, request.signal);
      await check();
      // Generic output is bounded and text-only. Do not forward arbitrary resource/image blocks.
      const raw = JSON.stringify(response);
      if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024 || response.content.some(item => item.type !== 'text')) return denied();
            return await finish({
        content: response.content.map(item => ({
          type: 'text' as const,
          text: redactSecretText(redactResolvedSecrets((item as { text: string }).text, conn?.secrets ?? [])).text,
        })),
        ...(response.isError ? { isError: true } : {}),
      });
        } catch(cause) {
      if(cause instanceof Error && ['PACKAGE_NOT_INSTALLED','PACKAGE_NOT_ACTIVE','PACKAGE_STATUS_UNAVAILABLE'].includes(cause.message)) {
        const owner=parsePackageConnectionMcpId(request.registryId);
        return {isError:true,content:[{type:'text',text:JSON.stringify({error:cause.message,packageId:owner?.packageId,message:'Package is no longer available. Install or enable it in Tomny Store.'})}]};
      }
      throw cause;
    } finally {
      gate?.endRun(runId);
      try { await conn?.close(); } finally { busy = false; }
    }
  };
}

export const createMainPackageToolExecutor = () => createPackageToolExecutor({
    list: async () => (await import('@process/resources/mcpRegistry/mcpRegistryBridge')).getMcpRegistry().list(),
  availability: (id,version)=>packageAvailability(id,undefined,'connector',version),
  gate: getConnectorToolGate,
  connect: async (entry, active, recheck) => {
    const resolved = await resolveCatalogTransport(entry);
    if (!active() || resolved.transport.type !== 'stdio') return denied();
    const { stdioServerEnv } = await import('@process/resources/nativePlatform/mcpDrivers');
        await recheck();
    if (!active()) return denied();
    const transport = new StdioClientTransport({
      command: resolved.transport.command,
      args: resolved.transport.args ?? [],
      cwd: resolved.transport.cwd,
      env: stdioServerEnv(resolved.transport.env),
      stderr: 'pipe',
    });
    const client = new Client({ name: 'tomny-external-package-tool', version: '1.0.0' });
    transport.stderr?.on('data', (): void => undefined);
    const close = async () => { await client.close().catch(async () => { await transport.close().catch((): void => undefined); }); };
    try {
      await client.connect(transport, { timeout: 20000 });
      if (!active()) return denied();
      return {
        list: async () => (await client.listTools(undefined, { timeout: 20000 })).tools,
        call: async (name, input, signal) => CallToolResultSchema.parse(await client.callTool({ name, arguments: input }, CallToolResultSchema, { signal, timeout: 120000 })),
        close,
        secrets: [...resolved.secrets, ...Object.values(resolved.transport.env ?? {})].filter(Boolean),
      };
    } catch (error) { await close(); throw error; }
  },
});
