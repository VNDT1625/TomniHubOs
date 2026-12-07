/** Agent-facing scoped MCP vocabulary for the Windows virtual cursor. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DesktopAction, DesktopController } from './desktopController';
import type { DesktopFiles } from './desktopFiles';

export const DESKTOP_CONTROL_MCP_NAME = 'tomny-desktop-control';
export type LaunchApp = (app: 'notepad' | 'calculator' | 'paint' | 'explorer' | 'choose') => Promise<string | { name: string; processId?: number }>;
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const errorText = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const safe = /^DESKTOP_[A-Z0-9_]+$/u.test(message) ? message : 'DESKTOP_OPERATION_FAILED';
  return { isError: true, content: [{ type: 'text' as const, text: safe }] };
};
const coordinate = z.number().int().min(0).max(20_000);
const purpose = z.string().trim().min(1).max(80).describe('Short user-visible reason for this action (max 80 characters). Use the user’s language. Do not include credentials, private data, typed text or secrets.');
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
const batchAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('click'), x: coordinate, y: coordinate, button: buttonSchema.default('left'), count: z.union([z.literal(1), z.literal(2)]).default(1) }).strict(),
  z.object({ kind: z.literal('move'), x: coordinate, y: coordinate }).strict(),
  z.object({ kind: z.literal('scroll'), x: coordinate, y: coordinate, amount: z.number().int().min(-1200).max(1200).refine(value => value !== 0) }).strict(),
  z.object({ kind: z.literal('type'), text: z.string().min(1).max(2000) }).strict(),
  z.object({ kind: z.literal('key'), key }).strict(),
    z.object({ kind: z.literal('drag'), fromX: coordinate, fromY: coordinate, toX: coordinate, toY: coordinate, button: z.enum(['left', 'right']).default('left') }).strict(),
]);
// Zod's output typing marks every property optional without strictNullChecks, so convert each
// parsed step explicitly; the schema has already validated presence and ranges at runtime.
const toDesktopAction = (step: z.output<typeof batchAction>): DesktopAction => {
  switch (step.kind) {
    case 'click':
      if (step.x !== undefined && step.y !== undefined)
        return { kind: 'click', x: step.x, y: step.y, button: step.button ?? 'left', count: step.count ?? 1 };
      break;
    case 'move':
      if (step.x !== undefined && step.y !== undefined) return { kind: 'move', x: step.x, y: step.y };
      break;
    case 'scroll':
      if (step.x !== undefined && step.y !== undefined && step.amount !== undefined)
        return { kind: 'scroll', x: step.x, y: step.y, amount: step.amount };
      break;
    case 'type':
      if (step.text !== undefined) return { kind: 'type', text: step.text };
      break;
    case 'key':
      if (step.key !== undefined) return { kind: 'key', key: step.key };
      break;
    case 'drag':
      if (step.fromX !== undefined && step.fromY !== undefined && step.toX !== undefined && step.toY !== undefined)
        return { kind: 'drag', fromX: step.fromX, fromY: step.fromY, toX: step.toX, toY: step.toY, button: step.button ?? 'left' };
      break;
  }
  throw new Error('DESKTOP_BATCH_INVALID_STEP');
};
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
    'Request window or exclusive full-desktop control. Background mode uses UI Automation only; direct mode uses the OS mouse. To switch, supply another windowId and choose previous=keep or close. Conflict: fail, bounded wait, or request user-approved transfer. Full desktop is direct only. Emergency stop Ctrl+Alt+Shift+Esc.',
    { windowId: z.string().regex(/^[0-9]{1,20}$/u), purpose, mode: z.enum(['direct', 'background']).default('direct'), scope: z.enum(['window', 'full_desktop']).default('window'), onConflict: z.enum(['fail','wait','request']).default('fail'), waitMs: z.number().int().min(0).max(20000).optional(), previous: z.enum(['keep','close']).default('keep') },
    async ({ windowId, purpose, mode, scope, onConflict, waitMs, previous }, extra) => response(() => controller.start(windowId, purpose, mode, { scope, onConflict, waitMs, previous, signal: extra.signal }))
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
        { purpose },
    async ({ purpose }) =>
      response(async () => {
        await controller.focus(purpose);
        return { focused: true };
      })
  );
  server.tool(
    'desktop_move',
    'Move the visible SECOND VIRTUAL AGENT CURSOR without moving the real Windows mouse. x/y are window-relative.',
    { x: coordinate, y: coordinate, purpose },
    async ({ x, y, purpose }) =>
      response(async () => {
        await controller.move(x, y, purpose);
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
      purpose,
    },
    async ({ x, y, button, count, purpose }) =>
      response(async () => {
        await controller.click(x, y, button, count, purpose);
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
      purpose,
    },
    async ({ fromX, fromY, toX, toY, button, purpose }) =>
      response(async () => {
        await controller.drag(fromX, fromY, toX, toY, button, purpose);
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
      purpose,
    },
    async ({ x, y, amount, purpose }) =>
      response(async () => {
        await controller.scroll(x, y, amount, purpose);
        return { scrolled: true };
      })
  );
  server.tool(
    'desktop_type',
    'Type Unicode text into the currently focused control of the approved window. Never returns the entered text.',
    {
            text: z.string().min(1).max(2000),
      purpose,
    },
    async ({ text: value, purpose }) =>
      response(async () => {
        await controller.typeText(value, purpose);
        return { typedCharacters: value.length };
      })
  );
  server.tool(
    'desktop_key',
    'Send one approved key or shortcut to the focused control of the approved window.',
    { key, purpose },
    async ({ key: value, purpose }) =>
      response(async () => {
        await controller.key(value, purpose);
        return { sent: true };
      })
  );
  server.tool(
    'desktop_screenshot',
    'Capture the approved foreground window only; user already approved this window. Screenshot may reveal visible user data.',
        { purpose },
    async ({ purpose }) => {
      try {
        return { content: [{ type: 'image' as const, mimeType: 'image/png', data: await controller.capture(purpose) }] };
      } catch (error) {
        return errorText(error);
      }
    }
  );
    server.tool(
    'desktop_batch',
    'Run up to 4 known actions in the approved window, then optionally capture the result. Prefer dedicated browser/office/IDE tools when possible. Observe first; only batch predictable actions, inspect the resulting screenshot before continuing. Stops on the first failed step; do not replay completed steps. No additional window or file permission is granted.',
    { steps: z.array(batchAction).min(1).max(4), screenshot: z.boolean().default(true), purpose },
    async ({ steps, screenshot, purpose }, extra) => {
      try {
        const parsedSteps = z.array(batchAction).parse(steps).map(toDesktopAction);
        const result = await controller.batch(parsedSteps, screenshot, extra.signal, purpose);
        const summary = { completed: result.completed, ...(result.error ? { error: result.error } : {}) };
        const content: ({ type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string })[] = [{ type: 'text', text: JSON.stringify(summary) }];
        if (result.png) content.push({ type: 'image', mimeType: 'image/png', data: result.png });
        return { content, ...(result.error ? { isError: true } : {}) };
      } catch (cause) { return errorText(cause); }
    }
  );
      server.tool('desktop_full_screenshot', 'Capture the full visible desktop only under a separately approved exclusive full_desktop scope. Returns actual desktop bounds; use desktop_windows and select the target window before acting. Image may be scaled to fit 1920x1080.', { purpose }, async ({ purpose }) => {
    try {
      const { png, ...bounds } = await controller.captureFull(purpose);
      return { content: [{ type: 'text' as const, text: JSON.stringify(bounds) }, { type: 'image' as const, mimeType: 'image/png', data: png }] };
    } catch (cause) { return errorText(cause); }
  });
  const elementId = z.string().regex(/^-?\d+(,-?\d+)*$/u).max(128);
  server.tool('desktop_inspect', 'Read up to 120 UI Automation elements of the approved background window. Does not use physical input. Password fields and unrelated processes are excluded. Use returned IDs for actions.', { purpose }, async ({ purpose }) => response(() => controller.inspect(purpose)));
  server.tool('desktop_invoke', 'Invoke a supported element in the approved background window. The application itself may activate a window; no physical input or focus command is sent. Never falls back to mouse input.', { elementId, purpose }, async ({ elementId, purpose }) => response(() => controller.invoke(elementId, purpose)));
  server.tool('desktop_set_value', 'Set a writable UI Automation element value in the approved background window. Does not return entered text or use keyboard input.', { elementId, value: z.string().max(2000), purpose }, async ({ elementId, value, purpose }) => response(() => controller.setValue(elementId, value, purpose)));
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
    server.tool('desktop_open_and_control', 'Open an approved Windows application and automatically select its new window only when the process identity is unambiguous. If the application reuses a broker or existing process, list candidates and select manually. Keep or request normal closure of previous window. Never forces an application to quit.', {
      app: z.enum(['notepad','calculator','paint','explorer','choose']), purpose,
      mode: z.enum(['background','direct']).default('background'), scope: z.enum(['window','full_desktop']).default('window'),
      previous: z.enum(['keep','close']).default('keep'), onConflict: z.enum(['fail','wait','request']).default('fail'),
    }, async ({app, purpose, mode, scope, previous, onConflict}, extra) => response(async () => {
      if (scope === 'full_desktop' && mode !== 'direct') throw new Error('DESKTOP_MODE_NOT_SUPPORTED');
      const original = controller.monitorToken();
      const generation = controller.requestGeneration();
      const before = new Set((await controller.listWindows()).map(w => w.id));
      if (extra.signal.aborted || controller.requestGeneration() !== generation || controller.monitorToken() !== original) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
      const opened = await launch(app);
      const pid = typeof opened === 'string' ? undefined : opened.processId;
      let candidates: Awaited<ReturnType<typeof controller.listWindows>> = [];
      const deadline = Date.now() + 8000;
      do {
        if (extra.signal.aborted || controller.requestGeneration() !== generation || controller.monitorToken() !== original) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
        candidates = (await controller.listWindows()).filter(w => !before.has(w.id));
        const matches = candidates.filter(w => pid !== undefined && w.processId === pid);
        if (matches.length === 1) {
          if (extra.signal.aborted || controller.requestGeneration() !== generation || controller.monitorToken() !== original) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
          const session = await controller.start(matches[0].id, purpose, mode, {scope, previous, onConflict, signal: extra.signal});
          return { opened: app, needsSelection: false, session };
        }
        if (matches.length > 1 || Date.now() >= deadline) break;
        await new Promise<void>(resolve => setTimeout(resolve, 350));
      } while (Date.now() < deadline);
      return { opened: app, needsSelection: true, windows: candidates.map(w => ({id:w.id,title:w.title,processId:w.processId})) };
    }));
    server.tool(
      'desktop_launch_app',
      'Ask the user for approval to open a Windows application. Choose opens a native EXE picker; no shell commands or arguments.',
      {
        app: z.enum(['notepad', 'calculator', 'paint', 'explorer', 'choose']),
      },
            async ({ app }) => response(async () => {
        const opened = await launch(app);
        return typeof opened === 'string' ? { opened } : { opened: opened.name, processId: opened.processId };
      })
    );
  }
  return server;
};
