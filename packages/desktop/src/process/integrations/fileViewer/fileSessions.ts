/**
 * Host-owned file-session@1. Opaque refs bind one Main renderer, package module and
 * user-selected regular file. Package declarations never grant filesystem access.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { HubFileError, openRegularFile } from './safeFile';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_CHUNK_BYTES = 256 * 1024;
const MAX_SESSIONS = 32;
const MAX_STAGED_BYTES = 64 * 1024 * 1024;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const SHA256 = /^[a-f0-9]{64}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

type Session = {
  path: string;
  ownerId: number;
  packageId: string;
  moduleId: string;
  expiresAt: number;
  revision: string;
  fileIdentity: string;
  sizeBytes: number;
  chunks: Buffer[];
  stagedBytes: number;
    committing: boolean;
  stagedEmpty: boolean;
  lastCommit?: { key: string; receipt: FileSessionReceipt };
};

export type FileSessionOpened = Readonly<{
  sessionRef: string;
  name: string;
  revision: string;
  sizeBytes: number;
  maxChunkBytes: number;
  expiresAt: number;
  mode: 'edit';
}>;

export type FileSessionReceipt = Readonly<{
  receiptId: string;
  transactionId: string;
  revision: string;
  sizeBytes: number;
}>;

const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const identity = (dev: number, ino: number): string => `${dev}:${ino}`;

export const createFileSessionStore = (auditFile?: string) => {
  const sessions = new Map<string, Session>();
  const committingPaths = new Set<string>();

  const bound = (ref: string, ownerId: number): Session => {
    const session = sessions.get(ref);
    if (!session || session.ownerId !== ownerId) throw new HubFileError('DENIED');
    if (session.expiresAt <= Date.now()) {
      sessions.delete(ref);
      throw new HubFileError('SESSION_EXPIRED');
    }
    return session;
  };

  const readCurrent = async (session: Session): Promise<Buffer> => {
    const file = await openRegularFile(session.path);
    try {
      if (identity(file.info.dev, file.info.ino) !== session.fileIdentity)
        throw new HubFileError('CONFLICT');
      if (file.info.size > MAX_FILE_BYTES) throw new HubFileError('LIMIT_EXCEEDED');
      const bytes = await file.handle.readFile();
      if (digest(bytes) !== session.revision) throw new HubFileError('CONFLICT');
      return bytes;
    } finally {
      await file.handle.close();
    }
  };

  return {
    async issue(filePath: string, ownerId: number, packageId: string, moduleId: string): Promise<FileSessionOpened> {
      const file = await openRegularFile(filePath);
      try {
                if (file.info.size > MAX_FILE_BYTES) throw new HubFileError('LIMIT_EXCEEDED');
        const bytes = await file.handle.readFile();
        for (const [key, session] of sessions) {
          if (session.expiresAt <= Date.now() && !session.committing) sessions.delete(key);
        }
        if (sessions.size >= MAX_SESSIONS) throw new HubFileError('LIMIT_EXCEEDED');
        const sessionRef = randomUUID();
        const expiresAt = Date.now() + SESSION_TTL_MS;
        const revision = digest(bytes);
        sessions.set(sessionRef, {
          path: file.path, ownerId, packageId, moduleId, expiresAt,
          revision, fileIdentity: identity(file.info.dev, file.info.ino),
          sizeBytes: bytes.length, chunks: [], stagedBytes: 0, committing: false, stagedEmpty: false,
        });
        return { sessionRef, name: file.name, revision, sizeBytes: bytes.length,
          maxChunkBytes: MAX_CHUNK_BYTES, expiresAt, mode: 'edit' };
      } finally {
        await file.handle.close();
      }
    },
        /** Main-only identity lookup; never serialize this admission record to renderer. */
    admission(ref: string, ownerId: number) {
      const session = bound(ref, ownerId);
      return { path: session.path, packageId: session.packageId, moduleId: session.moduleId,
        extension: path.extname(session.path).toLowerCase(), sizeBytes: session.sizeBytes };
    },
    async read(ref: string, ownerId: number, offset: number, length: number) {
      if (!Number.isSafeInteger(offset) || offset < 0 ||
          !Number.isSafeInteger(length) || length < 1 || length > MAX_CHUNK_BYTES)
        throw new HubFileError('INVALID_REQUEST');
      const session = bound(ref, ownerId);
      const bytes = await readCurrent(session);
      if (offset > bytes.length) throw new HubFileError('INVALID_REQUEST');
      const chunk = bytes.subarray(offset, Math.min(offset + length, bytes.length));
      return { base64: chunk.toString('base64'), bytesRead: chunk.length,
        eof: offset + chunk.length === bytes.length, revision: session.revision };
    },
    stage(ref: string, ownerId: number, offset: number, base64: string) {
      const session = bound(ref, ownerId);
      if (session.committing) throw new HubFileError('DENIED');
            if (offset === 0 && base64 === '' && session.stagedBytes === 0) {
        session.stagedEmpty = true;
        return { stagedBytes: 0 };
      }
      if (!Number.isSafeInteger(offset) || offset !== session.stagedBytes ||
          typeof base64 !== 'string' || base64.length > Math.ceil(MAX_CHUNK_BYTES / 3) * 4 + 4 ||
          !BASE64.test(base64))
        throw new HubFileError('INVALID_REQUEST');
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.length < 1 || bytes.length > MAX_CHUNK_BYTES || bytes.toString('base64') !== base64)
        throw new HubFileError('INVALID_REQUEST');
      const total = session.stagedBytes + bytes.length;
      if (total > MAX_FILE_BYTES ||
          [...sessions.values()].reduce((sum, item) => sum + item.stagedBytes, 0) + bytes.length > MAX_STAGED_BYTES)
        throw new HubFileError('LIMIT_EXCEEDED');
            session.chunks.push(bytes);
      session.stagedBytes = total;
      session.stagedEmpty = false;
      return { stagedBytes: total };
    },
        async commit(ref: string, ownerId: number, expectedRevision: string,
      idempotencyKey?: string): Promise<FileSessionReceipt> {
      const session = bound(ref, ownerId);
      if (!SHA256.test(expectedRevision) ||
          (idempotencyKey !== undefined && !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey)))
        throw new HubFileError('INVALID_REQUEST');
      if (idempotencyKey && session.lastCommit?.key === idempotencyKey) return session.lastCommit.receipt;
      if (session.committing || committingPaths.has(session.path)) throw new HubFileError('CONFLICT');
            if (session.chunks.length === 0 && !session.stagedEmpty) throw new HubFileError('INVALID_REQUEST');
      if (session.revision !== expectedRevision) throw new HubFileError('CONFLICT');
      session.committing = true;
      committingPaths.add(session.path);
      const transactionId = randomUUID();
      const tempPath = path.join(path.dirname(session.path), `.tomni-file-session-${transactionId}.tmp`);
      let committed = false;
      try {
        await readCurrent(session);
        const output = Buffer.concat(session.chunks, session.stagedBytes);
        const handle = await open(tempPath, 'wx', 0o600);
        try {
          await handle.writeFile(output);
          await handle.sync();
        } finally {
          await handle.close();
        }
        // Recheck original identity and digest immediately before atomic replacement.
        await readCurrent(session);
        await rename(tempPath, session.path);
        committed = true;
        const receipt = { receiptId: randomUUID(), transactionId, revision: digest(output), sizeBytes: output.length };
        const file = await openRegularFile(session.path);
        try {
          session.fileIdentity = identity(file.info.dev, file.info.ino);
        } finally {
          await file.handle.close();
        }
        session.revision = receipt.revision;
        session.sizeBytes = output.length;
                session.chunks = [];
        session.stagedBytes = 0;
        session.stagedEmpty = false;
        if (idempotencyKey) session.lastCommit = { key: idempotencyKey, receipt };
        if (auditFile) {
          await mkdir(path.dirname(auditFile), { recursive: true });
                    const audit = await open(auditFile, 'a', 0o600);
          try {
            await audit.writeFile(JSON.stringify({
              kind: 'file-session-commit', receiptId: receipt.receiptId,
              transactionId, packageId: session.packageId, moduleId: session.moduleId,
              revision: receipt.revision, sizeBytes: output.length, occurredAt: Date.now(),
            }) + '\n');
            await audit.sync();
          } finally {
            await audit.close();
          }
        }
        return receipt;
      } catch (error) {
        if (committed) {
          sessions.delete(ref);
          throw new HubFileError('COMMIT_UNKNOWN');
        }
        throw error;
      } finally {
        session.committing = false;
        committingPaths.delete(session.path);
        await rm(tempPath, { force: true }).catch((): undefined => undefined);
      }
    },
        abort(ref: string, ownerId: number): null {
      const session = bound(ref, ownerId);
      if (session.committing) throw new HubFileError('DENIED');
      session.chunks = [];
      session.stagedBytes = 0;
      session.stagedEmpty = false;
      return null;
    },
    async status(ref: string, ownerId: number) {
      const session = bound(ref, ownerId);
      await readCurrent(session);
      return { revision: session.revision, sizeBytes: session.sizeBytes,
        stagedBytes: session.stagedBytes, expiresAt: session.expiresAt };
    },
    async renew(ref: string, ownerId: number) {
      const session = bound(ref, ownerId);
      await readCurrent(session);
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { expiresAt: session.expiresAt };
    },
    close(ref: string, ownerId: number): null {
      const session = bound(ref, ownerId);
      if (session.committing) throw new HubFileError('DENIED');
      sessions.delete(ref);
      return null;
    },
    dispose() { sessions.clear(); },
  };
};
