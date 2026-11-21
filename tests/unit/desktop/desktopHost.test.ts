import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

vi.mock('electron', () => ({
  app: { once: vi.fn(), getPath: vi.fn(() => process.cwd()) },
  dialog: { showMessageBox: vi.fn(), showOpenDialog: vi.fn() },
  BrowserWindow: vi.fn(),
  globalShortcut: { isRegistered: vi.fn(() => false), register: vi.fn(() => true), unregister: vi.fn() },
  screen: { screenToDipPoint: (point: unknown) => point },
}));

import { startDesktopControlMcpHost } from '@process/system/desktopAgent/desktopMcpHost';

describe('Windows Computer Use authenticated MCP host', () => {
  it.skipIf(process.platform !== 'win32')(
    'rejects unauthorized access and registers the live MCP tool schema',
    async () => {
      const host = await startDesktopControlMcpHost('desktop-auth-contract-test');
      try {
        expect((await fetch(host.url)).status).toBe(401);
        const authorization = host.headers[0].value;
        const transport = new SSEClientTransport(new URL(host.url), {
          requestInit: { headers: { Authorization: authorization } },
          eventSourceInit: {
            fetch: (input, init) =>
              fetch(input, {
                ...init,
                headers: { ...(init?.headers as Record<string, string>), Authorization: authorization },
              }),
          },
        });
        const client = new Client({ name: 'desktop-main-contract-test', version: '1.0.0' });
        await client.connect(transport);
        try {
          const toolNames = (await client.listTools()).tools.map((tool) => tool.name);
                    expect(toolNames).toHaveLength(17);
          expect(toolNames).toContain('desktop_windows');
          expect(toolNames).toContain('desktop_session_start');
          expect(toolNames).toContain('desktop_session_status');
          expect(toolNames).toContain('desktop_session_stop');
          expect(toolNames).toContain('desktop_focus');
          expect(toolNames).toContain('desktop_move');
          expect(toolNames).toContain('desktop_click');
                    expect(toolNames).toContain('desktop_drag');
          expect(toolNames).toContain('desktop_scroll');
          expect(toolNames).toContain('desktop_key');
          expect(toolNames).toContain('desktop_launch_app');
          expect(toolNames).toContain('desktop_type');
          expect(toolNames).toContain('desktop_screenshot');
          expect(toolNames).toContain('desktop_file_pick');
          expect(toolNames).toContain('desktop_file_read');
          expect(toolNames).toContain('desktop_file_edit');
          expect(toolNames).toContain('desktop_file_send');
          const status = await client.callTool({ name: 'desktop_session_status', arguments: {} });
          const content = status.content?.[0];
          if (!content || content.type !== 'text') throw new Error('Missing desktop MCP status text');
                    expect(JSON.parse(content.text)).toEqual({ active: false });
          // Real Win32 read-only enumeration is available without control approval.
          const windows = await client.callTool({ name: 'desktop_windows', arguments: {} });
          const listing = windows.content?.[0];
          if (!listing || listing.type !== 'text') throw new Error('Missing desktop windows result');
          expect(Array.isArray((JSON.parse(listing.text) as { windows: unknown[] }).windows)).toBe(true);
          // Input must fail closed when the user has not approved a target window.
          const click = await client.callTool({ name: 'desktop_click', arguments: { x: 5, y: 5 } });
          expect(click.isError).toBe(true);
          expect(click.content?.[0]).toMatchObject({ type: 'text', text: 'DESKTOP_SESSION_NOT_AUTHORIZED' });
        } finally {
          await client.close();
        }
      } finally {
        await host.close();
      }
    },
    20_000
  );
});
