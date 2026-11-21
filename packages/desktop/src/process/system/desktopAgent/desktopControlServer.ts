/** Agent-facing scoped MCP vocabulary for the Windows virtual cursor. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DesktopController } from './desktopController';
import type { DesktopFiles } from './desktopFiles';

export const DESKTOP_CONTROL_MCP_NAME = 'tomny-desktop-control';
export type LaunchApp = (app: 'notepad' | 'calculator' | 'paint' | 'explorer' | 'choose') => Promise<string>;
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const errorText = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const safe = /^DESKTOP_[A-Z0-9_]+$/u.test(message) ? message : 'DESKTOP_OPERATION_FAILED';
  return { isError: true, content: [{ type: 'text' as const, text: safe }] };
};
const coordinate = z.number().int().min(0).max(20_000);
const buttonSchema = z.enum(['left', 'right', 'middle']);
const key = z.enum([
  'enter',
  'escape',
  'tab',
  'backspace',
  'delete',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'ctrl+a',
  'ctrl+c',
  'ctrl+v',
]);
const response = async (call: () => Promise<unknown>) => {
  try {
    return text(await call());
  } catch (error) {
    return errorText(error);
  }
};

export const createDesktopControlMcpServer = (
  controller: DesktopController,
  launch?: LaunchApp,
  files?: DesktopFiles
): McpServer => {
  const server = new McpServer({ name: DESKTOP_CONTROL_MCP_NAME, version: '1.0.0' });
  server.tool(
    'desktop_windows',
    'List visible Windows application windows. Ids are stable only while the window exists.',
    {},
    async () => response(async () => ({ windows: await controller.listWindows() }))
  );
  server.tool(
    'desktop_session_start',
    'ASK THE USER before controlling one selected window; opens a visible agent-pointer overlay. Coordinates are relative to that window top-left. 5-minute maximum grant and emergency stop Ctrl+Alt+Shift+Esc.',
    { windowId: z.string().regex(/^[0-9]{1,20}$/u) },
    async ({ windowId }) => response(() => controller.start(windowId))
  );
  server.tool(
    'desktop_session_status',
    'Read active window, authorization expiry, and agent control status.',
    {},
    async () => response(async () => controller.status())
  );
  server.tool(
    'desktop_session_stop',
    'Immediately revoke this agent control session and hide its overlay.',
    {},
    async () =>
      response(async () => {
        controller.stop();
        return { stopped: true };
      })
  );
  server.tool(
    'desktop_focus',
    'Bring the already-approved window back to the foreground. Cannot switch control to another window.',
    {},
    async () =>
      response(async () => {
        await controller.focus();
        return { focused: true };
      })
  );
  server.tool(
    'desktop_move',
    'Move the visible SECOND VIRTUAL AGENT CURSOR without moving the real Windows mouse. x/y are window-relative.',
    { x: coordinate, y: coordinate },
    async ({ x, y }) =>
      response(async () => {
        await controller.move(x, y);
        return { x, y };
      })
  );
  server.tool(
    'desktop_click',
    'Click at window-relative coordinates using the shared OS mouse. Supports left, right, middle and double-click.',
    {
      x: coordinate,
      y: coordinate,
      button: buttonSchema.default('left'),
      count: z.union([z.literal(1), z.literal(2)]).default(1),
    },
    async ({ x, y, button, count }) =>
      response(async () => {
        await controller.click(x, y, button, count);
        return { clicked: true };
      })
  );
  server.tool(
    'desktop_drag',
    'Drag from one window-relative point to another with the physical OS pointer, showing the agent pointer at source/destination.',
    {
      fromX: coordinate,
      fromY: coordinate,
      toX: coordinate,
      toY: coordinate,
      button: z.enum(['left', 'right']).default('left'),
    },
    async ({ fromX, fromY, toX, toY, button }) =>
      response(async () => {
        await controller.drag(fromX, fromY, toX, toY, button);
        return { dragged: true };
      })
  );
  server.tool(
    'desktop_scroll',
    'Scroll at window-relative position; amount is Windows wheel units (120 = one detent).',
    {
      x: coordinate,
      y: coordinate,
      amount: z
        .number()
        .int()
        .min(-1200)
        .max(1200)
        .refine((value) => value !== 0),
    },
    async ({ x, y, amount }) =>
      response(async () => {
        await controller.scroll(x, y, amount);
        return { scrolled: true };
      })
  );
  server.tool(
    'desktop_type',
    'Type Unicode text into the currently focused control of the approved window. Never returns the entered text.',
    {
      text: z.string().min(1).max(2000),
    },
    async ({ text: value }) =>
      response(async () => {
        await controller.typeText(value);
        return { typedCharacters: value.length };
      })
  );
  server.tool(
    'desktop_key',
    'Send one approved key or shortcut to the focused control of the approved window.',
    { key },
    async ({ key: value }) =>
      response(async () => {
        await controller.key(value);
        return { sent: true };
      })
  );
  server.tool(
    'desktop_screenshot',
    'Capture the approved foreground window only; user already approved this window. Screenshot may reveal visible user data.',
    {},
    async () => {
      try {
        return { content: [{ type: 'image' as const, mimeType: 'image/png', data: await controller.capture() }] };
      } catch (error) {
        return errorText(error);
      }
    }
  );
  if (files) {
    server.tool(
      'desktop_file_pick',
      'Ask the person to choose a local file through a native file picker. Returns a temporary opaque handle; never an arbitrary filesystem path.',
      {},
      async () => response(() => files.pick())
    );
    server.tool(
      'desktop_file_read',
      'Read a small UTF-8 text file explicitly selected by the person using a temporary file handle.',
      { handle: z.string().uuid() },
      async ({ handle }) => response(() => files.read(handle))
    );
    server.tool(
      'desktop_file_edit',
      'Propose one exact text replacement in a user-selected file outside the governed workspace. A second native confirmation is required; retains a backup.',
      { handle: z.string().uuid(), before: z.string().min(1).max(4000), after: z.string().max(10000) },
      async ({ handle, before, after }) => response(() => files.edit(handle, before, after))
    );
    server.tool(
      'desktop_file_send',
      'Ask for explicit permission to stage a user-selected file into this conversation outputs folder. Returns an artifact manifest; append that manifest to the final answer only when the user requested the file.',
      { handle: z.string().uuid() },
      async ({ handle }) => response(() => files.stageForConversation(handle))
    );
  }
  if (launch) {
    server.tool(
      'desktop_launch_app',
      'Ask the user for approval to open a Windows application. Choose opens a native EXE picker; no shell commands or arguments.',
      {
        app: z.enum(['notepad', 'calculator', 'paint', 'explorer', 'choose']),
      },
      async ({ app }) => response(async () => ({ opened: await launch(app) }))
    );
  }
  return server;
};
