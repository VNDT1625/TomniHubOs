import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { startOmniGatewayHost } from '@/process/omni-gateway/omniGatewayHost';
import type { OmniAuthMode } from '@/process/omni-gateway/auth/authTypes';

describe('Gateway transport isolation', () => {
  it('does not let anonymous or other authenticated clients reuse a privileged MCP transport', async () => {
    let mode: OmniAuthMode = 'mixed';
    const local = 'local-test-credential';
    const web = 'web-test-credential';
    const oauth = 'oauth-test-credential';
    const host = await startOmniGatewayHost({
      port: 0, localBearerToken: local, getAuthMode: () => mode,
      isExternalBearerValid: candidate => candidate === web,
      isOAuthTokenValid: async candidate => candidate === oauth,
      buildIdeServer: () => {
        const server = new McpServer({ name: 'isolation-test', version: '1.0.0' });
        server.tool('fixture_read', 'Test transport identity', {}, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
        return server;
      },
    });
    const client = new Client({ name: 'transport-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(host.ideMcpUrl), { requestInit: { headers: { Authorization: 'Bearer ' + web } } });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['fixture_read']);
      const send = (credential?: string) => fetch(host.ideMcpUrl, {
        method: 'POST', headers: {
          'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          'Mcp-Session-Id': transport.sessionId!, ...(credential ? { Authorization: 'Bearer ' + credential } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 123, method: 'tools/list', params: {} }),
      });
      for (const credential of [local, oauth]) {
        const response = await send(credential);
        expect(response.status).toBe(403);
        await response.text();
      }
      mode = 'none';
      const anonymous = await send();
      expect(anonymous.status).toBe(403);
      await anonymous.text();
      mode = 'mixed';
      expect((await client.listTools()).tools).toHaveLength(1);
    } finally {
      await client.close();
      await host.close();
    }
  });
});
