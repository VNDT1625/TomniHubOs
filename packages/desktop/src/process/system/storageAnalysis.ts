import { createHash } from 'node:crypto';
import { lstat, opendir, realpath, open } from 'node:fs/promises';
import path from 'node:path';
import type { StorageAnalysisCategory, StorageAnalysisReport } from '@/common/types/platform/storageCenter';

const groups: Record<StorageAnalysisCategory, string[]> = {
  documents: ['pdf','doc','docx','txt','md','xls','xlsx','ppt','pptx','csv','odt'],
  images: ['jpg','jpeg','png','gif','webp','heic','svg','raw','psd'],
  video: ['mp4','mkv','avi','mov','webm','wmv'],
  audio: ['mp3','wav','flac','aac','ogg','m4a'],
  archives: ['zip','rar','7z','gz','tar','iso'],
  development: ['js','ts','tsx','jsx','py','java','cs','cpp','rs','go','wasm','gguf','safetensors','json'],
  applications: ['exe','msi','dll','appx','msix'],
    system: [],
  temporary: ['tmp'],
  other: [],
};
export function classifyStorageFile(name: string, diskScope = false): StorageAnalysisCategory {
  if (diskScope) {
    const parts=name.toLowerCase().split(/[\\/]+/);
    if (parts[0]==='windows' || parts[0]==='system volume information' || parts[0]==='$recycle.bin' || (parts.length===1 && /^(pagefile|hiberfil|swapfile)\.sys$/.test(parts[0]))) return 'system';
    if (parts[0]==='program files' || parts[0]==='program files (x86)') return 'applications';
    if (parts[0]==='users' && parts[2]==='appdata' && parts[3]==='local' && parts[4]==='temp') return 'temporary';
  }
  if (/(^|[\\/])(node_modules|\.venv|venv|__pycache__|\.gradle|\.next|\.git)([\\/]|$)/i.test(name)) return 'development';
  const ext = path.extname(name).slice(1).toLowerCase();
  return (Object.keys(groups) as StorageAnalysisCategory[]).find(key => groups[key].includes(ext)) ?? 'other';
}
type Candidate = { name: string; full: string; bytes: number; ino: number; dev: number; mtime: number };
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const within = (root: string, candidate: string) => {
  const rel = path.relative(root, candidate);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};
const validIdentity = (stat: Awaited<ReturnType<typeof lstat>>, file: Candidate) =>
  stat.isFile() && stat.size === file.bytes && stat.ino === file.ino && stat.dev === file.dev && stat.mtimeMs === file.mtime && stat.nlink === 1;

