import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import type { CoreMcpServer } from '@process/experimentalCore/adapters';
import { type PlanRun } from './planRun';

export const PLAN_HOST_NAME = 'tomny_plan';

/** One private host per active approved execution. The caller cannot choose a different project or plan. */
export async function startPlanToolHost(run: PlanRun): Promise<{ server: CoreMcpServer; close: () => Promise<void> }> {
  const token = Buffer.from('Bearer ' + randomUUID() + randomUUID());
  const connections = new Map<string, { transport: SSEServerTransport; mcp: McpServer }>();
  let closed = false;
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (closed || auth.length !== token.length || !timingSafeEqual(auth, token)) {
      res.writeHead(401).end(); return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/sse') {
      if (connections.size >= 4) { res.writeHead(429).end(); return; }
      const transport = new SSEServerTransport('/message', res);
      const mcp = new McpServer({ name: PLAN_HOST_NAME, version: '1.0.0' });
      mcp.tool('plan', 'Read the approved project plan (operation=status), read one approved planning document (operation=context, phaseId), get advisory dependency/resource scheduling (operation=schedule, maxAgents, offset, limit), read a saved draft (operation=worker_report, taskId), or save an explicit checkpoint (operation=checkpoint). Include completed step evidence, remaining work and summary. Checkpoint must be the final work tool before stopping.', {
        operation: z.enum(['status', 'checkpoint', 'context', 'schedule', 'worker_report']),
        taskId:z.string().regex(/^[1-9]\d*(?:\.[1-9]\d*)*$/u).optional(),
        maxAgents:z.number().int().min(1).max(4).optional(),
        phaseId: z.string().max(48).optional(),
        summary: z.string().max(2400).optional(),
                remaining: z.string().max(1600).optional(),
        blocker: z.string().min(1).max(1000).optional(),
        steps: z.array(z.object({
          id: z.string().regex(/^[1-9]\d*(?:\.[1-9]\d*)*$/u),
          status: z.enum(['pending', 'running', 'waiting_user', 'blocked', 'completed', 'failed', 'skipped']),
          question:z.object({question:z.string().max(1000),reason:z.string().max(1000),options:z.array(z.string().max(300)).max(6).optional(),recommendation:z.string().max(1000).optional()}).strict().optional(),
          blockedReason:z.string().max(1000).optional(),
          evidence: z.string().max(1000).optional(),
        }).strict()).max(100).optional(),
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }, async input => {
        try { return { content: [{ type: 'text' as const, text: JSON.stringify(await run.call(input)) }] }; }
        catch { return { isError: true, content: [{ type: 'text' as const, text: 'Plan operation refused. Check required fields, step IDs, evidence, pending tools, and workspace access.' }] }; }
      });
      connections.set(transport.sessionId, { transport, mcp });
      transport.onclose = () => { connections.delete(transport.sessionId); };
      await mcp.connect(transport);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/message') {
      const entry = connections.get(url.searchParams.get('sessionId') ?? '');
      if (!entry) { res.writeHead(404).end(); return; }
      await entry.transport.handlePostMessage(req, res);
      return;
    }
    res.writeHead(404).end();
  };
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); });
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('PLAN_HOST_UNAVAILABLE'));
    });
  });
  return {
    server: { name: PLAN_HOST_NAME, url: 'http://127.0.0.1:' + port + '/sse', headers: [{ name: 'Authorization', value: token.toString() }], deferred: false,
      toolGuide: [{ name: 'plan', description: 'Read and checkpoint the current approved Plan before stopping.' }] },
    close: async (): Promise<void> => {
      if (closed) return;
      closed = true;
      run.close();
      const all = [...connections.values()]; connections.clear();
      await Promise.allSettled(all.map(entry => entry.mcp.close()));
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}
