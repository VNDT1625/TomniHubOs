import { Worker } from 'node:worker_threads';

// The worker evaluates only this host-authored program. Package bytes are Wasm
// with zero imports, bounded declared memory and no filesystem/network APIs.
const WORKER = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
let instance;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
function checkBinary(bytes) {
  if (bytes.length < 8 || bytes.length > 262144) throw Error('HARNESS_WASM_SIZE');
  let at = 8;
  function u32(end) {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      if (at >= end) throw Error('HARNESS_WASM_BINARY');
      const b = bytes[at++];
      if (i === 4 && b > 15) throw Error('HARNESS_WASM_BINARY');
      n += (b & 127) * 2 ** (7 * i);
      if (!(b & 128)) return n;
    }
    throw Error('HARNESS_WASM_BINARY');
  }
  let memory = false;
  while (at < bytes.length) {
    const section = bytes[at++];
    const size = u32(bytes.length);
    const end = at + size;
    if (end > bytes.length) throw Error('HARNESS_WASM_BINARY');
    if (section === 2 && u32(end) !== 0) throw Error('HARNESS_WASM_IMPORTS');
    if (section === 4) {
      if (u32(end) !== 0) throw Error('HARNESS_WASM_TABLES');
    }
    if (section === 5) {
      if (u32(end) !== 1 || u32(end) !== 1) throw Error('HARNESS_WASM_MEMORY');
      const min = u32(end), max = u32(end);
      if (min > max || max > 256 || at !== end) throw Error('HARNESS_WASM_MEMORY');
      memory = true;
    }
    at = end;
  }
  if (!memory) throw Error('HARNESS_WASM_MEMORY');
}
(async () => {
  const bytes = Buffer.from(workerData, 'base64');
  checkBinary(bytes);
  const module = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(module).length) throw Error('HARNESS_WASM_IMPORTS');
  instance = await WebAssembly.instantiate(module, {});
  const e = instance.exports;
  if (!(e.memory instanceof WebAssembly.Memory) || ['alloc', 'invoke', 'result_len'].some(k => typeof e[k] !== 'function')) throw Error('HARNESS_WASM_ABI');
  parentPort.postMessage({ ready: true });
  parentPort.on('message', ({ value }) => {
    try {
      const data = encoder.encode(JSON.stringify(value));
      if (data.length > 262144) throw Error('HARNESS_PAYLOAD_LIMIT');
      const ptr = e.alloc(data.length);
      if (!Number.isSafeInteger(ptr) || ptr < 0 || ptr + data.length > e.memory.buffer.byteLength) throw Error('HARNESS_WASM_POINTER');
      new Uint8Array(e.memory.buffer, ptr, data.length).set(data);
      const out = e.invoke(ptr, data.length);
      const len = e.result_len();
      if (!Number.isSafeInteger(out) || !Number.isSafeInteger(len) || out < 0 || len < 0 || len > 262144 || out + len > e.memory.buffer.byteLength) throw Error('HARNESS_WASM_POINTER');
      parentPort.postMessage({ value: JSON.parse(decoder.decode(new Uint8Array(e.memory.buffer, out, len))) });
    } catch { parentPort.postMessage({ error: 'HARNESS_WASM_CALL_FAILED' }); }
  });
})().catch(error => parentPort.postMessage({ error: String(error.message).startsWith('HARNESS_') ? error.message : 'HARNESS_WASM_LOAD_FAILED' }));
`;
export async function openHarnessWasm(bytes: string, signal: AbortSignal, timeoutMs = 3000) {
  signal.throwIfAborted();
  const worker = new Worker(WORKER, { eval: true, workerData: bytes, env: {}, resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 } });
    let closed = false;
  let busy = false;
  // Prevent an idle worker failure from becoming an unhandled Main-process error.
  worker.on('error', () => { void close(); });
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await worker.terminate();
  };
  const receive = (send?: () => void): Promise<Record<string, unknown>> => new Promise((resolve, reject) => {
        let settled = false;
    const finish = (error?: Error, result?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.off('message', message);
      worker.off('error', failure);
      worker.off('exit', exit);
      busy = false;
      if (error) { void close(); reject(error); }
      else resolve(result!);
    };
    const abort = () => finish(new Error('HARNESS_CANCELLED'));
    const failure = () => finish(new Error('HARNESS_WORKER_FAILED'));
    const exit = () => finish(new Error('HARNESS_WORKER_EXIT'));
    const message = (result: Record<string, unknown>) => result.error ? finish(new Error(String(result.error))) : finish(undefined, result);
    const timer = setTimeout(() => finish(new Error('HARNESS_WASM_TIMEOUT')), timeoutMs);
    worker.once('message', message);
    worker.once('error', failure);
    worker.once('exit', exit);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else try { send?.(); } catch { failure(); }
  });
  try {
    const ready = await receive();
    if (!ready.ready) throw new Error('HARNESS_WASM_ABI');
  } catch (error) { await close(); throw error; }
  return {
    async invoke(value: unknown): Promise<unknown> {
      if (closed || busy) throw new Error('HARNESS_WORKER_UNAVAILABLE');
      signal.throwIfAborted();
      const raw = JSON.stringify(value);
      if (typeof raw !== 'string' || Buffer.byteLength(raw) > 262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
      busy = true;
      return (await receive(() => worker.postMessage({ value: JSON.parse(raw) }))).value;
    },
    close,
  };
}