export async function analyzeStorageFolder(selected: string, options: { maxEntries?: number; timeoutMs?: number; maxHashBytes?: number; diskScope?: boolean } = {}): Promise<StorageAnalysisReport> {
  const maxEntries = Math.min(100000, Math.max(1, options.maxEntries ?? 30000));
  const deadline = Date.now() + Math.min(30000, Math.max(1, options.timeoutMs ?? 15000));
  let hashBudget = Math.min(512 * 1024 ** 2, Math.max(0, options.maxHashBytes ?? 128 * 1024 ** 2));
  const root = await realpath(selected);
  if (!(await lstat(root)).isDirectory()) throw new Error('STORAGE_DIRECTORY_REQUIRED');
  const categories = Object.keys(groups).map(category => ({ category: category as StorageAnalysisCategory, bytes: 0, files: 0 }));
  const totals = new Map<string, number>();
  const sizes = new Map<number, Candidate[]>();
  const largest: Candidate[] = [];
  const queue = [root];
  let entries = 0, bytes = 0, files = 0, skipped = 0, partial = false, duplicatePartial = false;
  while (queue.length && entries < maxEntries && Date.now() < deadline) {
    const directory = queue.pop()!;
    try {
      if (!samePath(await realpath(directory), directory) || !(await lstat(directory)).isDirectory()) { skipped++; continue; }
      const handle = await opendir(directory);
      for await (const entry of handle) {
        if (entries >= maxEntries || Date.now() >= deadline) { partial = true; break; }
        entries++;
        const full = path.join(directory, entry.name);
        if (!within(root, full) || entry.isSymbolicLink()) { skipped++; continue; }
        try {
          const st = await lstat(full);
          if (st.isSymbolicLink() || !samePath(await realpath(full), full)) { skipped++; continue; }
          if (st.isDirectory()) { queue.push(full); continue; }
          if (!st.isFile() || st.nlink > 1) { skipped++; continue; }
          const name = path.relative(root, full);
          files++; bytes += st.size;
          const category = categories.find(row => row.category === classifyStorageFile(name, options.diskScope))!;
          category.files++; category.bytes += st.size;
          const first = name.includes(path.sep) ? name.split(path.sep)[0] : '.';
          totals.set(first, (totals.get(first) ?? 0) + st.size);
          const item = { name, full, bytes: st.size, ino: st.ino, dev: st.dev, mtime: st.mtimeMs };
          if (largest.length < 50 || st.size > largest[largest.length - 1].bytes) {
            largest.push(item); largest.sort((a,b) => b.bytes-a.bytes); if (largest.length > 50) largest.pop();
          }
          if (st.size >= 1024) {
            const list = sizes.get(st.size) ?? [];
            list.push(item); sizes.set(st.size, list);
          }
        } catch { skipped++; }
      }
    } catch { skipped++; }
  }
  partial ||= queue.length > 0 || skipped > 0;
  const duplicateGroups: { bytesEach: number; files: string[] }[] = [];
  let duplicatePotentialBytes = 0;
  for (const [size, candidates] of sizes) {
    if (candidates.length < 2) continue;
    if (size * candidates.length > hashBudget || Date.now() >= deadline || duplicateGroups.length >= 50) { duplicatePartial = true; continue; }
    const byHash = new Map<string, string[]>();
    for (const candidate of candidates) {
      if (hashBudget < size || Date.now() >= deadline) { duplicatePartial = true; break; }
      hashBudget -= size;
      try {
        if (!samePath(await realpath(candidate.full), candidate.full)) { duplicatePartial = true; continue; }
        const fd = await open(candidate.full, 'r');
        try {
          if (!validIdentity(await fd.stat(), candidate)) { duplicatePartial = true; continue; }
          const hash = createHash('sha256');
          const buffer = Buffer.allocUnsafe(64 * 1024);
          let offset = 0;
          while (offset < size && Date.now() < deadline) {
            const { bytesRead } = await fd.read(buffer, 0, Math.min(buffer.length, size-offset), offset);
            if (!bytesRead) break;
            hash.update(buffer.subarray(0, bytesRead)); offset += bytesRead;
          }
          if (offset !== size || !validIdentity(await fd.stat(), candidate)) { duplicatePartial = true; continue; }
          const digest = hash.digest('hex');
          const matches = byHash.get(digest) ?? [];
          matches.push(candidate.name); byHash.set(digest, matches);
        } finally { await fd.close(); }
      } catch { duplicatePartial = true; }
    }
    for (const names of byHash.values()) {
      if (names.length < 2) continue;
      if (duplicateGroups.length >= 50) { duplicatePartial = true; break; }
      duplicatePotentialBytes += (names.length-1)*size;
      if (names.length > 30) duplicatePartial = true;
      duplicateGroups.push({ bytesEach: size, files: names.slice(0,30) });
    }
  }
  return { sampledAt: Date.now(), files, bytes, partial, skipped, categories,
    folders: [...totals].map(([name, bytes]) => ({name,bytes})).sort((a,b) => b.bytes-a.bytes).slice(0,50),
    largeFiles: largest.map(({name,bytes}) => ({name,bytes})),
    duplicateGroups, duplicatePotentialBytes, duplicatePartial: duplicatePartial || partial };
}
