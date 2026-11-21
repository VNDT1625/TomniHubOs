/** Authenticated, per-conversation Main-process MCP host for Windows Computer Use. */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { app, dialog } from 'electron';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { windowsDesktopNative, type DesktopNative } from './desktopNative';
import { createDesktopAudit } from './desktopAudit';
import { createDesktopFiles, type DesktopFiles } from './desktopFiles';
import { createDesktopController } from './desktopController';
import { createDesktopOverlay } from './desktopOverlay';
import { createDesktopControlMcpServer, type LaunchApp } from './desktopControlServer';

type DesktopHost = {
  url: string;
  headers: { name: string; value: string }[];
  close: () => Promise<void>;
};
const running = new Map<string, Promise<DesktopHost>>();
const secureEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const launchApprovedApp: LaunchApp = async (name) => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  const executable = {
    notepad: 'notepad.exe',
    calculator: 'calc.exe',
    paint: 'mspaint.exe',
    explorer: 'explorer.exe',
  } as const;
  let path: string;
  if (name === 'choose') {
    const selected = await dialog.showOpenDialog({
      title: 'Choose a Windows application to open',
      buttonLabel: 'Choose application',
      properties: ['openFile'],
      filters: [{ name: 'Windows applications', extensions: ['exe'] }],
    });
    if (selected.canceled || selected.filePaths.length !== 1) throw new Error('DESKTOP_APP_SELECTION_CANCELLED');
    path = selected.filePaths[0];
  } else {
    path = executable[name];
  }
  const decision = await dialog.showMessageBox({
    type: 'warning',
    title: 'Open application with Tomny?',
    message: 'Allow the agent to open this application?',
    detail: path,
    buttons: ['Open', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (decision.response !== 0) throw new Error('DESKTOP_APP_LAUNCH_DENIED');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(path, [], { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
    child.once('error', reject);
  });
  return name;
};

const createHost = async (sessionId: string, workspace?: string): Promise<DesktopHost> => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  const authorization = 'Bearer ' + randomUUID();
  const sessions = new Map<string, SSEServerTransport>();
  const audit = createDesktopAudit(app.getPath('userData'), sessionId);
  const auditedNative: DesktopNative = async (request) => {
    const windowId = 'windowId' in request ? request.windowId : undefined;
    await audit(request.operation, 'requested', windowId);
    try {
      const result = await windowsDesktopNative(request);
      await audit(request.operation, 'completed', windowId);
      return result;
    } catch (error) {
      await audit(request.operation, 'failed', windowId).catch((): void => undefined);
      throw error;
    }
  };
  let controller: ReturnType<typeof createDesktopController>;
  const baseUi = createDesktopOverlay(() => controller.stop());
  controller = createDesktopController(auditedNative, {
    ...baseUi,
    approve: async (window) => {
      const permitted = await baseUi.approve(window);
      await audit('session_authorization', permitted ? 'granted' : 'denied', window.id);
      return permitted;
    },
  });
  const fileAuthority = createDesktopFiles(
    {
      select: async () => {
        const selection = await dialog.showOpenDialog({
          title: 'Choose a file for Tomny',
          buttonLabel: 'Grant access',
          properties: ['openFile'],
        });
        return selection.canceled ? undefined : selection.filePaths[0];
      },
      approve: async (operation, name, summary) => {
        const response = await dialog.showMessageBox({
          type: 'warning',
          title: operation === 'send' ? 'Share a selected file?' : 'Edit a selected file?',
          message:
            operation === 'send'
              ? 'Allow this file to be staged for sharing in the current conversation?'
              : 'Allow this exact text edit with a backup?',
          detail: name + '\n' + summary,
          buttons: ['Allow', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        const allowed = response.response === 0;
        await audit('file_' + operation, allowed ? 'granted' : 'denied');
        return allowed;
      },
    },
    workspace
  );
  const fileOperation = async <T>(action: string, run: () => Promise<T>): Promise<T> => {
    await audit(action, 'requested');
    try {
      const result = await run();
      await audit(action, 'completed');
      return result;
    } catch (error) {
      await audit(action, 'failed').catch((): void => undefined);
      throw error;
    }
  };
  const files: DesktopFiles = {
    ...fileAuthority,
    pick: () => fileOperation('file_pick', fileAuthority.pick),
    read: (handle) => fileOperation('file_read', () => fileAuthority.read(handle)),
    edit: (handle, before, after) => fileOperation('file_edit', () => fileAuthority.edit(handle, before, after)),
    stageForConversation: (handle) => fileOperation('file_stage', () => fileAuthority.stageForConversation(handle)),
  };
  const auditedLaunch: LaunchApp = async (name) => {
    await audit('launch_' + name, 'requested');
    try {
      const result = await launchApprovedApp(name);
      await audit('launch_' + name, 'completed');
      return result;
    } catch (error) {
      await audit('launch_' + name, 'failed').catch((): void => undefined);
      throw error;
    }
  };
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!secureEqual(req.headers.authorization ?? '', authorization)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('Unauthorized');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/sse') {
      if (sessions.size >= 8) {
        res.writeHead(429).end('Too many desktop sessions');
        return;
      }
      const transport = new SSEServerTransport('/message', res);
      sessions.set(transport.sessionId, transport);
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP transport exposes onclose only
      transport.onclose = () => {
        sessions.delete(transport.sessionId);
        controller.stop();
        files.revokeAll();
      };
      await createDesktopControlMcpServer(controller, auditedLaunch, files).connect(transport);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/message') {
      const transport = sessions.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) {
        res.writeHead(404).end('Desktop session unavailable');
        return;
      }
      await transport.handlePostMessage(req, res);
      return;
    }
    res.writeHead(404).end();
  };
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end('Desktop MCP error');
      else res.destroy();
    });
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('DESKTOP_HOST_BIND_FAILED'));
    });
  });
  return {
    url: 'http://127.0.0.1:' + port + '/sse',
    headers: [{ name: 'Authorization', value: authorization }],
    close: async () => {
      controller.dispose();
      files.revokeAll();
      await Promise.all([...sessions.values()].map((transport) => transport.close()));
      sessions.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      running.delete(sessionId);
    },
  };
};

export const startDesktopControlMcpHost = (sessionId: string, workspace?: string): Promise<DesktopHost> => {
  if (!/^[A-Za-z0-9._:@-]{1,200}$/u.test(sessionId)) throw new Error('DESKTOP_SESSION_ID_INVALID');
  let host = running.get(sessionId);
  if (!host) {
    host = createHost(sessionId, workspace).catch((error: unknown) => {
      running.delete(sessionId);
      throw error;
    });
    running.set(sessionId, host);
  }
  return host;
};
export const stopDesktopControlMcpHosts = async (): Promise<void> => {
  const all = [...running.values()];
  running.clear();
  await Promise.all(all.map(async (host) => (await host).close().catch((): void => undefined)));
};
app.once('before-quit', () => {
  void stopDesktopControlMcpHosts();
});
