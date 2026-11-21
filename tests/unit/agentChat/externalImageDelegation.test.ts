import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  delegateExternalImage,
  parseExternalImageSettings,
  verifyGeneratedImage,
} from '@/process/services/agentChat/externalImageDelegation';

const roots: string[] = [];
const settings = { provider: 'external-cli' as const, agentId: 'opencode', autoReturn: true, fallback: true };
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8]);
const workspace = async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'tomni-image-delegation-'));
  roots.push(folder);
  return folder;
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('external image delegation', () => {
  it('validates persisted target IDs and settings before any execution', () => {
    expect(parseExternalImageSettings({ ...settings, agentId: 'cmd /c del *' })).toBeUndefined();
    expect(parseExternalImageSettings({ ...settings, fallback: 'true' })).toBeUndefined();
    expect(parseExternalImageSettings(settings)).toEqual(settings);
  });

  it('verifies actual raster bytes, freshness, size and canonical workspace containment', async () => {
    const folder = await workspace();
    const inside = path.join(folder, 'generated.png');
    await writeFile(inside, png);
    expect(await verifyGeneratedImage(inside, folder, Date.now())).toBe(inside);
    const fake = path.join(folder, 'fake.png');
    await writeFile(fake, Buffer.from('this is not a real image'));
    expect(await verifyGeneratedImage(fake, folder, Date.now())).toBeUndefined();
    expect(await verifyGeneratedImage(inside, folder, Date.now() + 60_000)).toBeUndefined();
    const outsideDir = await workspace();
    const outside = path.join(outsideDir, 'secret.png');
    await writeFile(outside, png);
    expect(await verifyGeneratedImage(outside, folder, Date.now())).toBeUndefined();
    await mkdir(path.join(folder, 'sub'), { recursive: true });
  });

  it('hands only the validated local image to Tomni after a governed CLI run', async () => {
    const folder = await workspace();
    const file = path.join(folder, 'result.png');
    const run = vi.fn(async () => {
      await writeFile(file, png);
      return 'Generated: ![result](' + file + ')';
    });
    const result = await delegateExternalImage(
      'Hãy tạo hình ảnh con mèo',
      folder,
      'workspace-write',
      new AbortController().signal,
      settings,
      {
        listTargets: async () => [
          { id: 'opencode', available: true },
          { id: 'tomny', available: true },
        ],
        run,
        inspect: verifyGeneratedImage,
      }
    );
    expect(result).toEqual({ imagePath: file, agentId: 'opencode', usedFallback: false });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]).toBeDefined();
  });

  it('falls back only to a second supervised CLI without changing permission mode', async () => {
    const folder = await workspace();
    const file = path.join(folder, 'second.png');
    const modes: string[] = [];
    const result = await delegateExternalImage(
      '/image watercolor forest',
      folder,
      'read-only',
      new AbortController().signal,
      settings,
      {
        listTargets: async () => [
          { id: 'opencode', available: true },
          { id: 'claude', available: true },
          { id: 'tomny', available: true },
        ],
        run: async (agent, _prompt, _workspace, _signal, mode) => {
          modes.push(mode);
          if (agent === 'opencode') return 'I made an image at https://example.com/no.png';
          await writeFile(file, png);
          return '[image](' + file + ')';
        },
        inspect: verifyGeneratedImage,
      }
    );
    expect(result).toEqual({ imagePath: file, agentId: 'claude', usedFallback: true });
    expect(modes).toEqual(['read-only', 'read-only']);
  });

  it('marks the first alternative as fallback when the selected CLI is unavailable', async () => {
    const folder = await workspace();
    const file = path.join(folder, 'alternative.png');
    const result = await delegateExternalImage(
      '/image a cat',
      folder,
      'workspace-write',
      new AbortController().signal,
      settings,
      {
        listTargets: async () => [{ id: 'claude', available: true }],
        run: async () => {
          await writeFile(file, png);
          return '[result](' + file + ')';
        },
        inspect: verifyGeneratedImage,
      }
    );
    expect(result).toEqual({ imagePath: file, agentId: 'claude', usedFallback: true });
  });

  it('never executes without an image request, automatic handoff, or live parent signal', async () => {
    const run = vi.fn(async () => 'not called');
    const deps = { listTargets: async () => [{ id: 'opencode', available: true }], run, inspect: verifyGeneratedImage };
    await delegateExternalImage(
      'What time is it?',
      '/workspace',
      'read-only',
      new AbortController().signal,
      settings,
      deps
    );
    await delegateExternalImage(
      '/image a cat',
      '/workspace',
      'read-only',
      new AbortController().signal,
      { ...settings, autoReturn: false },
      deps
    );
    const controller = new AbortController();
    controller.abort();
    await delegateExternalImage('/image a cat', '/workspace', 'read-only', controller.signal, settings, deps);
    expect(run).not.toHaveBeenCalled();
  });
});
