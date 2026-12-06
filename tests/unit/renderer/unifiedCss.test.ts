import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('unified renderer CSS source', () => {
  it('captures, synchronizes and rejects independent CSS edits without overwriting them', () => {
    const temp = mkdtempSync(join(tmpdir(), 'tomny-css-test-'));
    try {
      const scripts = join(temp, 'scripts');
      const renderer = join(temp, 'packages/desktop/src/renderer');
      mkdirSync(scripts, { recursive: true });
      mkdirSync(join(renderer, 'styles'), { recursive: true });
      mkdirSync(join(renderer, 'pages'), { recursive: true });
      const script = join(scripts, 'ui-css.mjs');
      cpSync(resolve('scripts/ui-css.mjs'), script);
      const global = join(renderer, 'styles/base.css');
      const local = join(renderer, 'pages/local.module.css');
      const master = join(renderer, 'styles/tomny.master.css');
      writeFileSync(global, ':root { --color: red; }\r\n');
      writeFileSync(local, '.card { padding: 12px; }\n');
      const run = (mode: string) => execFileSync(process.execPath, [script, mode], { encoding: 'utf8', stdio: 'pipe' });
      expect(run('--capture')).toContain('2 renderer CSS sections');
      expect(run('--check')).toContain('2 sections OK');
      writeFileSync(master, readFileSync(master, 'utf8').replace('--color: red', '--color: blue'));
      expect(() => run('--check')).toThrow();
      expect(run('--sync')).toContain('2 sections OK');
      expect(readFileSync(global, 'utf8')).toBe(':root { --color: blue; }\r\n');
      expect(readFileSync(local, 'utf8')).toBe('.card { padding: 12px; }\n');
      writeFileSync(local, '.card { padding: 7px; }\n');
      expect(() => run('--sync')).toThrow();
      expect(readFileSync(local, 'utf8')).toBe('.card { padding: 7px; }\n');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
  it('keeps every current renderer stylesheet synchronized with the master', () => {
    const output = execFileSync(process.execPath, [resolve('scripts/ui-css.mjs'), '--check'], { encoding: 'utf8' });
    expect(output).toContain('sections OK');
  });
});
