/**
 * Standalone stdio MCP server shipped INSIDE the optional Tomny Blender Support package.
 * No Core registration and no Blender process is started when listing tools.
 * Main enforces connector consent before tools/call; the HMAC bridge enforces operator/path policy again.
 *
 * Entry: node source/server/index.mjs (only after package install and connector approval).
 */
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { BLENDER_TOOLS } from './tools/catalog.mjs';
import { dispatchBlenderTool } from './tools/dispatch.mjs';
import { callBlenderBridge } from './bridge.mjs';

const MAX_CALL_BYTES = 65536;
const MAX_RESULT_BYTES = 256 * 1024;
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const writeJson = (message) => {
  const value = JSON.stringify(message);
  process.stdout.write(value + '\n');
};
const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const tooLarge = () => ({ content: [{ type: 'text', text: 'SIZE_LIMIT' }], isError: true });
const isImage = (item) =>
  item !== null &&
  typeof item === 'object' &&
  item.mimeType === 'image/jpeg' &&
  typeof item.data === 'string' &&
  item.data.length > 0 &&
  item.data.length <= 250000 &&
  item.data.length % 4 === 0 &&
  /^[A-Za-z0-9+/]*={0,2}$/.test(item.data);
const textResult = (value) => {
  const images = Array.isArray(value?.images) ? value.images : value?.mimeType === 'image/jpeg' ? [value] : null;
  if (images !== null) {
    if (images.length < 1 || images.length > 4 || !images.every(isImage)) return tooLarge();
    const bytes = images.reduce((sum, item) => sum + item.data.length, 0);
    if (bytes > 1024 * 1024) return tooLarge();
    const metadata = images.map((item) => ({
      view: typeof item.view === 'string' ? item.view.slice(0, 32) : undefined,
      camera: typeof item.camera === 'string' ? item.camera.slice(0, 128) : undefined,
      width: item.width,
      height: item.height,
    }));
    return {
      content: [
        { type: 'text', text: JSON.stringify({ images: metadata }) },
        ...images.map(({ data, mimeType }) => ({ type: 'image', data, mimeType })),
      ],
    };
  }
  const output = JSON.stringify(value ?? null);
  if (Buffer.byteLength(output, 'utf8') > MAX_RESULT_BYTES) return tooLarge();
  return { content: [{ type: 'text', text: output }] };
};

/** Does not construct a second source of tool metadata in the base OS. */
export async function handleMcpMessage(
  message,
  {
    callBridge = callBlenderBridge,
    // The package process is only reachable through Main's MCP host; its gate must check
    // permission on every call. A valid agent-role key is an additional necessary condition,
    // never an alternative consent mechanism.
    authorize = async () => /^[0-9a-f]{64}$/.test(process.env.TOMNY_BLENDER_AGENT_KEY ?? ''),
  } = {}
) {
  const id = message?.id;
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
    return id === undefined ? null : error(id, -32600, 'Invalid JSON-RPC request');
  if (id === undefined) return null; // notifications have no replies
  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      const protocolVersion = SUPPORTED.includes(requested) ? requested : SUPPORTED[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'tomny-blender-support', version: '0.1.0' },
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: BLENDER_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        },
      };
    case 'tools/call': {
      const name = message.params?.name;
      const args = message.params?.arguments ?? {};
      if (typeof name !== 'string') return error(id, -32602, 'Tool name required');
      try {
        const result = await dispatchBlenderTool(name, args, {
          authorize,
          callBridge: (tool, input) =>
            callBridge(tool, input, {
              timeoutMs: name === 'render_preview' || name === 'physics_bake' ? 120000 : 60000,
            }),
        });
        return { jsonrpc: '2.0', id, result: textResult(result) };
      } catch (problem) {
        // No raw traceback, arbitrary response text, paths or secrets reach model output.
        const code =
          typeof problem?.code === 'string' && /^[A-Z_]{3,48}$/.test(problem.code) ? problem.code : 'INTERNAL';
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: code }], isError: true } };
      }
    }
    default:
      return error(id, -32601, 'Method not found');
  }
}

/** Only start the protocol loop when executed, not when tests import this module. */
const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  const lines = readline.createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  let pending = Promise.resolve();
  lines.on('line', (line) => {
    pending = pending
      .then(async () => {
        if (Buffer.byteLength(line, 'utf8') > MAX_CALL_BYTES) return;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        const result = await handleMcpMessage(message);
        if (result !== null) writeJson(result);
      })
      .catch(() => {
        /* never crash the process because of a single untrusted message */
      });
  });
}
