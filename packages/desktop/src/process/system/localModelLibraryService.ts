import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, open, realpath, stat, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { huggingFaceModelUrl, validateHuggingFaceRequest, validHuggingFaceRepo, type HuggingFaceLookupResult, type HuggingFaceModelRequest, type LocalModelRecord } from '@/common/config/localModelLibrary';

export async function inspectGguf(file: string): Promise<{file: string; bytes: number}> {
  const resolved = await realpath(file);
  if (path.extname(resolved).toLowerCase() !== '.gguf') throw Error('LOCAL_MODEL_FORMAT_UNSUPPORTED');
  const handle = await open(resolved, 'r');
  try {
    const info = await handle.stat();
    const header = Buffer.alloc(4);
    const {bytesRead} = await handle.read(header, 0, 4, 0);
    if (!info.isFile() || info.size < 24 || bytesRead !== 4 || header.toString('ascii') !== 'GGUF') throw Error('INVALID_GGUF');
    return {file: resolved, bytes: info.size};
  } finally { await handle.close(); }
}
export async function importGguf(file: string): Promise<LocalModelRecord> {
  const info = await inspectGguf(file);
  return {id: randomUUID(), name: path.basename(info.file, path.extname(info.file)), ...info, source: 'file'};
}

/** Public metadata only. Resolve the immutable revision and verified LFS file metadata. */
export async function lookupHuggingFace(repo: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<HuggingFaceLookupResult> {
  if (!validHuggingFaceRepo(repo)) throw Error('HF_REPO_INVALID');
  const response = await fetcher('https://huggingface.co/api/models/' + repo + '?blobs=true', {
    redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
  });
  if (!response.ok || !response.body) throw Error('HF_METADATA_UNAVAILABLE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2 * 1024 * 1024) throw Error('HF_METADATA_TOO_LARGE');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch((): undefined => undefined); reader.releaseLock(); }
  const info = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    sha?:string; private?:boolean; gated?:boolean|string; cardData?:{license?:unknown}; tags?:unknown[];
    siblings?:{rfilename?:string; size?:number; lfs?:{sha256?:string; size?:number}}[];
  };
  if (info.private || info.gated || !Array.isArray(info.siblings)) throw Error('HF_REPO_NOT_PUBLIC');
  const files = info.siblings.flatMap(item => {
    try {
      return [validateHuggingFaceRequest({repo,revision:info.sha ?? '',filename:item.rfilename ?? '',sha256:item.lfs?.sha256 ?? '',bytes:item.lfs?.size ?? item.size ?? 0})];
    } catch { return []; }
  });
  const tag = Array.isArray(info.tags) ? info.tags.find((value):value is string => typeof value === 'string' && value.startsWith('license:')) : undefined;
  const license = typeof info.cardData?.license === 'string' ? info.cardData.license : tag?.slice(8) ?? null;
  return {repo,license:license?.slice(0,128) ?? null,files};
}

function allowedDownloadUrl(url: URL): boolean {
  const host = url.hostname;
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    (host === 'huggingface.co' || host === 'cas-bridge.xethub.hf.co' || host === 'cdn-lfs.huggingface.co' ||
      /^cdn-lfs(?:-[a-z0-9-]+)?\.hf\.co$/.test(host));
}
async function fetchHf(url: URL, fetcher: typeof fetch, signal: AbortSignal): Promise<Response> {
  for (let i = 0; i < 6; i++) {
    if (!allowedDownloadUrl(url)) throw Error('HF_REDIRECT_DENIED');
    const response = await fetcher(url, {redirect:'manual', signal});
    if (response.status >= 300 && response.status < 400) {
      const target = response.headers.get('location');
      await response.body?.cancel();
      if (!target) throw Error('HF_REDIRECT_INVALID');
      url = new URL(target, url);
      continue;
    }
    if (!response.ok || !response.body) throw Error('HF_DOWNLOAD_FAILED');
    return response;
  }
  throw Error('HF_REDIRECT_LIMIT');
}

/** Caller must have obtained explicit user consent for this exact request and folder. */
export async function downloadGguf(folder: string, input: HuggingFaceModelRequest, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<LocalModelRecord> {
    const request = validateHuggingFaceRequest(input);
  signal = AbortSignal.any([signal, AbortSignal.timeout(2 * 60 * 60 * 1000)]);
  signal.throwIfAborted();
  const root = await realpath(folder);
  if (!(await stat(root)).isDirectory()) throw Error('MODEL_FOLDER_INVALID');
  const disk = await statfs(root);
  if (disk.bavail * disk.bsize < request.bytes + 64 * 1024 * 1024) throw Error('MODEL_DISK_SPACE_INSUFFICIENT');
  const id = randomUUID();
  const target = path.join(root, id + '-' + request.filename);
  const partial = target + '.partial';
  const hash = createHash('sha256');
  let bytes = 0;
  let magic = Buffer.alloc(0);
  try {
    const response = await fetchHf(huggingFaceModelUrl(request), fetcher, signal);
    const meter = new Transform({transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > request.bytes) return callback(Error('HF_SIZE_MISMATCH'));
      if (magic.length < 4) magic = Buffer.concat([magic, chunk.subarray(0, 4 - magic.length)]);
      hash.update(chunk);
      callback(null, chunk);
    }});
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), meter, createWriteStream(partial, {flags:'wx'}), {signal});
    if (bytes !== request.bytes || hash.digest('hex') !== request.sha256 || magic.toString('ascii') !== 'GGUF') throw Error('HF_MODEL_VERIFICATION_FAILED');
    await link(partial, target); // no overwrite, even if the destination races
    return {id, name: path.basename(request.filename, '.gguf'), file: target, bytes, sha256: request.sha256, source:'huggingface'};
  } finally { await unlink(partial).catch((): undefined => undefined); }
}

/** Publish only to a user-owned loopback Ollama daemon; no executable or remote model code. */
export async function publishToOllama(model: LocalModelRecord, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<string> {
  const info = await inspectGguf(model.file);
  if (info.bytes !== model.bytes) throw Error('MODEL_FILE_CHANGED');
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(info.file, {signal})) digest.update(chunk);
  const hash = digest.digest('hex');
  if (model.sha256 && hash !== model.sha256) throw Error('MODEL_FILE_CHANGED');
  const base = 'http://127.0.0.1:11434';
  const blob = base + '/api/blobs/sha256:' + hash;
  const head = await fetcher(blob, {method:'HEAD', redirect:'error', signal});
  if (head.status === 404) {
    const upload = await fetcher(blob, {method:'POST', redirect:'error', signal, headers:{'content-length':String(info.bytes)},
      body: Readable.toWeb(createReadStream(info.file, {signal})) as unknown as BodyInit, duplex:'half'} as RequestInit);
    if (upload.status !== 201) throw Error('OLLAMA_BLOB_FAILED');
  } else if (!head.ok) throw Error('OLLAMA_UNAVAILABLE');
  const name = 'tomny-' + hash.slice(0, 32);
  const result = await fetcher(base + '/api/create', {method:'POST', redirect:'error', signal, headers:{'content-type':'application/json'},
    body: JSON.stringify({model:name, files:{[path.basename(info.file)]: 'sha256:' + hash}, stream:false})});
  if (!result.ok || (await result.json() as {status?:string}).status !== 'success') throw Error('OLLAMA_CREATE_FAILED');
  const check = await fetcher(base + '/api/show', {method:'POST', redirect:'error', signal, headers:{'content-type':'application/json'}, body:JSON.stringify({model:name})});
  if (!check.ok) throw Error('OLLAMA_MODEL_NOT_CONFIRMED');
  return name;
}
