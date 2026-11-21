import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createNodeIdeMcpService } from '@package-apps/ide/process/mcp/omniNodeWiring';

const roots: string[] = [];
const fixture = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'omni-node-glob-'));
  roots.push(root);
  for (const folder of ['docs/plan/alpha', 'docs/plan/beta/nested', 'src']) {
    await mkdir(path.join(root, folder), { recursive: true });
  }
  for (const file of [
    'docs/plan/alpha/ky-thuat.md', 'docs/plan/alpha/tasks.md',
    'docs/plan/beta/nested/yeu-cau.md',
    'src/layaSecurityStage.ts', 'src/layaSecurityOther.ts',
    'src/unrelated.ts', '.env',
  ]) await writeFile(path.join(root, file), file, 'utf8');
  return root;
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
const names = (items: Array<{fullPath: string}>): string[] =>
  items.map((item) => item.fullPath.replace(/\\/g, '/')).sort();

describe('Omni Node sidecar IDE glob contract', () => {
  it('matches the recursive docs/plan/**/* pattern without leaking unrelated workspace files', async () => {
    const root = await fixture();
    const results = await createNodeIdeMcpService().listDir(root, {
      recursive: true, glob: 'docs/plan/**/*', maxResults: 33,
    });
    expect(results).toHaveLength(3);
    expect(results.every((item) => !item.isDir)).toBe(true);
    expect(names(results).every((name) => name.includes('/docs/plan/'))).toBe(true);
  });

  it('honors filename globs and no-match patterns instead of ignoring the filter', async () => {
    const root = await fixture();
    const service = createNodeIdeMcpService();
    const stages = await service.listDir(root, { recursive: true, glob: 'layaSecurityStage.ts' });
    expect(stages).toHaveLength(1);
    expect(stages[0]?.name).toBe('layaSecurityStage.ts');
    const wildcard = await service.listDir(root, { recursive: true, glob: 'src/layaSecurity*.ts' });
    expect(wildcard).toHaveLength(2);
    const notFound = await service.listDir(root, { recursive: true, glob: '__not_real__*.xyz' });
    expect(notFound).toEqual([]);
  });

  it('handles **/*.md recursively, honors result caps, and keeps non-glob listing single-level', async () => {
    const root = await fixture();
    const service = createNodeIdeMcpService();
    const md = await service.listDir(path.join(root, 'docs', 'plan'), {
      recursive: true, glob: '**/*.md', maxResults: 33,
    });
    expect(md).toHaveLength(3);
    const limited = await service.listDir(root, {
      recursive: true, glob: 'docs/plan/**/*', maxResults: 2,
    });
    expect(limited).toHaveLength(2);
    const shallow = await service.listDir(root);
    expect(shallow.some((item) => item.name === 'docs' && item.isDir)).toBe(true);
    expect(shallow.some((item) => item.name === 'tasks.md')).toBe(false);
  });
});
