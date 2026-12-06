import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ExplorerServiceError } from './pathGuard';

const inside = (root: string, candidate: string): boolean => {
  const relation = path.relative(root, candidate);
  return relation === '' || (!relation.startsWith('..' + path.sep) && relation !== '..' && !path.isAbsolute(relation));
};

/** Durable human-only folder consent. No agent or package permission is issued here. */
export class ExplorerGrantStore {
  private granted = new Set<string>();
  private loaded?: Promise<void>;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly filePath: string, private readonly now: () => number = Date.now) {}

  private keyOf(value: string): string {
    if (!path.isAbsolute(value) || value.startsWith('\\\\') || value.startsWith('//')) throw new ExplorerServiceError('DENIED');
    return process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
  }

  private load(): Promise<void> {
    return this.loaded ??= (async () => {
      try {
        const parsed: unknown = JSON.parse(await readFile(this.filePath, 'utf8'));
        if (!Array.isArray(parsed)) throw new ExplorerServiceError('IO_ERROR');
        const next = new Set<string>();
        for (const value of parsed) {
          // Also accept the experimental three-level schema; all previously consented
          // roots now have the same human Explorer access policy.
          const root = typeof value === 'string' ? value :
            value && typeof value.root === 'string' && ['read', 'write', 'manage'].includes(value.permission) ? value.root : undefined;
          if (typeof root !== 'string') throw new ExplorerServiceError('IO_ERROR');
          next.add(this.keyOf(root));
        }
        this.granted = next;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new ExplorerServiceError('IO_ERROR');
      }
    })();
  }

  private change(edit: (next: Set<string>) => void): Promise<void> {
    const job = this.tail.then(async () => {
      await this.load();
      const next = new Set(this.granted);
      edit(next);
      await mkdir(path.dirname(this.filePath), { recursive: true });
      const target = this.filePath + '.' + this.now() + '.' + randomUUID() + '.tmp';
      await writeFile(target, JSON.stringify([...next], null, 2), { encoding: 'utf8', flag: 'wx' });
      await rename(target, this.filePath);
      this.granted = next;
    });
    this.tail = job;
    return job;
  }

  async covers(canonicalPaths: readonly string[]): Promise<boolean> {
    await this.tail;
    await this.load();
    return canonicalPaths.length > 0 && canonicalPaths.every(candidate =>
      [...this.granted].some(root => inside(root, this.keyOf(candidate))));
  }

  async grant(root: string): Promise<void> {
    const key = this.keyOf(root);
    await this.change(next => {
      if (![...next].some(existing => inside(existing, key))) next.add(key);
    });
  }

  /** Remove overlapping grants, so no inherited permission silently restores access. */
  async revoke(root: string): Promise<void> {
    const key = this.keyOf(root);
    await this.change(next => {
      for (const candidate of next) if (inside(candidate, key) || inside(key, candidate)) next.delete(candidate);
    });
  }

  async entries(): Promise<string[]> {
    await this.tail;
    await this.load();
    return [...this.granted];
  }
}
